/**
 * ESTEIRA DE BAIXAS — o que espera a baixa na transportadora, na ordem de passar, e o registro de cada baixa.
 * Leitura em poucas consultas (a fila pode ter centenas de pacotes); quem grava são os eventos do pacote.
 */
import { type NaFila, nomeParaBaixa } from '../domain/baixa';
import type { Evento, TipoDeProva, TipoEvento } from '../domain/eventos';
import { fraseDoRecebedor } from '../domain/fechamento';
import type { Pacote } from '../domain/pacote';
import { inicioDoDiaSP } from '../domain/dias';
import { ErroAplicacao } from './erros';
import type { Contexto } from './portas';
import { registrarEvento } from './registrarEvento';

export interface FotoNaEsteira {
  tipos: TipoDeProva[];
  sha256: string;
}

export interface ItemDaEsteira extends NaFila {
  destinatario: string;
  endereco: string;
  ajudante: string;
  /** Em qual app a baixa é dada. */
  transportadora: string;
  /** Nome para escrever no app da transportadora. */
  recebeu: string;
  /** A frase inteira ("Recebido pela portaria: Seu Jorge"). */
  recebedor: string;
  problema: string | null;
  fotos: FotoNaEsteira[];
}

/**
 * A Esteira viaja em PEDAÇOS: a tela diz até onde já sabe (`desde`) e o HUB manda só os pacotes que mudaram. Com 500 na fila e
 * a tela aberta a noite toda, mandar tudo a cada 15 s acabaria com o tráfego grátis do mês em poucos dias.
 */
export interface PedacoDaEsteira {
  /** Até onde a tela passa a saber (vai de volta em `desde`). */
  marca: number;
  /** null = a esteira inteira; senão, os pacotes que mudaram: os que não vêm em `itens` saíram dela. */
  mexidos: string[] | null;
  itens: ItemDaEsteira[];
  baixadosHoje: number;
}

const QUE_IMPORTAM: TipoEvento[] = ['ENTREGA_REGISTRADA', 'PROVA_RECEBIDA', 'PROBLEMA_NA_BAIXA', 'BAIXA_DESFEITA'];
/** Mudou coisa demais de uma vez: mandar tudo sai mais barato que mandar aos pedaços. */
const PEDACO_MAXIMO = 400;

export function esteira(ctx: Contexto, desde?: number): PedacoDaEsteira {
  const { armazem } = ctx;
  const marca = armazem.eventos.ultimaSeq();
  const mexidos = desde === undefined || desde > marca ? null : desde === marca ? [] : armazem.eventos.pacotesMexidosDesde(desde);
  const pedaco = mexidos && mexidos.length <= PEDACO_MAXIMO ? mexidos : null;
  const pacotes = pedaco ? armazem.pacotes.porIds(pedaco).filter((p) => p.estado === 'ENTREGUE') : armazem.pacotes.listar({ estado: 'ENTREGUE' });
  const eventos = new Map<string, Evento[]>();
  for (const e of pedaco ? armazem.eventos.dosPacotes(pacotes.map((p) => p.id), QUE_IMPORTAM) : armazem.eventos.dosPacotesNoEstado('ENTREGUE', QUE_IMPORTAM)) {
    const lista = eventos.get(e.pacoteId);
    if (lista) lista.push(e);
    else eventos.set(e.pacoteId, [e]);
  }
  return {
    marca,
    mexidos: pedaco,
    itens: pacotes.map((p) => montar(p, eventos.get(p.id) ?? [])),
    baixadosHoje: armazem.pacotes.contarNoEstadoDesde('BAIXADO', inicioDoDiaSP(ctx.relogio.agora())),
  };
}

/** Na ordem em que o app da transportadora pede: primeiro o pacote, depois o local, e a entrada por último. */
const ORDEM: TipoDeProva[] = ['FOTO_PACOTE', 'FOTO_LOCAL', 'FOTO_ENTRADA'];
const vez = (f: FotoNaEsteira) => Math.min(...f.tipos.map((t) => ORDEM.indexOf(t)));

const enderecoDe = (p: Pacote) => `${p.dados.rua}, ${p.dados.numero || 'S/N'}${p.dados.complemento ? ` · ${p.dados.complemento}` : ''}`;

