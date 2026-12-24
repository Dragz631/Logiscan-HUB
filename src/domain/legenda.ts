/** LEGENDA do arquivo de fotos: é por ela que a busca do Telegram acha o pacote, meses depois. Função pura. */
import { fraseDoRecebedor } from './fechamento';
import { dataEHoraSP } from './listaAssociacao';

/** Limite do Telegram para a legenda de uma foto. */
export const LIMITE_DA_LEGENDA = 1024;

export interface PacoteNaLegenda {
  codigo: string;
  destinatario: string;
  endereco: string;
  recebedor: { tipo: string; detalhes: string } | null;
  ajudante: string;
  quando: string;
}

/**
 * Um pacote: a ficha inteira. Vários (lote no mesmo lugar): o que é comum uma vez só, e uma linha por pacote.
 * Se não couber, os nomes saem e ficam os códigos; se nem assim, o que sobrar vai em `resto` (mensagem à parte).
 */
export function legendaDoArquivo(pacotes: PacoteNaLegenda[]): { legenda: string; resto: string | null } {
  if (pacotes.length === 0) return { legenda: 'Foto sem pacote', resto: null };
  const [p] = pacotes;
  const rodape = `${fraseDoRecebedor(p.recebedor)}\n${p.ajudante} · ${dataEHoraSP(new Date(p.quando))}`;
  if (pacotes.length === 1) return { legenda: cortar(`${p.codigo}\n${p.destinatario}\n${p.endereco}\n${rodape}`), resto: null };
  const cabecalho = `${pacotes.length} pacotes · ${p.endereco}\n${rodape}\n`;
  const comNomes = cabecalho + pacotes.map((x) => `${x.codigo} ${x.destinatario}`).join('\n');
  if (comNomes.length <= LIMITE_DA_LEGENDA) return { legenda: comNomes, resto: null };
  const soCodigos = cabecalho + pacotes.map((x) => x.codigo).join('\n');
  if (soCodigos.length <= LIMITE_DA_LEGENDA) return { legenda: soCodigos, resto: null };
  return { legenda: cortar(cabecalho.trimEnd()), resto: pacotes.map((x) => `${x.codigo} ${x.destinatario}`).join('\n').slice(0, 4096) };
}

const cortar = (t: string) => (t.length <= LIMITE_DA_LEGENDA ? t : `${t.slice(0, LIMITE_DA_LEGENDA - 1)}…`);
