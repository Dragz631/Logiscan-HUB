/**
 * HISTÓRICO — eventos append-only.
 *
 * Todo acontecimento operacional relevante vira um evento. O estado atual do pacote
 * é só um resumo derivado (projeção): `aplicarEvento(pacote, evento) → pacote`.
 * Nada aqui apaga ou reescreve o passado.
 *
 * Idempotência: cada evento traz `chaveIdempotencia`. Receber o mesmo evento duas vezes
 * (ex.: retry do celular no futuro Street) não gera dois acontecimentos.
 */
import { avaliarEntrega } from './confirmacao';
import {
  type DadosPacote,
  type OrigemPacote,
  type Pacote,
  type Pendencia,
  type RetornadoDe,
  limparDados,
  podeTransitar,
} from './pacote';

export type OrigemEvento = 'importacao' | 'hub' | 'street';

interface Base<T extends string, D> {
  id: string;
  pacoteId: string;
  tipo: T;
  dados: D;
  /** Quem fez (operador do HUB, ajudante, "sistema"). */
  ator: string;
  origem: OrigemEvento;
  /** Quando aconteceu no mundo real. */
  ocorridoEm: string;
  /** Quando o HUB gravou. */
  registradoEm: string;
  chaveIdempotencia: string;
}

export interface AjudanteRef {
  id: string;
  nome: string;
}

export type EventoImportado = Base<'IMPORTADO', {
  transportadora: string;
  codigo: string;
  dados: DadosPacote;
  origem: OrigemPacote;
  extractor: { nome: string; versao: string };
  destinoId: string | null;
  destinoCandidatos: string[];
}>;

/** O mesmo código chegou com dados diferentes e um humano decidiu. */
export type EventoConflitoResolvido = Base<'CONFLITO_RESOLVIDO', {
  decisao: 'manter_atual' | 'aceitar_novo';
  loteId: string;
  antes: DadosPacote;
  recebido: DadosPacote;
  /** Destino recalculado quando os dados novos foram aceitos. */
  destinoId?: string | null;
  destinoCandidatos?: string[];
}>;

export type EventoDestinoConfirmado = Base<'DESTINO_CONFIRMADO', { destinoId: string; anterior: string | null }>;

/** Primeira entrega do pacote a um ajudante: a responsabilidade passa a ser dele. */
export type EventoAtribuido = Base<'ATRIBUIDO', { ajudante: AjudanteRef }>;

/** Troca de responsável: o antigo fica registrado. */
export type EventoReatribuido = Base<'REATRIBUIDO', { de: AjudanteRef; para: AjudanteRef }>;

export interface CargaRef {
  id: string;
  codigo: string;
}

/** O pacote entrou numa carga MONTADA (continua no galpão, ATRIBUIDO). `caixa` = em qual caixa ele saiu (prova). */
export type EventoIncluidoEmCarga = Base<'INCLUIDO_EM_CARGA', { carga: CargaRef; ajudante: AjudanteRef; caixa?: CaixaRef }>;

export interface CaixaRef {
  id: string;
  numero: string | null;
  nome: string;
}

/**
 * Triagem: o Hugo disse em qual CAIXA o pacote fica (a memória não sabia, ou é uma exceção da pessoa —
 * ex.: endereço na Carlos Seidl, entregue na associação). Só no galpão, antes de entrar em carga.
 */
export type EventoCaixaDefinida = Base<'CAIXA_DEFINIDA', { caixa: CaixaRef; anterior: CaixaRef | null; motivo: string }>;

/** Saiu de uma carga MONTADA antes da rota (rua removida/reatribuída). Continua com o mesmo responsável. */
export type EventoRetiradoDaCarga = Base<'RETIRADO_DA_CARGA', { carga: CargaRef; motivo: string }>;

/** Volta ao galpão sem responsável (ex.: rua removida da carga antes de iniciar a rota). */
export type EventoDesatribuido = Base<'DESATRIBUIDO', { de: AjudanteRef; motivo: string }>;

/** A rota da carga foi iniciada pelo operador: agora sim o pacote está na rua. */
export type EventoSaiuParaRota = Base<'SAIU_PARA_ROTA', { carga: CargaRef; ajudante: AjudanteRef }>;

