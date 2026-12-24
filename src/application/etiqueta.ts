/**
 * ETIQUETA → PACOTE: o ajudante fotografa a etiqueta no Street e o pacote entra na rota dele, de qualquer transportadora.
 *
 * A identidade é a mesma da importação (transportadora + código): etiqueta repetida nunca cria um segundo pacote, e o que o
 * HUB já sabe do endereço não é sobrescrito pela leitura da foto. Pacote que está com outro ajudante não muda de mão aqui:
 * isso é repasse, e quem decide é a operação.
 */
import { type Carga, codigoCarga, prefixoCarga } from '../domain/carga';
import { type DadosPacote, type Pacote, chaveNatural, foiEntregue, limparDados, normalizarCodigo } from '../domain/pacote';
import type { Transportadora } from '../domain/transportadora';
import { iniciarRota } from './cargas';
import { ErroAplicacao } from './erros';
import { resolverDestino } from './importacao';
import { erroDominio, refCaixa, resolvedorDeUnidade } from './orquestracao';
import type { Contexto } from './portas';
import { registrarEvento } from './registrarEvento';
import { registrarVisto } from './transporteStreet';

export interface EtiquetaLida {
  ajudanteId: string;
  transportadora: Transportadora;
  codigo: string;
  dados: Partial<DadosPacote>;
}

export interface PacoteDaEtiqueta {
  pacote_id: string;
  transportadora: string;
  codigo: string;
  carga_id: string;
  carga_codigo: string;
  /** Já estava na rota dele: nada mudou. */
  ja_estava: boolean;
}

const VAZIO: DadosPacote = { destinatario: '', rua: '', ruaDetalhe: '', numero: '', complemento: '', bairro: '', cidade: '', uf: '', cep: '' };

function codigoValido(bruto: string): string {
  const codigo = normalizarCodigo(bruto);
  if (!/^[A-Z0-9-]{6,40}$/.test(codigo)) throw new ErroAplicacao('CODIGO_INVALIDO', 'o código da etiqueta não parece um código de rastreio', 400);
  return codigo;
}

function ajudanteAtivo(ctx: Contexto, id: string) {
  const a = ctx.armazem.ajudantes.porId(id);
  if (!a) throw new ErroAplicacao('AJUDANTE_INEXISTENTE', 'ajudante não encontrado', 404);
  if (!a.ativo) throw new ErroAplicacao('AJUDANTE_INATIVO', `${a.nome} está inativo no HUB`, 409);
  return a;
}

/** Por que este pacote não pode entrar na rota de quem fotografou (null = pode). */
function impedimento(ctx: Contexto, p: Pacote, ajudanteId: string): string | null {
  if (foiEntregue(p.estado)) return 'este pacote já foi entregue';
  if (p.responsavelId && p.responsavelId !== ajudanteId) return `este pacote está com ${ctx.armazem.ajudantes.porId(p.responsavelId)?.nome ?? 'outro ajudante'}: peça o repasse`;
  return null;
}

/** O HUB já conhece este código? Se sim, o Street nem precisa ler o endereço da foto. */
export function consultarEtiqueta(ctx: Contexto, e: { ajudanteId: string; transportadora: Transportadora; codigo: string }): { conhecido: boolean; dados: DadosPacote | null; impedimento: string | null } {
  ajudanteAtivo(ctx, e.ajudanteId);
  const p = ctx.armazem.pacotes.porChave(e.transportadora, codigoValido(e.codigo));
  if (!p) return { conhecido: false, dados: null, impedimento: null };
  const motivo = impedimento(ctx, p, e.ajudanteId);
  // Endereço de cliente só para quem vai entregar.
  return { conhecido: true, dados: motivo ? null : p.dados, impedimento: motivo };
}

