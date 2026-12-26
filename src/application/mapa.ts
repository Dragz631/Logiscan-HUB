/**
 * MAPA — a área de cada caixa e as ruas dentro dela. Marcar a área ENSINA as ruas (a mesma memória rua → caixa da Triagem),
 * então o pacote que chega com aquela rua já cai na caixa sozinho. Rua que já é de outra caixa só muda se a tela mandar.
 */
import { normalizarCep } from '../domain/destino/logradouro';
import { chaveTexto } from '../domain/destino/texto';
import { type CasaMarcada, type DesenhoDoMapa, DESENHO_VAZIO, type Ponto, numeroDaCasa, ruaDeLetra } from '../domain/mapa';
import { chaveRua } from '../domain/ruas';
import { ErroAplicacao } from './erros';
import type { Contexto } from './portas';
import { definirRegiao, resolvedorDeCaixa } from './regioes';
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
  /** Outras caixas que têm uma rua com este mesmo nome. */
  lugares: { id: string; regiaoId: string }[];
  /** De quem são os pacotes de agora: caixa → quantos (o que está mesmo na caixa, já com pessoa, casa e CEP). */
  porCaixa: Record<string, number>;
  /** As casas separadas por caixa: serve para rua de nome repetido. */
  casasPorCaixa: Record<string, string[]>;
}

export interface VisaoDoMapa { desenho: DesenhoDoMapa; ruas: RuaVista[] }

