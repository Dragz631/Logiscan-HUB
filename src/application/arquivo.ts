/**
 * ARQUIVO DAS FOTOS — manda cada foto para o grupo do Telegram, confere que chegou e só então deixa ela sair do HUB.
 *
 * Não existe um processo ligado o tempo todo: `passoDoArquivo` faz um pouco por vez e é chamado quando chega foto,
 * enquanto a Esteira está aberta e uma vez por dia. Pode rodar em duas instâncias ao mesmo tempo: cada foto é
 * reservada antes de sair. Regra que manda em tudo: SEM a confirmação do arquivo, nenhuma foto é apagada do HUB.
 */
import type { Evento } from '../domain/eventos';
import { type PacoteNaLegenda, legendaDoArquivo } from '../domain/legenda';
import { ErroAplicacao } from './erros';
import type { AcessoAoArquivo, Contexto, Foto } from './portas';
import { depositoDe } from './provas';
import { cifrar, decifrar } from './segredos';

const CHAVE_TOKEN = 'arquivo.token';
const CHAVE_CHAT = 'arquivo.chat';
const CHAVE_TITULO = 'arquivo.titulo';
const CHAVE_BOT = 'arquivo.bot';
const CHAVE_PAUSA = 'arquivo.pausa';

/** O Telegram aceita 20 mensagens por minuto num grupo; cada foto do álbum conta como uma. */
export const FOTOS_POR_MINUTO = 18;
export const FOTOS_POR_ALBUM = 10;
/** Espera o ajudante terminar as fotos do pacote antes de mandar (assim saem juntas). */
const ESPERA_DO_CONJUNTO_MS = 3 * 60_000;
/** Reserva de quem estava mandando e sumiu (a função da nuvem caiu no meio). */
const RESERVA_VENCE_MS = 10 * 60_000;
/** Tempo para desfazer uma baixa marcada por engano antes de a foto sair do HUB. */
export const FOLGA_DEPOIS_DA_BAIXA_MS = 30 * 60_000;
/** Prazo da acareação: depois disso a foto é apagada também do arquivo. */
export const DIAS_NO_ARQUIVO = 90;

/** Limite do plano grátis do depósito de passagem. */
const LIMITE_DO_DEPOSITO = 1024 * 1024 * 1024;

const antes = (iso: string, ms: number) => new Date(Date.parse(iso) - ms).toISOString();

/** Segredo do ambiente que cifra o código do bot. Sem ele não se guarda código nenhum. */
function segredo(): string {
  const s = process.env.HUB_SEGREDO || process.env.SUPABASE_JWT_SECRET || process.env.POSTGRES_PASSWORD;
  if (!s) throw new ErroAplicacao('SEM_SEGREDO', 'este HUB não tem onde guardar o código do bot com segurança', 409);
  return s;
}

function tokenGuardado(ctx: Contexto): string | undefined {
  const c = ctx.armazem.configuracoes.ler(CHAVE_TOKEN);
  return c ? decifrar(c, segredo()) : undefined;
}

function acesso(ctx: Contexto): AcessoAoArquivo | undefined {
  const chat = ctx.armazem.configuracoes.ler(CHAVE_CHAT);
  if (!ctx.arquivo || !chat) return undefined;
  const token = tokenGuardado(ctx);
  return token ? { token, chat } : undefined;
}

export interface SituacaoDoArquivo {
  /** DESLIGADO = falta o código do bot; SEM_GRUPO = falta escolher o grupo; LIGADO = mandando. */
  situacao: 'DESLIGADO' | 'SEM_GRUPO' | 'LIGADO';
  bot: string | null;
  grupo: string | null;
  esperando: number;
  comErro: number;
  fotosNoHub: number;
  /** 0 a 1: quanto do depósito de passagem está ocupado. */
  ocupacao: number;
}

export function situacaoDoArquivo(ctx: Contexto): SituacaoDoArquivo {
  const { configuracoes, fotos } = ctx.armazem;
  const r = fotos.resumo();
  const temBot = !!ctx.arquivo && !!configuracoes.ler(CHAVE_TOKEN);
  return {
    situacao: !temBot ? 'DESLIGADO' : configuracoes.ler(CHAVE_CHAT) ? 'LIGADO' : 'SEM_GRUPO',
    bot: configuracoes.ler(CHAVE_BOT) ?? null,
    grupo: configuracoes.ler(CHAVE_TITULO) ?? null,
    esperando: r.esperandoArquivo,
    comErro: r.comErro,
    fotosNoHub: r.noHub,
    ocupacao: Math.min(1, r.bytesNoHub / LIMITE_DO_DEPOSITO),
  };
}