/**
 * Entrega registrada pelo ajudante no Street (retorno da carga).
 * `idEventoStreet` é o id gerado no celular — a mesma entrega reenviada não vira duas.
 * Sem provas nesta etapa: só o fato, quem registrou, quando e (se informado) quem recebeu.
 */
export type EventoEntregaRegistrada = Base<'ENTREGA_REGISTRADA', {
  carga: CargaRef;
  ajudante: AjudanteRef;
  idEventoStreet: string;
  recebedor: { tipo: string; detalhes: string } | null;
  /** O texto que o ajudante copiou e colou para o cliente (só texto; fotos vêm depois). */
  texto?: string;
}>;

/**
 * Foto da entrega recebida do Street (a "prova"): o ARQUIVO fica no armazém de provas, endereçado pelo `sha256`;
 * o evento guarda só o fato (qual foto, de qual tipo, quem enviou). A mesma foto reenviada não vira dois eventos.
 * Só vale depois da entrega registrada: sem entrega não há o que provar.
 */
/** PACOTE = a etiqueta; LOCAL = o pacote onde ficou; ENTRADA = varanda/porta/número da casa (extra: não é exigida para a baixa). */
export type TipoDeProva = 'FOTO_PACOTE' | 'FOTO_LOCAL' | 'FOTO_ENTRADA';
export type EventoProvaRecebida = Base<'PROVA_RECEBIDA', {
  ajudante: AjudanteRef;
  tipo: TipoDeProva;
  sha256: string;
  mime: string;
  tamanho: number;
}>;

/**
 * A baixa foi dada no app da transportadora (à mão, por uma pessoa): o HUB só registra o fato.
 * `faltando` = o que faltava na prova quando a pessoa decidiu baixar assim mesmo (vazio = prova completa).
 */
export type EventoBaixado = Base<'BAIXADO', { faltando: string[] }>;

/** Baixa marcada por engano na Esteira: o pacote volta a esperar a baixa. O engano fica no histórico. */
export type EventoBaixaDesfeita = Base<'BAIXA_DESFEITA', { motivo: string }>;

/** A transportadora não aceitou (ou a prova não serve): o pacote sai da fila e espera alguém resolver. */
export type EventoProblemaNaBaixa = Base<'PROBLEMA_NA_BAIXA', { motivo: string }>;

/** Tentativa sem sucesso registrada na rua. O motivo é obrigatório e fica no histórico. */
export type EventoInsucessoRegistrado = Base<'INSUCESSO_REGISTRADO', {
  carga: CargaRef;
  ajudante: AjudanteRef;
  idEventoStreet: string;
  motivo: string;
  texto?: string;
}>;

/**
 * Correção/reversão de um desfecho (entrega ou insucesso) — NUNCA apaga o evento corrigido:
 * é um acontecimento novo que aponta para o antigo e devolve o pacote para EM_ROTA.
 * (Domínio pronto; ainda sem tela.)
 */
export type EventoCorrecaoRegistrada = Base<'CORRECAO_REGISTRADA', {
  eventoCorrigido: { id: string; tipo: 'ENTREGA_REGISTRADA' | 'INSUCESSO_REGISTRADO' };
  motivo: string;
}>;

/**
 * FIM DO DIA (Novo dia): o que o ajudante não entregou.
 *  'amanha' → volta para a CAIXA como RETORNADO, explícito que é do dia anterior (sem ajudante);
 *  'galpao' → DEVOLVIDO ao galpão: sai da operação.
 * `historico` false = dia de TESTE (só memória): nada some do banco, mas o dia fica marcado.
 */
export type EventoDiaEncerrado = Base<'DIA_ENCERRADO', {
  dia: { id: string; data: string };
  carga: CargaRef;
  ajudante: AjudanteRef;
  destino: 'amanha' | 'galpao';
  historico: boolean;
  retornadoDe: RetornadoDe;
}>;

/**
 * FIM DO DIA, pacote que NINGUÉM pegou (estava na caixa sem ajudante): o operador escolheu devolver ao galpão.
 * Sai da operação, como o DEVOLVIDO de quem estava em rota. Se escolheu "amanhã", nada muda no pacote.
 */
export type EventoDevolvidoNoNovoDia = Base<'DEVOLVIDO_NO_NOVO_DIA', {
  dia: { id: string; data: string };
  historico: boolean;
}>;