export function visaoDoMapa(ctx: Contexto): VisaoDoMapa {
  const caixaDe = resolvedorDeCaixa(ctx);
  const desenho = lerDesenho(ctx);
  const ruas = new Map<string, RuaVista>();
  const casas = new Map<string, Map<string, { texto: string; caixas: Set<string> }>>();
  const pegar = (chave: string, nome: string) => {
    if (!ruas.has(chave)) ruas.set(chave, { chave, nome, regiaoId: null, pacotes: 0, casas: [], lugares: [], porCaixa: {}, casasPorCaixa: {} });
    return ruas.get(chave)!;
  };
  for (const a of ctx.armazem.regioes.associacoes().values()) pegar(a.ruaChave, a.ruaNome).regiaoId = a.regiaoId;
  for (const l of desenho.lugares) pegar(l.ruaChave, l.ruaNome).lugares.push({ id: l.id, regiaoId: l.regiaoId });
  const agora = new Set(pacotesDaOperacao(ctx).map((p) => p.id));
  for (const p of ctx.armazem.pacotes.listar()) {
    if (!p.dados.rua.trim()) continue;
    const { rua: r, caixa } = caixaDe(p);
    const v = pegar(r.chave, r.nome);
    if (agora.has(p.id)) {
      v.pacotes++;
      if (caixa) v.porCaixa[caixa.id] = (v.porCaixa[caixa.id] ?? 0) + 1;
    }
    if (numeroDaCasa(p.dados.numero) === null) continue;
    if (!casas.has(r.chave)) casas.set(r.chave, new Map());
    const daRua = casas.get(r.chave)!;
    const k = chaveTexto(p.dados.numero);
    if (!daRua.has(k)) daRua.set(k, { texto: p.dados.numero.trim(), caixas: new Set() });
    if (caixa) daRua.get(k)!.caixas.add(caixa.id);
  }
  for (const [chave, m] of casas) {
    const v = ruas.get(chave)!;
    for (const c of [...m.values()].sort((a, b) => numeroDaCasa(a.texto)! - numeroDaCasa(b.texto)! || a.texto.localeCompare(b.texto, 'pt-BR'))) {
      v.casas.push(c.texto);
      for (const id of c.caixas) (v.casasPorCaixa[id] ??= []).push(c.texto);
    }
  }
  return { desenho, ruas: [...ruas.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')) };
}

export interface EntradaArea {
  regiaoId: string;
  /** null = não mexe no contorno (só ensina ruas); [] = apaga o contorno, sem desensinar rua nenhuma. */
  pontos: Ponto[] | null;
  /** `de`/`ate` = só essas casas. `trocar` = a pessoa viu que a rua é de outra caixa e confirmou. */
  ruas: { nome: string; de?: number; ate?: number; trocar?: boolean; /** São duas ruas com o mesmo nome: fica nas duas caixas e o CEP separa. */ tambem?: boolean }[];
  ator: string;
}

export interface ResultadoArea { ensinadas: number; trechos: number; /** Ruas de nome repetido, agora nesta caixa também. */ repetidas: number; conflitos: { rua: string; caixa: string }[] }

export function guardarArea(ctx: Contexto, e: EntradaArea): ResultadoArea {
  const caixa = ctx.armazem.regioes.porId(e.regiaoId);
  if (!caixa) throw new ErroAplicacao('REGIAO_INEXISTENTE', 'região não encontrada', 404);
  if (ctx.armazem.regioes.listar().some((r) => r.paiId === caixa.id)) throw new ErroAplicacao('CAIXA_AGRUPA', `${caixa.nome} só agrupa outras: escolha uma delas`, 409);
  if (e.pontos && e.pontos.length > 0 && e.pontos.length < 3) throw new ErroAplicacao('AREA_INVALIDA', 'a área precisa de pelo menos 3 pontos');
  return ctx.armazem.transacao(() => {
    const r: ResultadoArea = { ensinadas: 0, trechos: 0, repetidas: 0, conflitos: [] };
    const lugares: DesenhoDoMapa['lugares'] = [];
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
      if (!d.ok && d.conflito.atual.id && (rua.tambem || ruaDeLetra(rua.nome))) {
        lugares.push({ id: ctx.ids.novo(), ruaChave, ruaNome: rua.nome.trim(), regiaoId: caixa.id });
        r.repetidas++;
      } else if (!d.ok) r.conflitos.push({ rua: rua.nome, caixa: d.conflito.atual.nome });
      else if (d.mudou) r.ensinadas++;
    }
    mudar(ctx, e.ator, (m) => {
      const areas = { ...m.areas };
      if (e.pontos?.length) areas[caixa.id] = e.pontos;
      else if (e.pontos) delete areas[caixa.id];
      // Trecho novo da mesma rua na mesma caixa entra no lugar do antigo.
      const ficam = m.trechos.filter((t) => !trechos.some((n) => n.ruaChave === t.ruaChave && n.regiaoId === t.regiaoId));
      const jaTem = (l: { ruaChave: string; regiaoId: string }) => m.lugares.some((x) => x.ruaChave === l.ruaChave && x.regiaoId === l.regiaoId);
      // A rua passou de vez para esta caixa: ela não é mais "também aqui".
      const passou = new Set(e.ruas.filter((x) => x.trocar).map((x) => chaveRua(x.nome)));
      return {
        ...m, areas, trechos: [...ficam, ...trechos],
        lugares: [...m.lugares.filter((l) => !(l.regiaoId === caixa.id && passou.has(l.ruaChave))), ...lugares.filter((l) => !jaTem(l))],
      };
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

/** "Não existe outra Rua C nessa caixa": tira o lugar e o que foi respondido por CEP para ele. */
export function tirarLugar(ctx: Contexto, id: string, ator: string): void {
  mudar(ctx, ator, (m) => {
    const l = m.lugares.find((x) => x.id === id);
    return l ? { ...m, lugares: m.lugares.filter((x) => x.id !== id), ceps: m.ceps.filter((c) => !(c.ruaChave === l.ruaChave && c.regiaoId === l.regiaoId)) } : m;
  });
}

/**
 * "Rua C com o CEP 20931013 é na Manilha": vale para todos os pacotes assim, hoje e amanhã. Rua que ninguém conhecia é
 * ensinada; rua que já era de outra caixa passa a existir nas duas.
 */
export function responderCep(ctx: Contexto, e: { rua: string; cep: string; regiaoId: string; ator: string }): void {
  const ruaChave = chaveRua(e.rua);
  const cep = normalizarCep(e.cep);
  if (!ruaChave || !cep) throw new ErroAplicacao('CEP_INVALIDO', 'este pacote não tem rua e CEP: responda pela pessoa');
  const caixa = ctx.armazem.regioes.porId(e.regiaoId);
  if (!caixa) throw new ErroAplicacao('REGIAO_INEXISTENTE', 'caixa não encontrada', 404);
  if (ctx.armazem.regioes.listar().some((r) => r.paiId === caixa.id)) throw new ErroAplicacao('CAIXA_QUE_AGRUPA', `${caixa.nome} agrupa outras caixas: escolha uma delas`, 409);
  ctx.armazem.transacao(() => {
    const d = definirRegiao(ctx, { rua: e.rua, regiaoId: caixa.id, ator: e.ator });
    mudar(ctx, e.ator, (m) => ({
      ...m,
      lugares: d.ok || m.lugares.some((l) => l.ruaChave === ruaChave && l.regiaoId === caixa.id)
        ? m.lugares : [...m.lugares, { id: ctx.ids.novo(), ruaChave, ruaNome: e.rua.trim(), regiaoId: caixa.id }],
      ceps: [...m.ceps.filter((c) => !(c.ruaChave === ruaChave && c.cep === cep)), { ruaChave, ruaNome: e.rua.trim(), cep, regiaoId: caixa.id }],
    }));
  });
}
