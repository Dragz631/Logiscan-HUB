/**
 * CAIXAS — a mesa de triagem do Hugo.
 *
 *   saca de pacotes  →  cada pacote vai para uma CAIXA  →  a caixa inteira vai para um ajudante
 *
 * A caixa é uma região operacional com número ("1", "1.2", "10.1"): uma rua (Carlos Seidl), um lugar com
 * ruas dentro (Manilha, Quinta do Caju, Vila Militar) ou uma associação. "Associações" agrupa as 4 associações.
 *
 * Em qual caixa um pacote fica (do mais forte para o mais fraco):
 *   1. o Hugo decidiu À MÃO para esse pacote (evento CAIXA_DEFINIDA);
 *   2. MEMÓRIA DA PESSOA: a mesma pessoa (nome) na mesma rua já foi para uma caixa — ela manda
 *      (ex.: endereço na Carlos Seidl, mas entregue na associação);
 *   3. MEMÓRIA DA RUA: a rua (identidade + CEP) pertence a uma caixa — MAS, se o complemento do pacote cita o
 *      nome de OUTRA caixa (ex.: rua Carlos Seidl, complemento "Deposito do Letinho manilha"), o HUB não
 *      decide "pela rua": pergunta ao Hugo (É Carlos Seidl ou Manilha?) e a resposta vira memória da pessoa;
 *   4. CEP, o desempate: a rua existe em mais de uma caixa ("Rua C" da Manilha e do SEAC) ou ninguém conhece a rua.
 *      Vale o que o Hugo já respondeu para rua + CEP; depois, a caixa ÚNICA das outras ruas com esse CEP;
 *   5. senão: SEM CAIXA → pergunta ao Hugo na triagem, e a resposta fica guardada. Nunca chuta.
 */
import { chaveTexto } from './destino/texto';

/** A mesma pessoa = mesmo nome (sem acento/maiúscula/pontuação) na mesma rua (street_id). */
export function chavePessoa(nome: string, ruaId: string): string {
  const n = chaveTexto(nome);
  return n && ruaId ? `${n}|${ruaId}` : '';
}

export interface MemoriaPessoa {
  chave: string;
  nome: string;
  ruaId: string;
  ruaNome: string;
  cep: string;
  caixaId: string;
  definidaEm: string;
  definidaPor: string;
}

export interface EventoPessoa {
  id: string;
  chave: string;
  tipo: 'PESSOA_NA_CAIXA';
  dados: { nome: string; rua: { id: string; nome: string }; de: string | null; para: string; pacote?: { id: string; codigo: string } };
  ator: string;
  ocorridoEm: string;
}

export type OrigemCaixa = 'manual' | 'pessoa' | 'numero' | 'rua' | 'cep';

const PALAVRAS_DE_RUA = new Set(['rua', 'avenida', 'av', 'travessa', 'tv', 'beco', 'alameda', 'estrada', 'praca', 'associacao']);
const LIGACOES = new Set(['da', 'do', 'de', 'dos', 'das', 'e']);
/** Termo curto demais ("canal", "f") aparece em qualquer frase: não serve para reconhecer uma caixa. */
const MINIMO_DO_TERMO = 6;

/**
 * Como o complemento de um pacote costuma CITAR uma caixa ou uma rua: o nome sem a palavra de rua e sem as
 * ligações do começo. "Rua Carlos Seidl" → "carlos seidl"; "Associação da Chatuba" → "chatuba"; "Manilha" → "manilha".
 * Devolve '' se sobrar pouca coisa (genérico demais).
 */
export function termoDoNome(nome: string): string {
  const palavras = chaveTexto(nome).split(' ').filter(Boolean);
  while (palavras.length > 0 && (PALAVRAS_DE_RUA.has(palavras[0]) || LIGACOES.has(palavras[0]))) palavras.shift();
  const termo = palavras.join(' ');
  return termo.length >= MINIMO_DO_TERMO ? termo : '';
}