/** O mesmo código de um pacote DEVOLVIDO chegou de novo num lote: volta ao galpão, disponível para a triagem. */
export type EventoReabertoDoGalpao = Base<'REABERTO_DO_GALPAO', { loteId: string; arquivo: string }>;

/**
 * REPASSE NA HORA: a rota em andamento de um ajudante passa para outro (algo aconteceu na rua).
 * O pacote continua EM_ROTA; troca o responsável e a carga (a carga do novo ajudante é uma carga NOVA).
 */
export type EventoRepassadoEmRota = Base<'REPASSADO_EM_ROTA', {
  de: { carga: CargaRef; ajudante: AjudanteRef };
  para: { carga: CargaRef; ajudante: AjudanteRef };
  motivo: string;
}>;

export type Evento =
  | EventoImportado
  | EventoConflitoResolvido
  | EventoDestinoConfirmado
  | EventoAtribuido
  | EventoReatribuido
  | EventoIncluidoEmCarga
  | EventoRetiradoDaCarga
  | EventoDesatribuido
  | EventoSaiuParaRota
  | EventoEntregaRegistrada
  | EventoProvaRecebida
  | EventoBaixado
  | EventoBaixaDesfeita
  | EventoProblemaNaBaixa
  | EventoInsucessoRegistrado
  | EventoCorrecaoRegistrada
  | EventoCaixaDefinida
  | EventoDiaEncerrado
  | EventoDevolvidoNoNovoDia
  | EventoReabertoDoGalpao
  | EventoRepassadoEmRota;

export type TipoEvento = Evento['tipo'];

/**
 * Tipos previstos para a integração com o Street / Esteira de Baixas.
 * Declarados para a arquitetura já conhecê-los; o domínio RECUSA enquanto não forem implementados.
 */
export const TIPOS_FUTUROS = [
  'RETORNADO_AO_GALPAO',
  'PRONTO_PARA_BAIXA',
] as const;

export class ErroDominio extends Error {
  constructor(public readonly codigo: string, mensagem: string) {
    super(mensagem);
    this.name = 'ErroDominio';
  }
}

function pendenciasDestino(destinoId: string | null, candidatos: string[]): Pendencia[] {
  return destinoId === null && candidatos.length > 0 ? ['DESTINO_A_CONFIRMAR'] : [];
}

/**
 * Aplica um evento sobre o estado atual e devolve o NOVO estado (não altera a entrada).
 * Recusa eventos que violam as regras (transição inválida, pacote inexistente…).
 */