const portaDo = (ctx: Contexto) => {
  if (!ctx.arquivo) throw new ErroAplicacao('SEM_ARQUIVO', 'este HUB não tem ligação com o Telegram', 409);
  return ctx.arquivo;
};

/** Passo 1: guarda (cifrado) o código do bot, depois de conferir com o Telegram que ele existe. */
export async function ligarBot(ctx: Contexto, e: { token: string; ator: string }): Promise<{ bot: string }> {
  const token = e.token.trim();
  if (!/^\d{5,}:[\w-]{30,}$/.test(token)) throw new ErroAplicacao('CODIGO_INVALIDO', 'este não parece ser o código do bot (é um número, dois pontos e um texto comprido)', 400);
  const quem = await portaDo(ctx).identidade(token);
  const guardado = cifrar(token, segredo());
  const { configuracoes } = ctx.armazem;
  const agora = ctx.relogio.agora();
  ctx.armazem.transacao(() => {
    // Trocar de bot obriga a escolher o grupo de novo (e as fotos antigas só o bot antigo busca).
    if (configuracoes.ler(CHAVE_BOT) !== quem.usuario) for (const c of [CHAVE_CHAT, CHAVE_TITULO, CHAVE_PAUSA]) configuracoes.apagar(c);
    configuracoes.gravar(CHAVE_TOKEN, guardado, agora, e.ator);
    configuracoes.gravar(CHAVE_BOT, quem.usuario, agora, e.ator);
  });
  return { bot: quem.usuario };
}

/** Passo 2: em que grupos o bot está. */
export async function gruposDoBot(ctx: Contexto): Promise<{ id: string; titulo: string }[]> {
  const token = tokenGuardado(ctx);
  if (!token) throw new ErroAplicacao('SEM_BOT', 'primeiro coloque o código do bot', 409);
  return portaDo(ctx).gruposRecentes(token);
}

/** Passo 3: escolhe o grupo, provando que o bot consegue escrever lá. */
export async function escolherGrupo(ctx: Contexto, e: { id: string; titulo: string; ator: string }): Promise<void> {
  const token = tokenGuardado(ctx);
  if (!token) throw new ErroAplicacao('SEM_BOT', 'primeiro coloque o código do bot', 409);
  await portaDo(ctx).avisar({ token, chat: e.id }, 'LogiScan ligado aqui. As fotos das entregas vão chegar neste grupo.\nPara achar uma foto, pesquise pelo número do pacote.');
  const agora = ctx.relogio.agora();
  ctx.armazem.transacao(() => {
    ctx.armazem.configuracoes.gravar(CHAVE_CHAT, e.id, agora, e.ator);
    ctx.armazem.configuracoes.gravar(CHAVE_TITULO, e.titulo, agora, e.ator);
  });
}

/** Erro do Telegram que o HUB sabe tratar. */
export class ErroDoArquivo extends Error {
  constructor(mensagem: string, readonly esperarSegundos: number | null = null, readonly novoChat: string | null = null) {
    super(mensagem);
  }
}

export interface PassoDoArquivo {
  mandadas: number;
  apagadasDoHub: number;
  expiradas: number;
  erro: string | null;
}

/** Um passo: manda alguns álbuns, tira do HUB o que já pode sair e (com `faxina`) apaga o que passou do prazo. */
export async function passoDoArquivo(ctx: Contexto, op: { albuns?: number; faxina?: boolean } = {}): Promise<PassoDoArquivo> {
  const r: PassoDoArquivo = { mandadas: 0, apagadasDoHub: 0, expiradas: 0, erro: null };
  const a = acesso(ctx);
  if (!a) return r;
  try {
    for (let n = 0; n < (op.albuns ?? 1); n++) {
      const mandadas = await mandarUmAlbum(ctx, a);
      if (mandadas === 0) break;
      r.mandadas += mandadas;
    }
  } catch (e) {
    r.erro = (e as Error).message;
  }
  r.apagadasDoHub = await tirarDoHub(ctx, 20);
  if (op.faxina) r.expiradas = await expirar(ctx, a);
  return r;
}