export function registrarEtiqueta(ctx: Contexto, e: EtiquetaLida): PacoteDaEtiqueta {
  const codigo = codigoValido(e.codigo);
  const { armazem } = ctx;
  registrarVisto(ctx, e.ajudanteId);
  return armazem.transacao(() => {
    const ajudante = ajudanteAtivo(ctx, e.ajudanteId);
    const ref = { id: ajudante.id, nome: ajudante.nome };
    const agora = ctx.relogio.agora();
    const base = { ator: ajudante.nome, origem: 'street' as const, ocorridoEm: agora, registradoEm: agora };
    const chave = chaveNatural(e.transportadora, codigo);

    let p = armazem.pacotes.porChave(e.transportadora, codigo);
    if (p) {
      const motivo = impedimento(ctx, p, ajudante.id);
      if (motivo) throw new ErroAplicacao(foiEntregue(p.estado) ? 'JA_ENTREGUE' : 'COM_OUTRO_AJUDANTE', motivo, 409);
      const dele = p.responsavelId === ajudante.id && p.cargaId ? armazem.cargas.porId(p.cargaId) : undefined;
      if (dele && !dele.finalizadaEm) return resposta(p, dele, true);
    } else {
      const dados = limparDados({ ...VAZIO, ...e.dados });
      if (!dados.rua || !dados.numero) throw new ErroAplicacao('FALTA_ENDERECO', 'diga a rua e o número deste pacote', 400);
      const destino = resolverDestino(ctx, dados, agora);
      p = registrarEvento(armazem, {
        ...base, id: ctx.ids.novo(), pacoteId: ctx.ids.novo(), tipo: 'IMPORTADO', chaveIdempotencia: `importado:${chave}`,
        dados: {
          transportadora: e.transportadora, codigo, dados,
          origem: { loteId: '', arquivo: 'foto da etiqueta no Street', card: null },
          extractor: { nome: 'Street', versao: 'etiqueta-1' },
          destinoId: destino.destinoId, destinoCandidatos: destino.candidatos,
        },
      }).pacote;
    }
    const pacoteId = p.id;
    const passo = `etiqueta:${pacoteId}:${p.versao}`;
    if (p.estado === 'DEVOLVIDO') {
      p = erroDominio(() => registrarEvento(armazem, {
        ...base, id: ctx.ids.novo(), pacoteId, tipo: 'REABERTO_DO_GALPAO', dados: { loteId: '', arquivo: 'foto da etiqueta no Street' }, chaveIdempotencia: `${passo}:reaberto`,
      }), codigo).pacote;
    }
    if (p.estado === 'NAO_ATRIBUIDO' || p.estado === 'RETORNADO') {
      p = erroDominio(() => registrarEvento(armazem, { ...base, id: ctx.ids.novo(), pacoteId, tipo: 'ATRIBUIDO', dados: { ajudante: ref }, chaveIdempotencia: `${passo}:atribuido` }), codigo).pacote;
    }

    let carga = armazem.cargas.ativaDoAjudante(ajudante.id);
    const nova = !carga;
    if (!carga) {
      const prefixo = prefixoCarga(agora, ajudante.nome);
      carga = {
        id: ctx.ids.novo(), codigo: codigoCarga(agora, ajudante.nome, armazem.cargas.contarPorPrefixo(prefixo) + 1), ajudante: ref, pacoteIds: [],
        criadaEm: agora, criadaPor: ajudante.nome, rotaIniciadaEm: null, rotaIniciadaPor: null, finalizadaEm: null, finalizadaPor: null,
      };
      armazem.cargas.criar(carga);
      armazem.cargas.anexarEvento({ id: ctx.ids.novo(), cargaId: carga.id, tipo: 'CARGA_CRIADA', dados: { ajudante: ref, quantidade: 1 }, ator: ajudante.nome, ocorridoEm: agora, registradoEm: agora });
    }
    const cargaRef = { id: carga.id, codigo: carga.codigo };
    const caixa = resolvedorDeUnidade(ctx)(p).caixa;
    p = erroDominio(() => registrarEvento(armazem, {
      ...base, id: ctx.ids.novo(), pacoteId, tipo: 'INCLUIDO_EM_CARGA', dados: { carga: cargaRef, ajudante: ref, ...(caixa ? { caixa: refCaixa(caixa) } : {}) }, chaveIdempotencia: `${passo}:carga:${carga.id}`,
    }), codigo).pacote;
    armazem.cargas.adicionarPacotes(carga.id, [pacoteId]);
    // O pacote já está na mão dele: carga que nasceu aqui sai na hora; carga já na rua recebe o pacote na rua.
    if (nova) iniciarRota(ctx, carga.id, ajudante.nome);
    else if (carga.rotaIniciadaEm) {
      erroDominio(() => registrarEvento(armazem, { ...base, id: ctx.ids.novo(), pacoteId, tipo: 'SAIU_PARA_ROTA', dados: { carga: cargaRef, ajudante: ref }, chaveIdempotencia: `rota:${carga.id}:${pacoteId}` }), codigo);
    }
    return resposta(p, carga, false);
  });
}

const resposta = (p: Pacote, c: Carga, ja: boolean): PacoteDaEtiqueta => ({ pacote_id: p.id, transportadora: p.transportadora, codigo: p.codigo, carga_id: c.id, carga_codigo: c.codigo, ja_estava: ja });
