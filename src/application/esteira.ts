/**
 * ESTEIRA DE BAIXAS — o que espera a baixa na transportadora, na ordem de passar, e o registro de cada baixa.
 * Leitura em poucas consultas (a fila pode ter centenas de pacotes); quem grava são os eventos do pacote.
 */
import { type SituacaoNaEsteira, type Lote, nomeParaBaixa, ordenarEsteira } from '../domain/baixa';
import type { RequisitoBaixa } from '../domain/confirmacao';
import type { Evento, TipoDeProva } from '../domain/eventos';
import { fraseDoRecebedor } from '../domain/fechamento';
import type { Pacote } from '../domain/pacote';
import { inicioDoDiaSP } from '../domain/dias';
import { ErroAplicacao } from './erros';
import { resolvedorDeUnidade } from './orquestracao';
import type { Contexto } from './portas';
import { registrarEvento } from './registrarEvento';

export interface FotoNaEsteira {
  tipos: TipoDeProva[];
  sha256: string;
}

export interface ItemDaEsteira {
  pacoteId: string;
  codigo: string;
  transportadora: string;
  destinatario: string;
  endereco: string;
  caixa: string;
  ajudante: string;
  quando: string;
  /** Nome para escrever no app da transportadora. */
  recebeu: string;
  /** A frase inteira ("Recebido pela portaria: Seu Jorge"). */
  recebedor: string;
  texto: string | null;
  situacao: SituacaoNaEsteira;
  faltando: RequisitoBaixa[];
  problema: string | null;
  fotos: FotoNaEsteira[];
  lote: Lote | null;
  /** Entregue antes de hoje e ainda sem baixa. */
  atrasado: boolean;
}

export interface Esteira {
  fila: ItemDaEsteira[];
  semFoto: ItemDaEsteira[];
  separados: ItemDaEsteira[];
  baixadosHoje: number;
}

const enderecoDe = (p: Pacote) => `${p.dados.rua}, ${p.dados.numero || 'S/N'}${p.dados.complemento ? ` · ${p.dados.complemento}` : ''}`;

export function esteira(ctx: Contexto): Esteira {
  const { armazem } = ctx;
  const pacotes = armazem.pacotes.listar({ estado: 'ENTREGUE' });
  const eventos = new Map<string, Evento[]>();
  for (const e of armazem.eventos.dosPacotesNoEstado('ENTREGUE', ['ENTREGA_REGISTRADA', 'PROVA_RECEBIDA', 'PROBLEMA_NA_BAIXA', 'BAIXA_DESFEITA'])) {
    const lista = eventos.get(e.pacoteId);
    if (lista) lista.push(e);
    else eventos.set(e.pacoteId, [e]);
  }
  const unidadeDe = resolvedorDeUnidade(ctx);
  const hoje = inicioDoDiaSP(ctx.relogio.agora());
  const itens = pacotes.map((p) => montar(p, eventos.get(p.id) ?? [], unidadeDe(p).nome, hoje));
  const { ordem, lotes } = ordenarEsteira(
    itens.map(({ item, ajudanteId, rua, numero }) => ({
      pacoteId: item.pacoteId, codigo: item.codigo, ajudanteId, rua, numero, quando: item.quando,
      fotoDoLocal: item.fotos.find((f) => f.tipos.includes('FOTO_LOCAL'))?.sha256 ?? null,
    })),
  );
  const porId = new Map(itens.map((i) => [i.item.pacoteId, i.item]));
  const emOrdem = ordem.map((id) => {
    const item = porId.get(id)!;
    const l = lotes.get(id)!;
    return { ...item, lote: l.tamanho > 1 ? l : null };
  });
  return {
    fila: emOrdem.filter((i) => i.situacao === 'PRONTO'),
    semFoto: emOrdem.filter((i) => i.situacao === 'SEM_FOTO'),
    separados: emOrdem.filter((i) => i.situacao === 'SEPARADO'),
    baixadosHoje: armazem.pacotes.contarNoEstadoDesde('BAIXADO', hoje),
  };
}

/** Na ordem em que o app da transportadora pede: primeiro o pacote, depois o local, e a entrada por último. */
const ORDEM: TipoDeProva[] = ['FOTO_PACOTE', 'FOTO_LOCAL', 'FOTO_ENTRADA'];
const vez = (f: FotoNaEsteira) => Math.min(...f.tipos.map((t) => ORDEM.indexOf(t)));

function montar(p: Pacote, eventos: Evento[], caixa: string, hoje: string) {
  const entrega = eventos.findLast((e) => e.tipo === 'ENTREGA_REGISTRADA');
  const ultimo = eventos.findLast((e) => e.tipo === 'PROBLEMA_NA_BAIXA' || e.tipo === 'PROVA_RECEBIDA' || e.tipo === 'BAIXA_DESFEITA');
  // Foto nova depois do problema resolve o problema: o pacote volta sozinho para a fila.
  const problema = ultimo?.tipo === 'PROBLEMA_NA_BAIXA' ? ultimo.dados.motivo : null;
  const fotos = new Map<string, FotoNaEsteira>();
  for (const e of eventos) {
    if (e.tipo !== 'PROVA_RECEBIDA') continue;
    const f = fotos.get(e.dados.sha256) ?? { sha256: e.dados.sha256, tipos: [] };
    if (!f.tipos.includes(e.dados.tipo)) f.tipos.push(e.dados.tipo);
    fotos.set(e.dados.sha256, f);
  }
  const faltando = p.confirmacaoEntrega?.faltando ?? [];
  const semFoto = faltando.includes('foto_pacote') || faltando.includes('foto_local');
  const quando = entrega?.ocorridoEm ?? p.atualizadoEm;
  const recebedor = entrega?.tipo === 'ENTREGA_REGISTRADA' ? entrega.dados.recebedor : null;
  const item: ItemDaEsteira = {
    pacoteId: p.id,
    codigo: p.codigo,
    transportadora: p.transportadora,
    destinatario: p.dados.destinatario || 'Morador',
    endereco: enderecoDe(p),
    caixa,
    ajudante: entrega?.tipo === 'ENTREGA_REGISTRADA' ? entrega.dados.ajudante.nome : '',
    quando,
    recebeu: nomeParaBaixa(recebedor, p.dados.destinatario || 'Morador'),
    recebedor: fraseDoRecebedor(recebedor),
    texto: entrega?.tipo === 'ENTREGA_REGISTRADA' ? entrega.dados.texto?.trim() || null : null,
    situacao: problema ? 'SEPARADO' : semFoto ? 'SEM_FOTO' : 'PRONTO',
    faltando,
    problema,
    fotos: [...fotos.values()].sort((a, b) => vez(a) - vez(b)),
    lote: null,
    atrasado: quando < hoje,
  };
  return { item, ajudanteId: p.responsavelId ?? '', rua: p.dados.rua, numero: p.dados.numero };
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
