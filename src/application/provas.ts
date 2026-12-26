/**
 * PROVAS (fotos da entrega) — recebe a foto que o ajudante tirou no Street e a liga ao(s) pacote(s).
 *
 * O ARQUIVO vai para o depósito de passagem (nome = sha256 do conteúdo); o FATO vira o evento `PROVA_RECEBIDA` de cada
 * pacote. Uma foto pode valer para vários pacotes (o lote deixado no mesmo lugar) e para dois papéis (etiqueta e local
 * numa foto só). Mandar a mesma foto duas vezes não duplica nada.
 *
 * Cada pacote responde por si: um que o HUB ainda não viu como entregue fica em `esperando` (o Street tenta de novo),
 * um que não é do ajudante fica em `recusados`, e isso não atrapalha os outros.
 */
import { ErroDominio, type TipoDeProva } from '../domain/eventos';
import { ErroAplicacao } from './erros';
import type { ArmazemDeProvas, Contexto } from './portas';
import { registrarEvento } from './registrarEvento';

export const TAMANHO_MAXIMO_DA_FOTO = 3 * 1024 * 1024;
export const TIPOS_DE_FOTO = ['image/jpeg', 'image/png', 'image/webp'] as const;
const PAPEIS: readonly TipoDeProva[] = ['FOTO_PACOTE', 'FOTO_LOCAL', 'FOTO_ENTRADA'];

/** Confere o começo do arquivo: o que diz ser JPEG/PNG/WebP tem de começar como um (não só o cabeçalho do pedido). */
function pareceImagem(mime: string, b: Uint8Array): boolean {
  if (mime === 'image/jpeg') return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  if (mime === 'image/png') return b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
  return b.length > 12 && String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP';
}

export function depositoDe(ctx: Contexto): ArmazemDeProvas {
  if (!ctx.provas) throw new ErroAplicacao('SEM_ARMAZEM_DE_FOTOS', 'este HUB não guarda fotos (sem depósito de fotos configurado)', 409);
  return ctx.provas;
}

/** Vai e volta de uma imagem de 4 bytes no depósito. Falha com o motivo. */
export async function conferirDeposito(ctx: Contexto): Promise<void> {
  const d = depositoDe(ctx);
  const { sha256 } = await d.guardar(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), 'image/jpeg');
  if (!(await d.ler(sha256))) throw new Error('o depósito guardou a foto mas não devolveu');
  await d.apagar(sha256);
}

export interface FotoRecebida {
  pacoteIds: string[];
  ajudanteId: string;
  tipos: TipoDeProva[];
  conteudo: Uint8Array;
  mime: string;
  /** Quando a foto foi tirada (ISO), se o celular informou; senão vale a hora em que o HUB a recebeu. */
  tiradaEm?: string;
}

export interface ResultadoDaFoto {
  sha256: string;
  tamanho: number;
  /** Pacotes que já têm esta foto (gravada agora ou antes). */
  aceitos: string[];
  /** O HUB ainda não recebeu a entrega destes: tente de novo daqui a pouco. */
  esperando: string[];
  recusados: { pacoteId: string; codigo: string; mensagem: string }[];
}