async function mandarUmAlbum(ctx: Contexto, a: AcessoAoArquivo): Promise<number> {
  const { armazem } = ctx;
  const agora = ctx.relogio.agora();
  const pausa = armazem.configuracoes.ler(CHAVE_PAUSA);
  if (pausa && pausa > agora) return 0;
  const vencida = antes(agora, RESERVA_VENCE_MS);

  const reservadas = armazem.transacao(() => {
    const vagas = FOTOS_POR_MINUTO - armazem.fotos.contarArquivadasDesde(antes(agora, 60_000));
    if (vagas <= 0) return [];
    const album = proximoAlbum(ctx, armazem.fotos.aArquivar(vencida, 200), agora).slice(0, Math.min(vagas, FOTOS_POR_ALBUM));
    const minhas = new Set(armazem.fotos.reservar(album.map((f) => f.sha256), agora, vencida));
    return album.filter((f) => minhas.has(f.sha256));
  });
  if (reservadas.length === 0) return 0;

  const shas = reservadas.map((f) => f.sha256);
  try {
    const deposito = depositoDe(ctx);
    const bytes = await Promise.all(reservadas.map((f) => deposito.ler(f.sha256)));
    const sumidas = shas.filter((_, i) => !bytes[i]);
    if (sumidas.length) armazem.fotos.falhou(sumidas, 'o arquivo da foto não está mais no HUB');
    const presentes = reservadas.map((f, i) => ({ f, bytes: bytes[i] })).filter((x): x is { f: Foto; bytes: Uint8Array } => !!x.bytes);
    if (presentes.length === 0) return 0;
    const { legenda, resto } = legendaDoArquivo(pacotesDoAlbum(ctx, presentes.map((x) => x.f.sha256)));
    const mandadas = await portaDo(ctx).mandar(a, presentes.map((x, i) => ({ bytes: x.bytes, mime: x.f.mime, legenda: i === 0 ? legenda : undefined })));
    const em = ctx.relogio.agora();
    armazem.transacao(() => presentes.forEach((x, i) => armazem.fotos.arquivada(x.f.sha256, em, { chat: a.chat, ...mandadas[i] })));
    if (resto) await portaDo(ctx).avisar(a, resto).catch(() => undefined);
    return presentes.length;
  } catch (e) {
    const erro = e as Error;
    armazem.fotos.falhou(shas, erro.message);
    if (erro instanceof ErroDoArquivo) {
      if (erro.esperarSegundos) armazem.configuracoes.gravar(CHAVE_PAUSA, new Date(Date.parse(agora) + erro.esperarSegundos * 1000).toISOString(), agora, 'HUB');
      if (erro.novoChat) armazem.configuracoes.gravar(CHAVE_CHAT, erro.novoChat, agora, 'HUB'); // o grupo virou supergrupo: mudou de número
    }
    throw e;
  }
}

/** As próximas fotos que devem sair JUNTAS: as do mesmo pacote e as do mesmo lote, a partir da mais antiga pronta. */
function proximoAlbum(ctx: Contexto, pendentes: Foto[], agora: string): Foto[] {
  if (pendentes.length === 0) return [];
  const { fotos, pacotes } = ctx.armazem;
  // Todas as fotos desses pacotes, inclusive as que já foram: a foto do lugar que saiu no álbum anterior continua ligando o lote.
  const vinculos = fotos.fotosDosPacotes([...new Set(fotos.vinculosDasFotos(pendentes.map((f) => f.sha256)).map((v) => v.pacoteId))]);
  const pacotesDe = new Map<string, string[]>();
  const fotosDe = new Map<string, string[]>();
  for (const v of vinculos) {
    pacotesDe.set(v.sha256, [...(pacotesDe.get(v.sha256) ?? []), v.pacoteId]);
    fotosDe.set(v.pacoteId, [...(fotosDe.get(v.pacoteId) ?? []), v.sha256]);
  }
  const limite = antes(agora, ESPERA_DO_CONJUNTO_MS);
  const vistas = new Set<string>();
  for (const f of pendentes) {
    if (vistas.has(f.sha256)) continue;
    // Anda pelo grafo foto ↔ pacote: tudo o que se liga vai no mesmo álbum.
    const conjunto = new Set<string>([f.sha256]);
    const ids = new Set<string>();
    for (const sha of conjunto) {
      for (const p of pacotesDe.get(sha) ?? []) {
        if (ids.has(p)) continue;
        ids.add(p);
        for (const s of fotosDe.get(p) ?? []) conjunto.add(s);
      }
    }
    conjunto.forEach((s) => vistas.add(s));
    const velha = f.recebidaEm <= limite;
    const completo = velha || [...ids].every((id) => pacotes.porId(id)?.confirmacaoEntrega?.faltando.every((x) => x !== 'foto_pacote' && x !== 'foto_local') ?? true);
    if (completo) return pendentes.filter((x) => conjunto.has(x.sha256));
  }
  return [];
}