export function aplicarEvento(atual: Pacote | null, e: Evento): Pacote {
  if (e.tipo === 'IMPORTADO') {
    if (atual) throw new ErroDominio('JA_EXISTE', `pacote ${atual.codigo} já existe no inventário`);
    const d = e.dados;
    return {
      id: e.pacoteId,
      transportadora: d.transportadora,
      codigo: d.codigo,
      dados: limparDados(d.dados),
      destinoId: d.destinoId,
      destinoCandidatos: d.destinoCandidatos,
      estado: 'NAO_ATRIBUIDO',
      responsavelId: null,
      cargaId: null,
      caixaId: null,
      confirmacaoEntrega: null,
      motivoInsucesso: null,
      retornadoDe: null,
      pendencias: pendenciasDestino(d.destinoId, d.destinoCandidatos),
      origem: d.origem,
      criadoEm: e.ocorridoEm,
      atualizadoEm: e.registradoEm,
      versao: 1,
    };
  }

  if (!atual) throw new ErroDominio('PACOTE_INEXISTENTE', `evento ${e.tipo} para pacote inexistente`);
  if (atual.id !== e.pacoteId) throw new ErroDominio('PACOTE_ERRADO', 'evento não pertence a este pacote');
  const base = { ...atual, atualizadoEm: e.registradoEm, versao: atual.versao + 1 };

  switch (e.tipo) {
    case 'CONFLITO_RESOLVIDO': {
      if (e.dados.decisao === 'manter_atual') return base;
      const destinoId = e.dados.destinoId ?? null;
      const candidatos = e.dados.destinoCandidatos ?? [];
      return {
        ...base,
        dados: limparDados(e.dados.recebido),
        destinoId,
        destinoCandidatos: candidatos,
        pendencias: pendenciasDestino(destinoId, candidatos),
      };
    }
    case 'DESTINO_CONFIRMADO':
      return {
        ...base,
        destinoId: e.dados.destinoId,
        destinoCandidatos: [],
        pendencias: atual.pendencias.filter((p) => p !== 'DESTINO_A_CONFIRMAR'),
      };
    case 'ATRIBUIDO':
      if (atual.responsavelId !== null) {
        throw new ErroDominio('JA_TEM_RESPONSAVEL', 'pacote já tem responsável: use reatribuição');
      }
      if (!podeTransitar(atual.estado, 'ATRIBUIDO')) {
        throw new ErroDominio('TRANSICAO_INVALIDA', `não é possível atribuir um pacote em ${atual.estado}`);
      }
      return { ...base, estado: 'ATRIBUIDO', responsavelId: e.dados.ajudante.id, retornadoDe: null };
    case 'REATRIBUIDO':
      if (atual.responsavelId !== e.dados.de.id) {
        throw new ErroDominio('RESPONSAVEL_DIVERGENTE', 'o responsável atual não é o informado como anterior');
      }
      if (e.dados.de.id === e.dados.para.id) throw new ErroDominio('MESMO_RESPONSAVEL', 'o pacote já está com esse ajudante');
      if (atual.cargaId !== null && atual.estado === 'ATRIBUIDO') {
        throw new ErroDominio('NA_CARGA', 'o pacote está numa carga montada: não pode ser passado a outro ajudante');
      }
      if (!podeTransitar(atual.estado, 'ATRIBUIDO')) {
        throw new ErroDominio('TRANSICAO_INVALIDA', `não é possível reatribuir um pacote em ${atual.estado}`);
      }
      return { ...base, estado: 'ATRIBUIDO', responsavelId: e.dados.para.id };
    case 'INCLUIDO_EM_CARGA':
      if (atual.responsavelId !== e.dados.ajudante.id) {
        throw new ErroDominio('NAO_E_DO_AJUDANTE', `o pacote não está com ${e.dados.ajudante.nome}`);
      }
      if (atual.estado !== 'ATRIBUIDO' || atual.cargaId !== null) {
        throw new ErroDominio('FORA_DO_GALPAO', `pacote em ${atual.estado}${atual.cargaId ? ' e já em carga' : ''} não pode entrar em carga`);
      }
      return { ...base, cargaId: e.dados.carga.id };
    case 'RETIRADO_DA_CARGA':
      if (atual.cargaId !== e.dados.carga.id || atual.estado !== 'ATRIBUIDO') {
        throw new ErroDominio('FORA_DA_CARGA', `só sai da carga ${e.dados.carga.codigo} um pacote dela ainda no galpão`);
      }
      return { ...base, cargaId: null };
    case 'DESATRIBUIDO':
      if (atual.estado !== 'ATRIBUIDO' || atual.cargaId !== null || atual.responsavelId !== e.dados.de.id) {
        throw new ErroDominio('TRANSICAO_INVALIDA', 'só volta ao galpão sem responsável um pacote atribuído e fora de carga');
      }
      return { ...base, estado: 'NAO_ATRIBUIDO', responsavelId: null };
    case 'SAIU_PARA_ROTA':
      if (atual.responsavelId !== e.dados.ajudante.id) {
        throw new ErroDominio('NAO_E_DO_AJUDANTE', `o pacote não está com ${e.dados.ajudante.nome}`);
      }
      // cargaId null: histórico da V0.2, quando a saída acontecia junto com a criação da carga.
      if (atual.cargaId !== null && atual.cargaId !== e.dados.carga.id) {
        throw new ErroDominio('FORA_DA_CARGA', `o pacote não está na carga ${e.dados.carga.codigo}`);
      }
      if (!podeTransitar(atual.estado, 'EM_ROTA')) {
        throw new ErroDominio('TRANSICAO_INVALIDA', `pacote em ${atual.estado} não pode sair para rota`);
      }
      return { ...base, estado: 'EM_ROTA', cargaId: e.dados.carga.id };
    case 'ENTREGA_REGISTRADA':
    case 'INSUCESSO_REGISTRADO': {
      if (atual.cargaId !== e.dados.carga.id) {
        throw new ErroDominio('FORA_DA_CARGA', `o pacote não está na carga ${e.dados.carga.codigo}`);
      }
      if (atual.responsavelId !== e.dados.ajudante.id) {
        throw new ErroDominio('NAO_E_DO_AJUDANTE', `o pacote não está com ${e.dados.ajudante.nome}`);
      }
      if (atual.estado === 'ATRIBUIDO') {
        throw new ErroDominio('ROTA_NAO_INICIADA', `a rota da carga ${e.dados.carga.codigo} ainda não foi iniciada`);
      }
      if (e.tipo === 'ENTREGA_REGISTRADA' && atual.estado === 'INSUCESSO') {
        throw new ErroDominio('INSUCESSO_NAO_VIRA_ENTREGA', 'o pacote tem insucesso registrado: insucesso não vira entrega');
      }
      if (atual.estado !== 'EM_ROTA') {
        throw new ErroDominio('TRANSICAO_INVALIDA', `pacote em ${atual.estado} já teve desfecho nesta rota`);
      }
      if (e.tipo === 'INSUCESSO_REGISTRADO') {
        if (!e.dados.motivo.trim()) throw new ErroDominio('SEM_MOTIVO', 'insucesso precisa de motivo');
        return { ...base, estado: 'INSUCESSO', motivoInsucesso: e.dados.motivo.trim(), confirmacaoEntrega: null };
      }
      return {
        ...base,
        estado: 'ENTREGUE',
        motivoInsucesso: null,
        confirmacaoEntrega: avaliarEntrega({
          recebedor: e.dados.recebedor,
          ocorridoEm: e.ocorridoEm,
          provas: { fotoPacote: false, fotoLocal: false },
        }),
      };
    }
    case 'PROVA_RECEBIDA': {
      if (atual.responsavelId !== e.dados.ajudante.id) {
        throw new ErroDominio('NAO_E_DO_AJUDANTE', `o pacote não está com ${e.dados.ajudante.nome}`);
      }
      // A foto chega depois da entrega (o Street reenvia até a entrega ter sido aceita) e pode chegar até depois da baixa.
      if ((atual.estado !== 'ENTREGUE' && atual.estado !== 'BAIXADO') || !atual.confirmacaoEntrega) {
        throw new ErroDominio('ENTREGA_AINDA_NAO_REGISTRADA', 'a foto só vale depois da entrega registrada');
      }
      if (e.dados.tipo === 'FOTO_ENTRADA') return base; // a foto da entrada ajuda na acareação, mas a baixa não depende dela
      const requisito = e.dados.tipo === 'FOTO_PACOTE' ? 'foto_pacote' : 'foto_local';
      const faltando = atual.confirmacaoEntrega.faltando.filter((f) => f !== requisito);
      return { ...base, confirmacaoEntrega: { status: faltando.length ? 'INCOMPLETA' : 'COMPLETA', faltando } };
    }
    case 'BAIXADO':
      if (!podeTransitar(atual.estado, 'BAIXADO')) {
        throw new ErroDominio('NAO_ENTREGUE', `só se dá baixa de pacote entregue (está ${atual.estado})`);
      }
      return { ...base, estado: 'BAIXADO' };
    case 'BAIXA_DESFEITA':
      if (atual.estado !== 'BAIXADO') throw new ErroDominio('SEM_BAIXA', `o pacote não está baixado (está ${atual.estado})`);
      return { ...base, estado: 'ENTREGUE' };
    case 'PROBLEMA_NA_BAIXA':
      if (atual.estado !== 'ENTREGUE') throw new ErroDominio('NAO_ENTREGUE', `só separa da Esteira um pacote entregue (está ${atual.estado})`);
      if (!e.dados.motivo.trim()) throw new ErroDominio('SEM_MOTIVO', 'diga qual foi o problema');
      return base;
    case 'CAIXA_DEFINIDA':
      if (atual.cargaId !== null || (atual.estado !== 'NAO_ATRIBUIDO' && atual.estado !== 'ATRIBUIDO' && atual.estado !== 'RETORNADO')) {
        throw new ErroDominio('JA_SAIU_DA_TRIAGEM', 'o pacote já está numa carga: a caixa só muda na triagem, antes do repasse');
      }
      return { ...base, caixaId: e.dados.caixa.id };
    case 'DIA_ENCERRADO': {
      if (atual.cargaId !== e.dados.carga.id) {
        throw new ErroDominio('FORA_DA_CARGA', `o pacote não está na carga ${e.dados.carga.codigo}`);
      }
      const alvo = e.dados.destino === 'amanha' ? 'RETORNADO' : 'DEVOLVIDO';
      if ((atual.estado !== 'EM_ROTA' && atual.estado !== 'INSUCESSO') || !podeTransitar(atual.estado, alvo)) {
        throw new ErroDominio('TRANSICAO_INVALIDA', `só encerra o dia de um pacote em rota ou com insucesso (está ${atual.estado})`);
      }
      return {
        ...base,
        estado: alvo,
        responsavelId: null,
        cargaId: null,
        confirmacaoEntrega: null,
        motivoInsucesso: null,
        retornadoDe: alvo === 'RETORNADO' ? e.dados.retornadoDe : null,
      };
    }
    case 'DEVOLVIDO_NO_NOVO_DIA':
      if (atual.cargaId !== null || (atual.estado !== 'NAO_ATRIBUIDO' && atual.estado !== 'RETORNADO')) {
        throw new ErroDominio('TRANSICAO_INVALIDA', `só devolve ao galpão, no novo dia, o pacote que está na caixa sem ajudante (está ${atual.estado})`);
      }
      return { ...base, estado: 'DEVOLVIDO', responsavelId: null, cargaId: null, retornadoDe: null };
    case 'REABERTO_DO_GALPAO':
      if (atual.estado !== 'DEVOLVIDO') {
        throw new ErroDominio('NAO_DEVOLVIDO', `só reabre um pacote devolvido ao galpão (está ${atual.estado})`);
      }
      return { ...base, estado: 'NAO_ATRIBUIDO', responsavelId: null, cargaId: null, retornadoDe: null };
    case 'REPASSADO_EM_ROTA':
      if (atual.estado !== 'EM_ROTA') {
        throw new ErroDominio('NAO_ESTA_EM_ROTA', `só se repassa pacote em rota (está ${atual.estado})`);
      }
      if (atual.cargaId !== e.dados.de.carga.id || atual.responsavelId !== e.dados.de.ajudante.id) {
        throw new ErroDominio('FORA_DA_CARGA', `o pacote não está na carga ${e.dados.de.carga.codigo} de ${e.dados.de.ajudante.nome}`);
      }
      if (e.dados.de.ajudante.id === e.dados.para.ajudante.id) {
        throw new ErroDominio('MESMO_RESPONSAVEL', 'o pacote já está com esse ajudante');
      }
      return { ...base, responsavelId: e.dados.para.ajudante.id, cargaId: e.dados.para.carga.id };
    case 'CORRECAO_REGISTRADA': {
      const alvo = e.dados.eventoCorrigido.tipo === 'ENTREGA_REGISTRADA' ? 'ENTREGUE' : 'INSUCESSO';
      if (atual.estado !== alvo) {
        throw new ErroDominio('NADA_A_CORRIGIR', `o pacote não está em ${alvo}: não há desfecho desse tipo para corrigir`);
      }
      if (!e.dados.motivo.trim()) throw new ErroDominio('SEM_MOTIVO', 'correção precisa de motivo');
      return { ...base, estado: 'EM_ROTA', confirmacaoEntrega: null, motivoInsucesso: null };
    }
  }
}