export async function receberProva(ctx: Contexto, f: FotoRecebida): Promise<ResultadoDaFoto> {
  const deposito = depositoDe(ctx);
  const tipos = [...new Set(f.tipos)];
  const pacoteIds = [...new Set(f.pacoteIds)];
  if (tipos.length === 0 || tipos.some((t) => !PAPEIS.includes(t))) throw new ErroAplicacao('TIPO_DE_FOTO_INVALIDO', 'o tipo da foto é "pacote", "local" ou "entrada"', 400);
  if (pacoteIds.length === 0 || pacoteIds.length > 100) throw new ErroAplicacao('PACOTES_INVALIDOS', 'diga de quais pacotes é a foto (de 1 a 100)', 400);
  if (!(TIPOS_DE_FOTO as readonly string[]).includes(f.mime)) throw new ErroAplicacao('FORMATO_DE_FOTO_INVALIDO', 'só aceito foto JPEG, PNG ou WebP', 400);
  if (f.conteudo.byteLength === 0) throw new ErroAplicacao('FOTO_VAZIA', 'a foto veio vazia', 400);
  if (f.conteudo.byteLength > TAMANHO_MAXIMO_DA_FOTO) throw new ErroAplicacao('FOTO_GRANDE_DEMAIS', 'a foto passa de 3 MB: reduza antes de enviar', 400);
  if (!pareceImagem(f.mime, f.conteudo)) throw new ErroAplicacao('FOTO_INVALIDA', 'o arquivo não é uma imagem do formato informado', 400);

  const { armazem } = ctx;
  const ajudante = armazem.ajudantes.porId(f.ajudanteId);
  if (!ajudante) throw new ErroAplicacao('AJUDANTE_INEXISTENTE', 'ajudante não encontrado', 404);

  // Antes de guardar o arquivo: se nenhum pacote pode receber a foto agora, não ocupa espaço à toa.
  const esperando: string[] = [];
  const recusados: ResultadoDaFoto['recusados'] = [];
  const podem: string[] = [];
  for (const id of pacoteIds) {
    const p = armazem.pacotes.porId(id);
    if (!p) recusados.push({ pacoteId: id, codigo: 'PACOTE_INEXISTENTE', mensagem: 'pacote não encontrado no HUB' });
    else if (p.responsavelId !== ajudante.id) recusados.push({ pacoteId: id, codigo: 'NAO_E_DO_AJUDANTE', mensagem: `o pacote não está com ${ajudante.nome}` });
    else if (p.estado === 'EM_ROTA' || p.estado === 'ATRIBUIDO') esperando.push(id);
    else podem.push(id);
  }
  if (podem.length === 0) return { sha256: '', tamanho: f.conteudo.byteLength, aceitos: [], esperando, recusados };

  const { sha256, tamanho } = await deposito.guardar(f.conteudo, f.mime);
  const agora = ctx.relogio.agora();
  const tirada = f.tiradaEm && !Number.isNaN(Date.parse(f.tiradaEm)) ? new Date(f.tiradaEm).toISOString() : agora;
  const aceitos: string[] = [];
  armazem.transacao(() => {
    armazem.fotos.registrar({ sha256, mime: f.mime, tamanho, recebidaEm: agora });
    for (const pacoteId of podem) {
      try {
        for (const tipo of tipos) {
          registrarEvento(armazem, {
            id: ctx.ids.novo(),
            pacoteId,
            tipo: 'PROVA_RECEBIDA',
            dados: { ajudante: { id: ajudante.id, nome: ajudante.nome }, tipo, sha256, mime: f.mime, tamanho },
            ator: ajudante.nome,
            origem: 'street',
            ocorridoEm: tirada,
            registradoEm: agora,
            chaveIdempotencia: `prova:${pacoteId}:${tipo}:${sha256}`,
          });
          armazem.fotos.vincular({ sha256, pacoteId, tipo });
        }
        aceitos.push(pacoteId);
      } catch (e) {
        if (!(e instanceof ErroDominio)) throw e;
        recusados.push({ pacoteId, codigo: e.codigo, mensagem: e.message });
      }
    }
  });
  return { sha256, tamanho, aceitos, esperando, recusados };
}

/** Onde o arquivo da foto está agora: no HUB, só no arquivo definitivo, ou apagado (passou o prazo da acareação). */
export type LugarDaFoto = 'HUB' | 'ARQUIVO' | 'APAGADA';

export interface ProvaDoPacote {
  tipo: TipoDeProva;
  sha256: string;
  mime: string;
  tamanho: number;
  enviadoPor: string;
  tiradaEm: string;
  recebidaEm: string;
  onde: LugarDaFoto;
}

/** As fotos de um pacote, na ordem em que chegaram (o fato vem do histórico; o lugar do arquivo, da tabela de fotos). */
export function provasDoPacote(ctx: Contexto, pacoteId: string): ProvaDoPacote[] {
  const lugar = new Map(ctx.armazem.fotos.fotosDosPacotes([pacoteId]).map((v) => [v.sha256, v.foto]));
  const lista: ProvaDoPacote[] = [];
  for (const e of ctx.armazem.eventos.doPacote(pacoteId)) {
    if (e.tipo !== 'PROVA_RECEBIDA') continue;
    const f = lugar.get(e.dados.sha256);
    lista.push({
      tipo: e.dados.tipo,
      sha256: e.dados.sha256,
      mime: e.dados.mime,
      tamanho: e.dados.tamanho,
      enviadoPor: e.dados.ajudante.nome,
      tiradaEm: e.ocorridoEm,
      recebidaEm: e.registradoEm,
      onde: f?.noHub ? 'HUB' : f?.arquivoRef && !f.expiradaEm ? 'ARQUIVO' : 'APAGADA',
    });
  }
  return lista;
}