/**
 * Quais das caixas candidatas o complemento cita (por nome, como palavra inteira). Ignora `exceto` (a caixa em
 * que o pacote já está: citar a própria caixa não é dúvida). Complemento comum ("Casa 2", "Loja ABC") não cita ninguém.
 */
export function caixasCitadas(
  complemento: string,
  candidatas: { id: string; termos: string[] }[],
  exceto: string,
): string[] {
  const texto = ` ${chaveTexto(complemento)} `;
  if (texto.trim() === '') return [];
  return candidatas.filter((c) => c.id !== exceto && c.termos.some((t) => texto.includes(` ${t} `))).map((c) => c.id);
}

export interface PistasDoEndereco {
  /** Caixa do trecho marcado pelo número da casa. */
  numero: string | null;
  /** Caixas onde esta rua existe (mais de uma = nome repetido). */
  rua: readonly string[];
  /** Resposta do Hugo para esta rua com este CEP. */
  cepRespondido: string | null;
  /** Caixas das OUTRAS ruas que têm este CEP. */
  donasDoCep: readonly string[];
  /** Caixas citadas no complemento. */
  citadas: readonly string[];
  /** "Rua C": o nome sozinho não prova o lugar. */
  deLetra: boolean;
}
export type DecisaoDoEndereco =
  | { caixaId: string; origem: 'numero' | 'rua' | 'cep' }
  | { pergunta: 'complemento' | 'lugares' | 'cep'; candidatas: string[] }
  | null;

const unicas = (l: readonly string[]) => [...new Set(l)];

/** O filtro do endereço: número da casa → rua → CEP → pergunta. null = ninguém sabe nada deste endereço. */
export function decidirPeloEndereco(p: PistasDoEndereco): DecisaoDoEndereco {
  const conferir = (caixaId: string, origem: 'numero' | 'rua' | 'cep'): DecisaoDoEndereco => {
    const outras = p.citadas.filter((c) => c !== caixaId);
    return outras.length > 0 ? { pergunta: 'complemento', candidatas: unicas([caixaId, ...outras]) } : { caixaId, origem };
  };
  if (p.numero) return conferir(p.numero, 'numero');
  if (p.cepRespondido) return conferir(p.cepRespondido, 'cep');
  if (p.rua.length > 1) {
    const citadas = p.rua.filter((c) => p.citadas.includes(c));
    if (citadas.length === 1) return { caixaId: citadas[0], origem: 'rua' };
    const peloCep = p.rua.filter((c) => p.donasDoCep.includes(c));
    return peloCep.length === 1 ? conferir(peloCep[0], 'cep') : { pergunta: 'lugares', candidatas: unicas(p.rua) };
  }
  if (p.rua.length === 1) {
    const [dona] = p.rua;
    const discorda = p.deLetra && p.donasDoCep.length > 0 && !p.donasDoCep.includes(dona) && !p.citadas.includes(dona);
    return discorda ? { pergunta: 'cep', candidatas: unicas([dona, ...p.donasDoCep]) } : conferir(dona, 'rua');
  }
  return p.donasDoCep.length === 1 ? conferir(p.donasDoCep[0], 'cep') : null;
}

/** Decide a caixa com a precedência acima (função pura; quem chama fornece as memórias). */
export function decidirCaixa(entrada: {
  manual: string | null;
  pessoa: string | null;
  rua: string | null;
  existe: (id: string) => boolean;
}): { caixaId: string; origem: OrigemCaixa } | null {
  if (entrada.manual && entrada.existe(entrada.manual)) return { caixaId: entrada.manual, origem: 'manual' };
  if (entrada.pessoa && entrada.existe(entrada.pessoa)) return { caixaId: entrada.pessoa, origem: 'pessoa' };
  if (entrada.rua && entrada.existe(entrada.rua)) return { caixaId: entrada.rua, origem: 'rua' };
  return null;
}
