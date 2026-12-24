/**
 * Depósito de passagem das fotos no Supabase Storage (bucket PRIVADO). Mesma porta da pasta do PC (`provasFs.ts`).
 * Só o servidor do HUB fala com ele, com a chave de serviço que a Vercel já tem; o celular e o navegador nunca.
 */
import { createHash } from 'node:crypto';
import type { ArmazemDeProvas } from '../application/portas';

const BUCKET = 'provas';

export function criarArmazemDeProvasSupabase(url: string, chave: string, buscar: typeof fetch = fetch): ArmazemDeProvas {
  const raiz = `${url.replace(/\/+$/, '')}/storage/v1`;
  const cabecalhos = { apikey: chave, Authorization: `Bearer ${chave}` };
  const caminho = (sha: string) => `${sha.slice(0, 2)}/${sha}`;
  const falha = async (oQue: string, r: Response) => new Error(`o depósito de fotos não ${oQue} (HTTP ${r.status}: ${(await r.text().catch(() => '')).slice(0, 160)})`);

  const subir = (sha: string, conteudo: Uint8Array, mime: string) =>
    buscar(`${raiz}/object/${BUCKET}/${caminho(sha)}`, {
      method: 'POST',
      headers: { ...cabecalhos, 'Content-Type': mime, 'x-upsert': 'true', 'Cache-Control': 'private, max-age=3600' },
      body: conteudo as BodyInit,
    });

  return {
    async guardar(conteudo, mime) {
      const sha256 = createHash('sha256').update(conteudo).digest('hex');
      let r = await subir(sha256, conteudo, mime);
      if (!r.ok && /bucket not found/i.test(await r.clone().text().catch(() => ''))) {
        // Primeira foto da vida deste HUB: cria o depósito, privado.
        const novo = await buscar(`${raiz}/bucket`, {
          method: 'POST',
          headers: { ...cabecalhos, 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: BUCKET, name: BUCKET, public: false, file_size_limit: 3 * 1024 * 1024, allowed_mime_types: ['image/jpeg', 'image/png', 'image/webp'] }),
        });
        if (!novo.ok && novo.status !== 409) throw await falha('pôde ser criado', novo);
        r = await subir(sha256, conteudo, mime);
      }
      if (!r.ok) throw await falha('guardou a foto', r);
      return { sha256, tamanho: conteudo.byteLength };
    },
    async ler(sha256) {
      if (!/^[0-9a-f]{64}$/.test(sha256)) return undefined;
      const r = await buscar(`${raiz}/object/${BUCKET}/${caminho(sha256)}`, { headers: cabecalhos });
      if (r.status === 404 || r.status === 400) return undefined; // o Storage responde 400 para "não existe"
      if (!r.ok) throw await falha('devolveu a foto', r);
      return new Uint8Array(await r.arrayBuffer());
    },
    async apagar(sha256) {
      if (!/^[0-9a-f]{64}$/.test(sha256)) return;
      const r = await buscar(`${raiz}/object/${BUCKET}/${caminho(sha256)}`, { method: 'DELETE', headers: cabecalhos });
      if (!r.ok && r.status !== 404 && r.status !== 400) throw await falha('apagou a foto', r);
    },
  };
}
