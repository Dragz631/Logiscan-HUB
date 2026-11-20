/**
 * PROVAS (fotos da entrega) — recebe a foto que o ajudante tirou no Street e a liga ao pacote.
 *
 * O ARQUIVO vai para o armazém de provas (pasta do PC, nome = sha256 do conteúdo); o HUB só grava o FATO como
 * evento `PROVA_RECEBIDA` (qual foto, de que tipo, quem mandou). Mandar a mesma foto duas vezes não duplica:
 * o arquivo é o mesmo e o evento tem chave de idempotência `prova:<pacote>:<tipo>:<sha256>`.
 *
 * Só quem tem o pacote pode mandar foto dele, e só depois de a entrega ter sido registrada. O Street, se chegar
 * antes (409 ENTREGA_AINDA_NAO_REGISTRADA), tenta de novo mais tarde, como já faz com os eventos.
 */
import type { TipoDeProva } from '../domain/eventos';
import { ErroAplicacao } from './erros';
import type { ArmazemDeProvas, Contexto } from './portas';
import { registrarEvento } from './registrarEvento';

export const TAMANHO_MAXIMO_DA_FOTO = 3 * 1024 * 1024;
export const TIPOS_DE_FOTO = ['image/jpeg', 'image/png', 'image/webp'] as const;

/** Confere o começo do arquivo: o que diz ser JPEG/PNG/WebP tem de começar como um (não só o cabeçalho do pedido). */
function pareceImagem(mime: string, b: Uint8Array): boolean {
  if (mime === 'image/jpeg') return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  if (mime === 'image/png') return b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
  return b.length > 12 && String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP';
}

function armazemDe(ctx: Contexto): ArmazemDeProvas {
  if (!ctx.provas) throw new ErroAplicacao('SEM_ARMAZEM_DE_FOTOS', 'este HUB não guarda fotos (sem pasta de provas configurada)', 409);
  return ctx.provas;
}

export interface FotoRecebida {
  pacoteId: string;
  ajudanteId: string;
  tipo: TipoDeProva;
  conteudo: Uint8Array;
  mime: string;
  /** Quando a foto foi tirada (ISO), se o celular informou; senão vale a hora em que o HUB a recebeu. */
  tiradaEm?: string;
}

export async function receberProva(ctx: Contexto, f: FotoRecebida): Promise<{ sha256: string; tamanho: number; repetida: boolean }> {
  const armazemDeFotos = armazemDe(ctx);
  if (f.tipo !== 'FOTO_PACOTE' && f.tipo !== 'FOTO_LOCAL' && f.tipo !== 'FOTO_ENTRADA') throw new ErroAplicacao('TIPO_DE_FOTO_INVALIDO', 'o tipo da foto é "pacote", "local" ou "entrada"', 400);
  if (!(TIPOS_DE_FOTO as readonly string[]).includes(f.mime)) throw new ErroAplicacao('FORMATO_DE_FOTO_INVALIDO', 'só aceito foto JPEG, PNG ou WebP', 400);
  if (f.conteudo.byteLength === 0) throw new ErroAplicacao('FOTO_VAZIA', 'a foto veio vazia', 400);
  if (f.conteudo.byteLength > TAMANHO_MAXIMO_DA_FOTO) throw new ErroAplicacao('FOTO_GRANDE_DEMAIS', 'a foto passa de 3 MB: reduza antes de enviar', 400);
  if (!pareceImagem(f.mime, f.conteudo)) throw new ErroAplicacao('FOTO_INVALIDA', 'o arquivo não é uma imagem do formato informado', 400);

  const { armazem } = ctx;
  const pacote = armazem.pacotes.porId(f.pacoteId);
  if (!pacote) throw new ErroAplicacao('PACOTE_INEXISTENTE', 'pacote não encontrado', 404);
  const ajudante = armazem.ajudantes.porId(f.ajudanteId);
  if (!ajudante) throw new ErroAplicacao('AJUDANTE_INEXISTENTE', 'ajudante não encontrado', 404);

  // O arquivo primeiro (endereçado por conteúdo: repetir é inofensivo); depois, numa transação, o fato.
  const { sha256, tamanho } = await armazemDeFotos.guardar(f.conteudo, f.mime);
  const agora = ctx.relogio.agora();
  const tirada = f.tiradaEm && !Number.isNaN(Date.parse(f.tiradaEm)) ? new Date(f.tiradaEm).toISOString() : agora;
  const resultado = armazem.transacao(() =>
    registrarEvento(armazem, {
      id: ctx.ids.novo(),
      pacoteId: pacote.id,
      tipo: 'PROVA_RECEBIDA',
      dados: { ajudante: { id: ajudante.id, nome: ajudante.nome }, tipo: f.tipo, sha256, mime: f.mime, tamanho },
      ator: ajudante.nome,
      origem: 'street',
      ocorridoEm: tirada,
      registradoEm: agora,
      chaveIdempotencia: `prova:${pacote.id}:${f.tipo}:${sha256}`,
    }),
  );
  return { sha256, tamanho, repetida: !resultado.gravado };
}

export interface ProvaDoPacote {
  tipo: TipoDeProva;
  sha256: string;
  mime: string;
  tamanho: number;
  enviadoPor: string;
  tiradaEm: string;
  recebidaEm: string;
}

/** As fotos de um pacote, na ordem em que chegaram (o histórico é a fonte: nada de tabela à parte). */
export function provasDoPacote(ctx: Contexto, pacoteId: string): ProvaDoPacote[] {
  const lista: ProvaDoPacote[] = [];
  for (const e of ctx.armazem.eventos.doPacote(pacoteId)) {
    if (e.tipo !== 'PROVA_RECEBIDA') continue;
    lista.push({ tipo: e.dados.tipo, sha256: e.dados.sha256, mime: e.dados.mime, tamanho: e.dados.tamanho, enviadoPor: e.dados.ajudante.nome, tiradaEm: e.ocorridoEm, recebidaEm: e.registradoEm });
  }
  return lista;
}

/** O arquivo da foto, só se o HUB tem um evento dela (ninguém lê arquivo solto pelo hash). */
export async function lerProva(ctx: Contexto, pacoteId: string, sha256: string): Promise<{ bytes: Uint8Array; mime: string } | undefined> {
  const prova = provasDoPacote(ctx, pacoteId).find((p) => p.sha256 === sha256);
  if (!prova) return undefined;
  const bytes = await armazemDe(ctx).ler(sha256);
  return bytes ? { bytes, mime: prova.mime } : undefined;
}