/** De quais pacotes a legenda fala: os das etiquetas do álbum (ou todos, se o álbum só tem foto do lugar). */
function pacotesDoAlbum(ctx: Contexto, shas: string[]): PacoteNaLegenda[] {
  const vinculos = ctx.armazem.fotos.vinculosDasFotos(shas);
  const deEtiqueta = vinculos.filter((v) => v.tipo === 'FOTO_PACOTE');
  const ids = [...new Set((deEtiqueta.length ? deEtiqueta : vinculos).map((v) => v.pacoteId))];
  return ids.flatMap((id) => {
    const p = ctx.armazem.pacotes.porId(id);
    if (!p) return [];
    const entrega = ctx.armazem.eventos.doPacote(id).findLast((e): e is Extract<Evento, { tipo: 'ENTREGA_REGISTRADA' }> => e.tipo === 'ENTREGA_REGISTRADA');
    return [{
      codigo: p.codigo,
      destinatario: p.dados.destinatario || 'Morador',
      endereco: `${p.dados.rua}, ${p.dados.numero || 'S/N'}${p.dados.complemento ? ` · ${p.dados.complemento}` : ''}`,
      recebedor: entrega?.dados.recebedor ?? null,
      ajudante: entrega?.dados.ajudante.nome ?? '',
      quando: entrega?.ocorridoEm ?? p.atualizadoEm,
    }];
  });
}

/** Tira do HUB as fotos já arquivadas cujos pacotes TODOS tiveram baixa há mais que a folga. */
async function tirarDoHub(ctx: Contexto, limite: number): Promise<number> {
  if (!ctx.provas) return 0;
  let n = 0;
  for (const f of ctx.armazem.fotos.podemSairDoHub(antes(ctx.relogio.agora(), FOLGA_DEPOIS_DA_BAIXA_MS), limite)) {
    try {
      await ctx.provas.apagar(f.sha256);
      ctx.armazem.fotos.saiuDoHub(f.sha256);
      n++;
    } catch {
      break; // o depósito não respondeu: tenta no próximo passo
    }
  }
  return n;
}

/** Apaga do arquivo o que passou do prazo da acareação. */
async function expirar(ctx: Contexto, a: AcessoAoArquivo): Promise<number> {
  const agora = ctx.relogio.agora();
  const velhas = ctx.armazem.fotos.arquivadasAntesDe(antes(agora, DIAS_NO_ARQUIVO * 86_400_000), 100).filter((f) => f.arquivoChat === a.chat && f.arquivoMsg);
  if (velhas.length === 0) return 0;
  try {
    await portaDo(ctx).apagar(a, velhas.map((f) => f.arquivoMsg!));
  } catch {
    return 0; // sem permissão de apagar no grupo, ou fora do ar: as fotos continuam lá e o HUB continua sabendo
  }
  ctx.armazem.fotos.expirou(velhas.map((f) => f.sha256), agora);
  return velhas.length;
}

/** O arquivo da foto de um pacote: do HUB se ainda está aqui, senão buscada no Telegram. Ninguém lê foto solta pelo hash. */
export async function lerFoto(ctx: Contexto, pacoteId: string, sha256: string): Promise<{ bytes: Uint8Array; mime: string } | undefined> {
  const v = ctx.armazem.fotos.fotosDosPacotes([pacoteId]).find((x) => x.sha256 === sha256);
  if (!v) return undefined;
  if (v.foto.noHub && ctx.provas) {
    const bytes = await ctx.provas.ler(sha256);
    if (bytes) return { bytes, mime: v.foto.mime };
  }
  const a = acesso(ctx);
  if (!a || !v.foto.arquivoRef || v.foto.expiradaEm) return undefined;
  const bytes = await portaDo(ctx).buscar(a, v.foto.arquivoRef);
  return bytes ? { bytes, mime: 'image/jpeg' } : undefined;
}
