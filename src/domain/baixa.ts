/**
 * ESTEIRA DE BAIXAS — regras puras: em que pé está cada entrega e em que ordem elas passam.
 *
 * A baixa de verdade é feita À MÃO no app da transportadora. A Esteira mostra UM pacote por vez, pronto para bipar e
 * fotografar, e só anda quando a pessoa diz que deu baixa. Pacote sem foto não entra na fila: aparece à parte, com o
 * nome de quem entregou, para ser cobrado.
 */
import { chaveTexto } from './destino/texto';

export type SituacaoNaEsteira = 'PRONTO' | 'SEM_FOTO' | 'SEPARADO';

export interface ParaOrdenar {
  pacoteId: string;
  codigo: string;
  ajudanteId: string;
  rua: string;
  numero: string;
  quando: string;
  /** sha256 da foto do local, se houver: a mesma foto = o mesmo lugar, com certeza. */
  fotoDoLocal: string | null;
}

/** Entregas do mesmo ajudante no mesmo endereço, com até este intervalo, são o mesmo lote. */
const JANELA_DO_LOTE_MS = 20 * 60_000;

export interface Lote {
  chave: string;
  posicao: number;
  tamanho: number;
}

/**
 * Ordem da fila: da entrega mais antiga para a mais nova, com os pacotes do MESMO lugar sempre em sequência
 * (a transportadora deixa bipar vários de uma vez). Devolve os ids em ordem e o lote de cada um.
 */
export function ordenarEsteira(itens: ParaOrdenar[]): { ordem: string[]; lotes: Map<string, Lote> } {
  const porTempo = [...itens].sort((a, b) => a.quando.localeCompare(b.quando) || a.codigo.localeCompare(b.codigo));
  const grupos: { ate: number; endereco: string; fotos: Set<string>; itens: ParaOrdenar[] }[] = [];
  for (const i of porTempo) {
    const endereco = `${i.ajudanteId}|${chaveTexto(i.rua)}|${chaveTexto(i.numero)}`;
    const t = Date.parse(i.quando);
    const g = grupos.find((x) => (i.fotoDoLocal !== null && x.fotos.has(i.fotoDoLocal)) || (x.endereco === endereco && t - x.ate <= JANELA_DO_LOTE_MS));
    if (!g) {
      grupos.push({ ate: t, endereco, fotos: new Set(i.fotoDoLocal ? [i.fotoDoLocal] : []), itens: [i] });
      continue;
    }
    g.ate = Math.max(g.ate, t);
    if (i.fotoDoLocal) g.fotos.add(i.fotoDoLocal);
    g.itens.push(i);
  }
  const lotes = new Map<string, Lote>();
  for (const g of grupos) g.itens.forEach((i, n) => lotes.set(i.pacoteId, { chave: g.itens[0].pacoteId, posicao: n + 1, tamanho: g.itens.length }));
  return { ordem: grupos.flatMap((g) => g.itens.map((i) => i.pacoteId)), lotes };
}

/** O que a Esteira precisa saber de um item para arrumar a fila (o resto do item passa intacto). */
export interface NaFila extends ParaOrdenar {
  situacao: SituacaoNaEsteira;
}

/** Arruma a esteira: a fila na ordem de passar, quem está sem foto e quem deu problema, cada um com o seu lote. */
export function arrumarEsteira<T extends NaFila>(itens: T[]): Record<'fila' | 'semFoto' | 'separados', (T & { lote: Lote | null })[]> {
  const { ordem, lotes } = ordenarEsteira(itens);
  const porId = new Map(itens.map((i) => [i.pacoteId, i]));
  const emOrdem = ordem.map((id) => ({ ...porId.get(id)!, lote: lotes.get(id)!.tamanho > 1 ? lotes.get(id)! : null }));
  return {
    fila: emOrdem.filter((i) => i.situacao === 'PRONTO'),
    semFoto: emOrdem.filter((i) => i.situacao === 'SEM_FOTO'),
    separados: emOrdem.filter((i) => i.situacao === 'SEPARADO'),
  };
}

/** Nome curto para escrever no app da transportadora: só o nome de quem recebeu, sem "Recebido por". */
export function nomeParaBaixa(r: { tipo: string; detalhes: string } | null, destinatario: string): string {
  const nome = r?.detalhes.trim() ?? '';
  // "Próprio Morador" não é nome de ninguém: quem recebeu foi o destinatário.
  if (!nome || chaveTexto(nome) === chaveTexto('Próprio Morador') || chaveTexto(nome) === chaveTexto('proprio_morador')) return destinatario;
  return nome;
}
