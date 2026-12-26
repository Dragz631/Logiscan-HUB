/**
 * MAPA DO CAJU — contas de geometria e de nome de rua, sem tela e sem banco. Coordenadas em metros.
 * O desenho das ruas vem de `src/web/mapa/caju.json` (OpenStreetMap); o que o Hugo desenha, batiza e marca vem do HUB.
 */
import { idLogradouro, partesDoLogradouro } from './destino/logradouro';

export type Ponto = readonly [number, number];
export interface LinhaDoMapa { id: string; nome: string | null; pontos: Ponto[] }
/** Uma rua inteira: os pedaços do mapa com o mesmo nome e perto um do outro. */
export interface RuaDoMapa { id: string; nome: string; linhas: Ponto[][]; metros: number; /** Existe outra rua com este nome longe daqui. */ repetida: boolean }

/** O que o Hugo pôs por cima do mapa. */
export interface DesenhoDoMapa {
  areas: Record<string, Ponto[]>;
  /** Nome dado a uma via que o mapa tem sem nome. */
  nomes: Record<string, string>;
  /** Rua que o mapa não tem. */
  desenhadas: { id: string; nome: string; pontos: Ponto[] }[];
  /** Só estas casas da rua são da região (a rua atravessa mais de uma). */
  trechos: Trecho[];
  /** Casas que o Hugo marcou: difícil de achar, ou onde já disseram que não receberam. */
  casas: CasaMarcada[];
  /** Rua de mesmo nome que existe TAMBÉM nesta caixa (Rua C da Manilha e Rua C do SEAC). Quem separa é o CEP. */
  lugares: Lugar[];
  /** O que o Hugo já respondeu: nesta rua, com este CEP, é esta caixa. */
  ceps: CepDaRua[];
}
export interface Lugar { id: string; ruaChave: string; ruaNome: string; regiaoId: string }
export interface CepDaRua { ruaChave: string; ruaNome: string; cep: string; regiaoId: string }
export interface CasaMarcada { id: string; ruaNome: string; numero: string; tipo: 'dificil' | 'reclamou'; nota: string; ponto: Ponto }
export interface Trecho { id: string; ruaChave: string; ruaNome: string; regiaoId: string; de: number; ate: number }
export const DESENHO_VAZIO: DesenhoDoMapa = { areas: {}, nomes: {}, desenhadas: [], trechos: [], casas: [], lugares: [], ceps: [] };

/** "Rua A", "Rua C": o nome não diz o lugar, porque existe em vários. */
export const ruaDeLetra = (nome: string) => { const n = partesDoLogradouro(idLogradouro(nome)).nucleo; return n.length > 0 && n.length <= 2; };

export const distancia = (a: Ponto, b: Ponto) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const comprimento = (l: readonly Ponto[]) => l.slice(1).reduce((s, p, i) => s + distancia(l[i], p), 0);

export function dentroDaArea([x, y]: Ponto, area: readonly Ponto[]): boolean {
  let dentro = false;
  for (let i = 0, j = area.length - 1; i < area.length; j = i++) {
    const [xi, yi] = area[i];
    const [xj, yj] = area[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) dentro = !dentro;
  }
  return dentro;
}

/** Quanto da rua (0 a 1) está dentro da área, andando por ela de 3 em 3 metros. */
export function parteDentro(linhas: readonly (readonly Ponto[])[], area: readonly Ponto[]): number {
  let total = 0;
  let dentro = 0;
  for (const l of linhas) {
    for (let i = 1; i < l.length; i++) {
      const n = Math.max(1, Math.round(distancia(l[i - 1], l[i]) / 3));
      const passo = distancia(l[i - 1], l[i]) / n;
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n;
        total += passo;
        if (dentroDaArea([l[i - 1][0] + (l[i][0] - l[i - 1][0]) * t, l[i - 1][1] + (l[i][1] - l[i - 1][1]) * t], area)) dentro += passo;
      }
    }
  }
  return total === 0 ? 0 : dentro / total;
}

/** Pedaços com o mesmo nome a menos disto são a mesma rua; mais longe, é outra rua com nome igual ("Rua A" existe em dois lugares). */
const PERTO_M = 70;

