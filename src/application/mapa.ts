/**
 * MAPA — a área de cada caixa e as ruas dentro dela. Marcar a área ENSINA as ruas (a mesma memória rua → caixa da Triagem),
 * então o pacote que chega com aquela rua já cai na caixa sozinho. Rua que já é de outra caixa só muda se a tela mandar.
 */
import { chaveTexto } from '../domain/destino/texto';
import { type CasaMarcada, type DesenhoDoMapa, DESENHO_VAZIO, type Ponto, numeroDaCasa } from '../domain/mapa';
import { chaveRua } from '../domain/ruas';
import { ErroAplicacao } from './erros';
import type { Contexto } from './portas';
import { definirRegiao, resolvedorDeRua } from './regioes';
import { pacotesDaOperacao } from './triagem';

const CHAVE = 'mapa.desenho';

export function lerDesenho(ctx: Contexto): DesenhoDoMapa {
  const t = ctx.armazem.configuracoes.ler(CHAVE);
  return t ? { ...DESENHO_VAZIO, ...(JSON.parse(t) as DesenhoDoMapa) } : DESENHO_VAZIO;
}

function mudar(ctx: Contexto, ator: string, f: (d: DesenhoDoMapa) => DesenhoDoMapa): DesenhoDoMapa {
  return ctx.armazem.transacao(() => {
    const novo = f(lerDesenho(ctx));
    ctx.armazem.configuracoes.gravar(CHAVE, JSON.stringify(novo), ctx.relogio.agora(), ator);
    return novo;
  });
}

export interface RuaVista {
  chave: string;
  nome: string;
  regiaoId: string | null;
  /** Pacotes na operação agora. */
  pacotes: number;
  /** Casas que já receberam pacote, em ordem. */
  casas: string[];
}

export interface VisaoDoMapa { desenho: DesenhoDoMapa; ruas: RuaVista[] }

