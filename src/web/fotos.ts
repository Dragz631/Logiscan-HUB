/**
 * Fotos da entrega na tela. O `<img>` não manda login, então a foto é buscada com o token e vira um endereço local.
 * Guarda as últimas em memória: a Esteira pede as próximas antes de a pessoa chegar nelas.
 */
import { useEffect, useState } from 'react';
import { cabecalhoDeAutorizacao, lerSessao, tentarRenovar } from './sessao';

const GUARDAR = 24;
const memoria = new Map<string, Promise<string>>();

async function buscar(pacoteId: string, sha256: string, jaRenovou = false): Promise<string> {
  const r = await fetch(`/api/pacotes/${pacoteId}/provas/${sha256}`, { headers: cabecalhoDeAutorizacao() });
  if (r.status === 401 && !jaRenovou && lerSessao() && (await tentarRenovar())) return buscar(pacoteId, sha256, true);
  if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { mensagem?: string } | null)?.mensagem ?? 'a foto não abriu');
  return URL.createObjectURL(await r.blob());
}

/** Endereço local da foto (da memória, se já veio). */
export function pegarFoto(pacoteId: string, sha256: string): Promise<string> {
  const ja = memoria.get(sha256);
  if (ja) {
    memoria.delete(sha256); // volta para o fim da fila: foi usada agora
    memoria.set(sha256, ja);
    return ja;
  }
  const p = buscar(pacoteId, sha256);
  memoria.set(sha256, p);
  p.catch(() => memoria.delete(sha256));
  for (const [sha, velha] of memoria) {
    if (memoria.size <= GUARDAR) break;
    memoria.delete(sha);
    velha.then((u) => URL.revokeObjectURL(u)).catch(() => undefined);
  }
  return p;
}

export type FotoNaTela = { url: string | null; erro: string | null; tentarDeNovo: () => void };

export function useFoto(pacoteId: string, sha256: string): FotoNaTela {
  const [estado, setEstado] = useState<{ sha: string; url: string | null; erro: string | null }>({ sha: '', url: null, erro: null });
  const [vez, setVez] = useState(0);
  useEffect(() => {
    let vale = true;
    pegarFoto(pacoteId, sha256)
      .then((url) => vale && setEstado({ sha: sha256, url, erro: null }))
      .catch((e: Error) => vale && setEstado({ sha: sha256, url: null, erro: e.message }));
    return () => {
      vale = false;
    };
  }, [pacoteId, sha256, vez]);
  const meu = estado.sha === sha256; // enquanto a nova não chega, nunca mostra a foto do pacote anterior
  return { url: meu ? estado.url : null, erro: meu ? estado.erro : null, tentarDeNovo: () => setVez((n) => n + 1) };
}