export function juntarRuas(linhas: readonly LinhaDoMapa[]): RuaDoMapa[] {
  const porNome = new Map<string, LinhaDoMapa[]>();
  for (const l of linhas) if (l.nome) porNome.set(idLogradouro(l.nome), [...(porNome.get(idLogradouro(l.nome)) ?? []), l]);
  const ruas: RuaDoMapa[] = [];
  for (const grupo of porNome.values()) {
    const montes: LinhaDoMapa[][] = [];
    for (const l of grupo) {
      const perto = montes.filter((m) => m.some((o) => o.pontos.some((a) => l.pontos.some((b) => distancia(a, b) < PERTO_M))));
      for (const m of perto) montes.splice(montes.indexOf(m), 1);
      montes.push([...perto.flat(), l]);
    }
    for (const m of montes) {
      ruas.push({ id: m[0].id, nome: m[0].nome!, linhas: m.map((x) => x.pontos), metros: Math.round(m.reduce((s, x) => s + comprimento(x.pontos), 0)), repetida: montes.length > 1 });
    }
  }
  return ruas;
}

/** As duas pontas da rua: os extremos mais longe um do outro. */
export function pontas(r: Pick<RuaDoMapa, 'linhas'>): [Ponto, Ponto] {
  const ext = r.linhas.flatMap((l) => [l[0], l[l.length - 1]]);
  let melhor: [Ponto, Ponto] = [ext[0], ext[ext.length - 1]];
  for (const a of ext) for (const b of ext) if (distancia(a, b) > distancia(...melhor)) melhor = [a, b];
  return melhor;
}

function ateALinha(p: Ponto, a: Ponto, b: Ponto): number {
  const c = distancia(a, b) ** 2;
  const t = c === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / c));
  return distancia(p, [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
}

/** Rua mais perto de um ponto (para dizer "começa na Carlos Seidl"). */
export function ruaPerto(p: Ponto, ruas: readonly RuaDoMapa[], menos: string, ate = 35): RuaDoMapa | null {
  let melhor: RuaDoMapa | null = null;
  let d = ate;
  for (const r of ruas) {
    if (r.id === menos) continue;
    for (const l of r.linhas) for (let i = 1; i < l.length; i++) {
      const x = ateALinha(p, l[i - 1], l[i]);
      if (x < d) [d, melhor] = [x, r];
    }
  }
  return melhor;
}

const LIGACOES = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
const miolo = (nome: string) => partesDoLogradouro(idLogradouro(nome)).nucleo.split(' ').filter((t) => !LIGACOES.has(t)).join(' ');

/**
 * Nome do mapa → nome que os pacotes usam. "Avenida Leão XIII" = "Rua Leão XIII", "Rua Canal" = "Rua do Canal": o mapa e a
 * J&T discordam do tipo. Só vale quando existe UM conhecido com aquele miolo, e nunca para nome curto ("Rua A" × "Travessa A").
 */
export function nomeNosPacotes(noMapa: string, conhecidos: readonly string[]): string | null {
  const id = idLogradouro(noMapa);
  const igual = conhecidos.find((c) => idLogradouro(c) === id);
  if (igual) return igual;
  const m = miolo(noMapa);
  if (m.length < 5) return null;
  const parecidos = conhecidos.filter((c) => miolo(c) === m);
  return new Set(parecidos.map(idLogradouro)).size === 1 ? parecidos[0] : null;
}

/** "57", "57 A", "nº 57", "57 fundos" → 57; "S/N", "00" → null. */
export function numeroDaCasa(numero: string): number | null {
  const n = Number(/\d+/.exec(numero)?.[0] ?? 0);
  return n > 0 ? n : null;
}

/** Caixa do trecho onde a casa está (o trecho menor manda, se houver dois). */
export function trechoDaCasa(trechos: readonly Trecho[], ruaChave: string, numero: string): Trecho | null {
  const n = numeroDaCasa(numero);
  if (n === null) return null;
  return trechos.filter((t) => t.ruaChave === ruaChave && n >= t.de && n <= t.ate).sort((a, b) => a.ate - a.de - (b.ate - b.de))[0] ?? null;
}