/** Reconstrói o estado atual a partir do histórico (prova de que a projeção é derivada). */
export function reconstruir(eventos: Evento[]): Pacote | null {
  return eventos.reduce<Pacote | null>((p, e) => aplicarEvento(p, e), null);
}

const diaCurto = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

export const rotuloCaixa = (c: CaixaRef) => (c.numero ? `${c.numero} · ${c.nome}` : c.nome);

/** Texto humano da timeline. */
export function descreverEvento(e: Evento, nomeDestino?: (id: string) => string): string {
  switch (e.tipo) {
    case 'IMPORTADO': {
      const o = e.dados.origem;
      const card = o.card === null ? '' : `, card ${o.card + 1}`;
      return `Importado da ${e.dados.transportadora} (${o.arquivo}${card}) via ${e.dados.extractor.nome} ${e.dados.extractor.versao}`;
    }
    case 'CONFLITO_RESOLVIDO':
      return e.dados.decisao === 'aceitar_novo'
        ? 'Dados divergentes recebidos: dados novos ACEITOS'
        : 'Dados divergentes recebidos: dados atuais MANTIDOS';
    case 'DESTINO_CONFIRMADO':
      return `Destino confirmado: ${nomeDestino ? nomeDestino(e.dados.destinoId) : e.dados.destinoId}`;
    case 'ATRIBUIDO':
      return `Entregue ao ajudante ${e.dados.ajudante.nome} (responsabilidade transferida)`;
    case 'REATRIBUIDO':
      return `Reatribuído: ${e.dados.de.nome} → ${e.dados.para.nome} (responsabilidade transferida)`;
    case 'INCLUIDO_EM_CARGA':
      return `Incluído na carga ${e.dados.carga.codigo} de ${e.dados.ajudante.nome} (carga montada)${e.dados.caixa ? ` — saiu na caixa ${rotuloCaixa(e.dados.caixa)}` : ''}`;
    case 'DIA_ENCERRADO': {
      const d = e.dados;
      return d.destino === 'amanha'
        ? `Novo dia (${diaCurto(d.dia.data)}): não entregue — voltou para a caixa como Retornado do dia ${diaCurto(d.retornadoDe.dia)} (carga ${d.carga.codigo}, com ${d.ajudante.nome})`
        : `Novo dia (${diaCurto(d.dia.data)}): não entregue — devolvido ao galpão (carga ${d.carga.codigo}, com ${d.ajudante.nome})`;
    }
    case 'BAIXADO':
      return e.dados.faltando.length ? 'Baixado na transportadora (sem a prova completa)' : 'Baixado na transportadora';
    case 'BAIXA_DESFEITA':
      return `Baixa desfeita: ${e.dados.motivo}`;
    case 'PROBLEMA_NA_BAIXA':
      return `Problema na baixa: ${e.dados.motivo}`;
    case 'PROVA_RECEBIDA':
      return `Foto ${e.dados.tipo === 'FOTO_PACOTE' ? 'do pacote' : e.dados.tipo === 'FOTO_LOCAL' ? 'do local' : 'da entrada'} recebida de ${e.dados.ajudante.nome}`;
    case 'DEVOLVIDO_NO_NOVO_DIA':
      return `Novo dia (${diaCurto(e.dados.dia.data)}): ninguém pegou — devolvido ao galpão`;
    case 'REABERTO_DO_GALPAO':
      return `Reaberto no galpão: o mesmo código chegou de novo (${e.dados.arquivo})`;
    case 'REPASSADO_EM_ROTA':
      return `Repasse de rota: ${e.dados.de.ajudante.nome} → ${e.dados.para.ajudante.nome} (carga ${e.dados.de.carga.codigo} → ${e.dados.para.carga.codigo})${e.dados.motivo ? ` — ${e.dados.motivo}` : ''}`;
    case 'CAIXA_DEFINIDA':
      return `Triagem: colocado na caixa ${rotuloCaixa(e.dados.caixa)}${e.dados.anterior ? ` (estava em ${rotuloCaixa(e.dados.anterior)})` : ''}${e.dados.motivo ? ` — ${e.dados.motivo}` : ''}`;
    case 'RETIRADO_DA_CARGA':
      return `Retirado da carga ${e.dados.carga.codigo} (${e.dados.motivo})`;
    case 'DESATRIBUIDO':
      return `Voltou ao galpão sem responsável (antes com ${e.dados.de.nome}) — ${e.dados.motivo}`;
    case 'SAIU_PARA_ROTA':
      return `Saiu para rota com ${e.dados.ajudante.nome} na carga ${e.dados.carga.codigo}`;
    case 'ENTREGA_REGISTRADA': {
      const r = e.dados.recebedor;
      const quem = r && r.detalhes ? ` — recebido por ${r.detalhes}${r.tipo ? ` (${r.tipo.replace(/_/g, ' ')})` : ''}` : '';
      return `Entrega registrada no Street por ${e.dados.ajudante.nome}${quem}`;
    }
    case 'INSUCESSO_REGISTRADO':
      return `Insucesso registrado no Street por ${e.dados.ajudante.nome} — motivo: ${e.dados.motivo}`;
    case 'CORRECAO_REGISTRADA':
      return `Correção: ${e.dados.eventoCorrigido.tipo === 'ENTREGA_REGISTRADA' ? 'entrega' : 'insucesso'} anterior revertido (o registro original continua no histórico) — motivo: ${e.dados.motivo}`;
  }
}