function montar(p: Pacote, eventos: Evento[]): ItemDaEsteira {
  const entrega = eventos.findLast((e): e is Extract<Evento, { tipo: 'ENTREGA_REGISTRADA' }> => e.tipo === 'ENTREGA_REGISTRADA');
  const ultimo = eventos.findLast((e) => e.tipo !== 'ENTREGA_REGISTRADA');
  // Foto nova depois do problema resolve o problema: o pacote volta sozinho para a fila.
  const problema = ultimo?.tipo === 'PROBLEMA_NA_BAIXA' ? ultimo.dados.motivo : null;
  const fotos = new Map<string, FotoNaEsteira>();
  for (const e of eventos) {
    if (e.tipo !== 'PROVA_RECEBIDA') continue;
    const f = fotos.get(e.dados.sha256) ?? { sha256: e.dados.sha256, tipos: [] };
    if (!f.tipos.includes(e.dados.tipo)) f.tipos.push(e.dados.tipo);
    fotos.set(e.dados.sha256, f);
  }
  const emOrdem = [...fotos.values()].sort((a, b) => vez(a) - vez(b));
  const tem = (t: TipoDeProva) => emOrdem.some((f) => f.tipos.includes(t));
  const destinatario = p.dados.destinatario || 'Morador';
  const recebedor = entrega?.dados.recebedor ?? null;
  return {
    pacoteId: p.id,
    codigo: p.codigo,
    transportadora: p.transportadora,
    destinatario,
    endereco: enderecoDe(p),
    rua: p.dados.rua,
    numero: p.dados.numero,
    ajudanteId: p.responsavelId ?? '',
    ajudante: entrega?.dados.ajudante.nome ?? '',
    quando: entrega?.ocorridoEm ?? p.atualizadoEm,
    recebeu: nomeParaBaixa(recebedor, destinatario),
    recebedor: fraseDoRecebedor(recebedor),
    situacao: problema ? 'SEPARADO' : tem('FOTO_PACOTE') && tem('FOTO_LOCAL') ? 'PRONTO' : 'SEM_FOTO',
    problema,
    fotos: emOrdem,
    fotoDoLocal: emOrdem.find((f) => f.tipos.includes('FOTO_LOCAL'))?.sha256 ?? null,
  };
}

function pacoteOu404(ctx: Contexto, id: string): Pacote {
  const p = ctx.armazem.pacotes.porId(id);
  if (!p) throw new ErroAplicacao('PACOTE_INEXISTENTE', 'pacote não encontrado', 404);
  return p;
}

/** Quantas vezes este pacote já passou por aqui: faz cada baixa/desfeita ser um acontecimento, e o duplo clique não. */
const base = (ctx: Contexto, p: Pacote, tipo: string, ator: string) => {
  const agora = ctx.relogio.agora();
  return { id: ctx.ids.novo(), pacoteId: p.id, ator, origem: 'hub' as const, ocorridoEm: agora, registradoEm: agora, chaveIdempotencia: `${tipo}:${p.id}:v${p.versao}` };
};

/** Registra que a baixa foi dada no app da transportadora. Sem a prova completa, só com `semProva` (fica no histórico). */
export function baixarPacote(ctx: Contexto, e: { pacoteId: string; ator: string; semProva?: boolean }): { pacoteId: string; estado: string } {
  const { armazem } = ctx;
  return armazem.transacao(() => {
    const p = pacoteOu404(ctx, e.pacoteId);
    if (p.estado === 'BAIXADO') return { pacoteId: p.id, estado: p.estado }; // duplo clique
    const faltando = p.confirmacaoEntrega?.faltando ?? [];
    const semFoto = faltando.includes('foto_pacote') || faltando.includes('foto_local');
    if (p.estado === 'ENTREGUE' && semFoto && !e.semProva) {
      throw new ErroAplicacao('FALTA_PROVA', 'a prova desta entrega está incompleta', 409, { faltando });
    }
    const r = registrarEvento(armazem, { ...base(ctx, p, 'baixa', e.ator), tipo: 'BAIXADO', dados: { faltando } });
    return { pacoteId: p.id, estado: r.pacote.estado };
  });
}

export function desfazerBaixa(ctx: Contexto, e: { pacoteId: string; ator: string; motivo?: string }): { pacoteId: string; estado: string } {
  const { armazem } = ctx;
  return armazem.transacao(() => {
    const p = pacoteOu404(ctx, e.pacoteId);
    if (p.estado === 'ENTREGUE') return { pacoteId: p.id, estado: p.estado };
    const r = registrarEvento(armazem, { ...base(ctx, p, 'desfeita', e.ator), tipo: 'BAIXA_DESFEITA', dados: { motivo: e.motivo?.trim() || 'marcada por engano' } });
    return { pacoteId: p.id, estado: r.pacote.estado };
  });
}

export function separarDaEsteira(ctx: Contexto, e: { pacoteId: string; ator: string; motivo: string }): void {
  const { armazem } = ctx;
  armazem.transacao(() => {
    const p = pacoteOu404(ctx, e.pacoteId);
    registrarEvento(armazem, { ...base(ctx, p, 'problema', e.ator), tipo: 'PROBLEMA_NA_BAIXA', dados: { motivo: e.motivo } });
  });
}
