/**
 * O ARQUIVO das fotos no Telegram, pela API oficial de bots (https://core.telegram.org/bots/api). Só chamadas de saída:
 * nenhum programa ligado, nenhum número de telefone. O código do bot nunca aparece em mensagem de erro nem em log.
 */
import { ErroDoArquivo } from '../application/arquivo';
import type { AcessoAoArquivo, ArquivoDeFotos } from '../application/portas';

const API = 'https://api.telegram.org';

interface Resposta<T> {
  ok: boolean;
  result?: T;
  description?: string;
  parameters?: { retry_after?: number; migrate_to_chat_id?: number };
}
interface Mensagem {
  message_id: number;
  photo?: { file_id: string; width: number; height: number }[];
}
interface Conversa {
  id: number;
  type: string;
  title?: string;
}
interface Novidade {
  message?: { chat: Conversa };
  channel_post?: { chat: Conversa };
  my_chat_member?: { chat: Conversa; new_chat_member: { status: string } };
}

const EM_PORTUGUES: [RegExp, string][] = [
  [/unauthorized|not found/i, 'o Telegram não reconheceu o código do bot'],
  [/chat not found|kicked|not a member/i, 'o bot não está mais no grupo'],
  [/not enough rights|have no rights|need administrator/i, 'o bot não tem permissão para isso no grupo'],
  [/too many requests/i, 'o Telegram pediu para ir mais devagar'],
];

export function criarArquivoTelegram(api = API, buscar: typeof fetch = fetch): ArquivoDeFotos {
  async function chamar<T>(token: string, metodo: string, corpo?: FormData | Record<string, unknown>): Promise<T> {
    let r: Resposta<T>;
    try {
      const res = await buscar(`${api}/bot${token}/${metodo}`, {
        method: 'POST',
        ...(corpo instanceof FormData ? { body: corpo } : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo ?? {}) }),
        signal: AbortSignal.timeout(25_000),
      });
      r = (await res.json()) as Resposta<T>;
    } catch {
      throw new ErroDoArquivo('o Telegram não respondeu'); // de propósito sem o erro original: ele pode trazer o endereço com o código
    }
    if (r.ok && r.result !== undefined) return r.result;
    const bruto = r.description ?? 'recusou o pedido';
    const mensagem = EM_PORTUGUES.find(([re]) => re.test(bruto))?.[1] ?? `o Telegram respondeu: ${bruto.replaceAll(token, '…')}`;
    throw new ErroDoArquivo(mensagem, r.parameters?.retry_after ?? null, r.parameters?.migrate_to_chat_id ? String(r.parameters.migrate_to_chat_id) : null);
  }

  /** A maior versão que o Telegram guardou. */
  const referencia = (m: Mensagem) => {
    const maior = [...(m.photo ?? [])].sort((a, b) => b.width * b.height - a.width * a.height)[0];
    if (!maior) throw new ErroDoArquivo('o Telegram não devolveu a referência da foto');
    return { msg: String(m.message_id), ref: maior.file_id };
  };
  const arquivo = (f: { bytes: Uint8Array; mime: string }) => new Blob([f.bytes as BlobPart], { type: f.mime });

  return {
    async identidade(token) {
      const eu = await chamar<{ username: string; first_name: string }>(token, 'getMe');
      return { usuario: eu.username, nome: eu.first_name };
    },
    async gruposRecentes(token) {
      const novidades = await chamar<Novidade[]>(token, 'getUpdates', { allowed_updates: ['message', 'channel_post', 'my_chat_member'], timeout: 0 });
      const grupos = new Map<string, string>();
      for (const n of novidades) {
        const c = n.my_chat_member?.chat ?? n.message?.chat ?? n.channel_post?.chat;
        if (!c || c.type === 'private') continue;
        if (n.my_chat_member && ['left', 'kicked'].includes(n.my_chat_member.new_chat_member.status)) grupos.delete(String(c.id));
        else grupos.set(String(c.id), c.title ?? 'Grupo sem nome');
      }
      return [...grupos].map(([id, titulo]) => ({ id, titulo }));
    },
    async avisar(a, texto) {
      return { msg: String((await chamar<Mensagem>(a.token, 'sendMessage', { chat_id: a.chat, text: texto })).message_id) };
    },
    async mandar(a, fotos) {
      const form = new FormData();
      form.set('chat_id', a.chat);
      form.set('disable_notification', 'true');
      if (fotos.length === 1) {
        form.set('photo', arquivo(fotos[0]), 'foto.jpg');
        if (fotos[0].legenda) form.set('caption', fotos[0].legenda);
        return [referencia(await chamar<Mensagem>(a.token, 'sendPhoto', form))];
      }
      form.set('media', JSON.stringify(fotos.map((f, i) => ({ type: 'photo', media: `attach://f${i}`, ...(f.legenda ? { caption: f.legenda } : {}) }))));
      fotos.forEach((f, i) => form.set(`f${i}`, arquivo(f), `foto${i}.jpg`));
      const msgs = await chamar<Mensagem[]>(a.token, 'sendMediaGroup', form);
      if (msgs.length !== fotos.length) throw new ErroDoArquivo('o Telegram não confirmou todas as fotos');
      return msgs.map(referencia);
    },
    async buscar(a: AcessoAoArquivo, ref) {
      const f = await chamar<{ file_path?: string }>(a.token, 'getFile', { file_id: ref });
      if (!f.file_path) return undefined;
      const r = await buscar(`${api}/file/bot${a.token}/${f.file_path}`, { signal: AbortSignal.timeout(25_000) }).catch(() => undefined);
      return r?.ok ? new Uint8Array(await r.arrayBuffer()) : undefined;
    },
    async apagar(a, msgs) {
      await chamar<boolean>(a.token, 'deleteMessages', { chat_id: a.chat, message_ids: msgs.map(Number) });
    },
  };
}