export function visaoDoMapa(ctx: Contexto): VisaoDoMapa {
  const ruaDe = resolvedorDeRua(ctx);
  const ruas = new Map<string, RuaVista>();
  const casas = new Map<string, Map<string, string>>();
  const pegar = (chave: string, nome: string) => {
    if (!ruas.has(chave)) ruas.set(chave, { chave, nome, regiaoId: null, pacotes: 0, casas: [] });
    return ruas.get(chave)!;
  };
  for (const a of ctx.armazem.regioes.associacoes().values()) pegar(a.ruaChave, a.ruaNome).regiaoId = a.regiaoId;
  const agora = new Set(pacotesDaOperacao(ctx).map((p) => p.id));
  for (const p of ctx.armazem.pacotes.listar()) {
    if (!p.dados.rua.trim()) continue;
    const r = ruaDe(p);
    const v = pegar(r.chave, r.nome);
    if (agora.has(p.id)) v.pacotes++;
    if (numeroDaCasa(p.dados.numero) === null) continue;
    if (!casas.has(r.chave)) casas.set(r.chave, new Map());
    casas.get(r.chave)!.set(chaveTexto(p.dados.numero), p.dados.numero.trim());
  }
  for (const [chave, m] of casas) ruas.get(chave)!.casas = [...m.values()].sort((a, b) => numeroDaCasa(a)! - numeroDaCasa(b)! || a.localeCompare(b, 'pt-BR'));
  return { desenho: lerDesenho(ctx), ruas: [...ruas.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')) };
}

export interface EntradaArea {
  regiaoId: string;
  /** null = não mexe no contorno (só ensina ruas); [] = apaga o contorno, sem desensinar rua nenhuma. */
  pontos: Ponto[] | null;
  /** `de`/`ate` = só essas casas. `trocar` = a pessoa viu que a rua é de outra caixa e confirmou. */
  ruas: { nome: string; de?: number; ate?: number; trocar?: boolean }[];
  ator: string;
}

export interface ResultadoArea { ensinadas: number; trechos: number; conflitos: { rua: string; caixa: string }[] }

export function guardarArea(ctx: Contexto, e: EntradaArea): ResultadoArea {
  const caixa = ctx.armazem.regioes.porId(e.regiaoId);
  if (!caixa) throw new ErroAplicacao('REGIAO_INEXISTENTE', 'região não encontrada', 404);
  if (ctx.armazem.regioes.listar().some((r) => r.paiId === caixa.id)) throw new ErroAplicacao('CAIXA_AGRUPA', `${caixa.nome} só agrupa outras: escolha uma delas`, 409);
  if (e.pontos && e.pontos.length > 0 && e.pontos.length < 3) throw new ErroAplicacao('AREA_INVALIDA', 'a área precisa de pelo menos 3 pontos');
  return ctx.armazem.transacao(() => {
    const r: ResultadoArea = { ensinadas: 0, trechos: 0, conflitos: [] };
    const trechos: DesenhoDoMapa['trechos'] = [];
    for (const rua of e.ruas) {
      const ruaChave = chaveRua(rua.nome);
      if (!ruaChave) continue;
      if (rua.de !== undefined || rua.ate !== undefined) {
        const de = rua.de ?? 1;
        const ate = rua.ate ?? 99_999;
        if (de > ate) throw new ErroAplicacao('TRECHO_INVALIDO', `${rua.nome}: a primeira casa (${de}) é maior que a última (${ate})`);
        trechos.push({ id: ctx.ids.novo(), ruaChave, ruaNome: rua.nome.trim(), regiaoId: caixa.id, de, ate });
        r.trechos++;
        continue;
      }
      const d = definirRegiao(ctx, { rua: rua.nome, regiaoId: caixa.id, ator: e.ator, substituir: !!rua.trocar });
      if (!d.ok) r.conflitos.push({ rua: rua.nome, caixa: d.conflito.atual.nome });
      else if (d.mudou) r.ensinadas++;
    }
    mudar(ctx, e.ator, (m) => {
      const areas = { ...m.areas };
      if (e.pontos?.length) areas[caixa.id] = e.pontos;
      else if (e.pontos) delete areas[caixa.id];
      // Trecho novo da mesma rua na mesma caixa entra no lugar do antigo.
      const ficam = m.trechos.filter((t) => !trechos.some((n) => n.ruaChave === t.ruaChave && n.regiaoId === t.regiaoId));
      return { ...m, areas, trechos: [...ficam, ...trechos] };
    });
    return r;
  });
}

export function tirarTrecho(ctx: Contexto, id: string, ator: string): void {
  mudar(ctx, ator, (m) => ({ ...m, trechos: m.trechos.filter((t) => t.id !== id) }));
}

const nomeDeRua = (nome: string) => {
  const n = nome.replace(/\s+/g, ' ').trim();
  if (!chaveRua(n) || n.length > 120) throw new ErroAplicacao('RUA_VAZIA', 'informe o nome da rua');
  return n;
};

/** Dá nome a uma via que o mapa tem sem nome (vazio tira o nome). */
export function batizarVia(ctx: Contexto, via: string, nome: string, ator: string): void {
  mudar(ctx, ator, (m) => {
    const nomes = { ...m.nomes };
    if (nome.trim()) nomes[via] = nomeDeRua(nome);
    else delete nomes[via];
    return { ...m, nomes };
  });
}

export function desenharRua(ctx: Contexto, nome: string, pontos: Ponto[], ator: string): string {
  if (pontos.length < 2) throw new ErroAplicacao('RUA_SEM_DESENHO', 'a rua precisa de começo e fim');
  const id = `hugo-${ctx.ids.novo()}`;
  const n = nomeDeRua(nome);
  mudar(ctx, ator, (m) => ({ ...m, desenhadas: [...m.desenhadas, { id, nome: n, pontos }] }));
  return id;
}

export function apagarDesenho(ctx: Contexto, id: string, ator: string): void {
  mudar(ctx, ator, (m) => ({ ...m, desenhadas: m.desenhadas.filter((r) => r.id !== id) }));
}

export function marcarCasa(ctx: Contexto, casa: Omit<CasaMarcada, 'id'>, ator: string): string {
  const id = ctx.ids.novo();
  const nova: CasaMarcada = { ...casa, id, ruaNome: nomeDeRua(casa.ruaNome), numero: casa.numero.trim(), nota: casa.nota.trim() };
  mudar(ctx, ator, (m) => ({ ...m, casas: [...m.casas, nova] }));
  return id;
}

export function desmarcarCasa(ctx: Contexto, id: string, ator: string): void {
  mudar(ctx, ator, (m) => ({ ...m, casas: m.casas.filter((c) => c.id !== id) }));
}
