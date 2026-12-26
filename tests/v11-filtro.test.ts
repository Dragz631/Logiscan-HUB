/** V1.1 — FILTRO DO ENDEREÇO: pessoa → casa → rua → CEP → pergunta. Rua de mesmo nome em lugares diferentes é separada pelo CEP. */
import { describe, expect, it } from 'vitest';
import { guardarArea, lerDesenho, responderCep, tirarLugar, visaoDoMapa } from '../src/application/mapa';
import { confirmarImportacao, prepararImportacao } from '../src/application/importacao';
import { listarUnidades } from '../src/application/orquestracao';
import type { Contexto } from '../src/application/portas';
import { criarRegiao, definirRegiao, resolvedorDeCaixa } from '../src/application/regioes';
import { classificarPacote, visaoTriagem } from '../src/application/triagem';
import { type PistasDoEndereco, decidirPeloEndereco } from '../src/domain/caixas';
import { ruaDeLetra } from '../src/domain/mapa';
import { contextoDeTeste, documento, pacote } from './ajuda';

const MANILHA = '20931013';
const SEAC = '20931999';
let lote = 0;
let card = 0;
function chega(ctx: Contexto, codigo: string, rua: string, numero: string, cep: string, extra: { nome?: string; complemento?: string } = {}) {
  const doc = documento([pacote({ tracking_code: codigo, recipient_name: extra.nome ?? `Pessoa ${codigo}`, street: rua, number: numero, complement: extra.complemento ?? '', cep }, card++)], { generated_at: `f${++lote}` });
  const r = prepararImportacao(ctx, { arquivo: `f-${lote}.json`, conteudo: doc });
  if (!r.ok) throw new Error('import');
  confirmarImportacao(ctx, r.loteId, 'Hugo');
}
function cenario() {
  const ctx = contextoDeTeste();
  const [manilha, chatuba, clemente] = ['Manilha', 'Associação da Chatuba', 'Associação da Clemente'].map((n) => criarRegiao(ctx, n, 'Hugo'));
  guardarArea(ctx, { regiaoId: manilha.id, pontos: null, ruas: [{ nome: 'Rua C' }, { nome: 'Rua D' }], ator: 'Hugo' });
  const onde = (codigo: string) => {
    const c = resolvedorDeCaixa(ctx)(ctx.armazem.pacotes.porChave('jtexpress', codigo)!);
    return `${c.caixa?.nome ?? '-'}/${c.origem ?? '-'}`;
  };
  return { ctx, manilha, chatuba, clemente, onde };
}

describe('decidirPeloEndereco (puro)', () => {
  const nada: PistasDoEndereco = { numero: null, rua: [], cepRespondido: null, donasDoCep: [], citadas: [], deLetra: false };
  it.each([
    ['casa marcada vence a rua', { numero: 'clemente', rua: ['seidl'] }, { caixaId: 'clemente', origem: 'numero' }],
    ['uma rua só', { rua: ['a'] }, { caixaId: 'a', origem: 'rua' }],
    ['duas ruas iguais, CEP decide', { rua: ['a', 'b'], donasDoCep: ['b'] }, { caixaId: 'b', origem: 'cep' }],
    ['duas ruas iguais, complemento diz o lugar', { rua: ['a', 'b'], citadas: ['a'] }, { caixaId: 'a', origem: 'rua' }],
    ['duas ruas iguais, nada decide', { rua: ['a', 'b'] }, { pergunta: 'lugares', candidatas: ['a', 'b'] }],
    ['resposta do Hugo vale mais que a rua', { rua: ['a', 'b'], cepRespondido: 'b' }, { caixaId: 'b', origem: 'cep' }],
    ['rua de letra com CEP de outra caixa', { rua: ['a'], deLetra: true, donasDoCep: ['b'] }, { pergunta: 'cep', candidatas: ['a', 'b'] }],
    ['rua com nome próprio não discute com CEP', { rua: ['a'], donasDoCep: ['b'] }, { caixaId: 'a', origem: 'rua' }],
    ['rua desconhecida, CEP de uma caixa só', { donasDoCep: ['b'] }, { caixaId: 'b', origem: 'cep' }],
    ['rua desconhecida, CEP de duas caixas', { donasDoCep: ['a', 'b'] }, null],
    ['complemento cita outra', { rua: ['a'], citadas: ['b'] }, { pergunta: 'complemento', candidatas: ['a', 'b'] }],
    ['ninguém sabe', {}, null],
  ] as [string, Partial<PistasDoEndereco>, unknown][])('%s', (_n, p, r) => expect(decidirPeloEndereco({ ...nada, ...p })).toEqual(r));
  it('sabe o que é rua de letra', () => {
    expect(['Rua A', 'RUA C', 'R. 5', 'Rua do Canal', 'Rua XV de Novembro'].map(ruaDeLetra)).toEqual([true, true, true, false, false]);
  });
});

describe('a mesma rua em dois lugares', () => {
  it('desenhar a segunda área não briga: fica nas duas, pergunta uma vez por CEP e aprende', () => {
    const { ctx, manilha, chatuba, onde } = cenario();
    chega(ctx, 'M1', 'Rua C', '2', MANILHA);
    expect(onde('M1')).toBe('Manilha/rua');
    expect(guardarArea(ctx, { regiaoId: chatuba.id, pontos: null, ruas: [{ nome: 'Rua C' }], ator: 'Hugo' })).toEqual({ ensinadas: 0, trechos: 0, repetidas: 1, conflitos: [] });
    chega(ctx, 'S1', 'Rua C', '10', SEAC);
    chega(ctx, 'S2', 'RUA C', '12', '20931-999');
    const v = visaoTriagem(ctx);
    expect(v.perguntasDeCep.map((q) => [q.ruaNome, q.cep, q.pacotes.length, q.opcoes.map((o) => o.nome)])).toEqual([
      ['Rua C', SEAC, 2, ['Manilha', 'Associação da Chatuba']],
      ['Rua C', MANILHA, 1, ['Manilha', 'Associação da Chatuba']],
    ]);
    expect([v.nasCaixas, v.aguardandoRevisao]).toEqual([0, 3]);
    responderCep(ctx, { rua: 'Rua C', cep: MANILHA, regiaoId: manilha.id, ator: 'Hugo' });
    responderCep(ctx, { rua: 'Rua C', cep: SEAC, regiaoId: chatuba.id, ator: 'Hugo' });
    chega(ctx, 'M2', 'Rua C', '30', MANILHA);
    chega(ctx, 'S3', 'Rua C', '30', SEAC);
    expect(['M1', 'M2', 'S1', 'S2', 'S3'].map(onde)).toEqual(['Manilha/cep', 'Manilha/cep', 'Associação da Chatuba/cep', 'Associação da Chatuba/cep', 'Associação da Chatuba/cep']);
    expect(visaoTriagem(ctx)).toMatchObject({ perguntasDeCep: [], peloCep: [], aguardandoRevisao: 0 });
    expect(listarUnidades(ctx).map((u) => [u.nome, u.total]).sort()).toEqual([['Associação da Chatuba', 3], ['Manilha', 2]]);
    const rua = visaoDoMapa(ctx).ruas.find((r) => r.nome === 'Rua C')!;
    expect(rua.porCaixa).toEqual({ [manilha.id]: 2, [chatuba.id]: 3 });
    expect(rua.casasPorCaixa[chatuba.id]).toEqual(['10', '12', '30']);
    tirarLugar(ctx, lerDesenho(ctx).lugares[0].id, 'Hugo');
    expect(onde('S1')).toBe('Manilha/rua');
  });
  it('sem CEP, a resposta vale pela pessoa', () => {
    const { ctx, chatuba, onde } = cenario();
    guardarArea(ctx, { regiaoId: chatuba.id, pontos: null, ruas: [{ nome: 'Rua C' }], ator: 'Hugo' });
    chega(ctx, 'X1', 'Rua C', '4', '', { nome: 'Dona Lia' });
    expect(visaoTriagem(ctx).perguntas).toHaveLength(1);
    classificarPacote(ctx, { pacoteId: ctx.armazem.pacotes.porChave('jtexpress', 'X1')!.id, caixaId: chatuba.id, ator: 'Hugo' });
    chega(ctx, 'X2', 'Rua C', '4', '', { nome: 'Dona Lia' });
    expect(onde('X2')).toBe('Associação da Chatuba/pessoa');
  });
  it('rua com nome próprio em outra caixa continua sendo conflito', () => {
    const { ctx, manilha, chatuba } = cenario();
    definirRegiao(ctx, { rua: 'Rua Leão XIII', regiaoId: manilha.id, ator: 'Hugo' });
    expect(guardarArea(ctx, { regiaoId: chatuba.id, pontos: null, ruas: [{ nome: 'Rua Leão XIII' }], ator: 'Hugo' }).conflitos).toHaveLength(1);
    expect(guardarArea(ctx, { regiaoId: chatuba.id, pontos: null, ruas: [{ nome: 'Rua Leão XIII', tambem: true }], ator: 'Hugo' }).repetidas).toBe(1);
    guardarArea(ctx, { regiaoId: chatuba.id, pontos: null, ruas: [{ nome: 'Rua Leão XIII', trocar: true }], ator: 'Hugo' });
    expect(lerDesenho(ctx).lugares).toEqual([]);
  });
});

describe('CEP e número', () => {
  it('Rua C com CEP de outra caixa pergunta; 813 na Seidl vai para a Clemente', () => {
    const { ctx, clemente, manilha, onde } = cenario();
    const seidl = criarRegiao(ctx, 'Rua Carlos Seidl', 'Hugo');
    definirRegiao(ctx, { rua: 'Rua Carlos Seidl', regiaoId: seidl.id, ator: 'Hugo' });
    guardarArea(ctx, { regiaoId: clemente.id, pontos: null, ruas: [{ nome: 'Rua Carlos Seidl', de: 813, ate: 813 }], ator: 'Hugo' });
    chega(ctx, 'C1', 'Rua Carlos Seidl', '813', '20931002', { complemento: 'Bloco B' });
    chega(ctx, 'C2', 'Rua Carlos Seidl', '100', '20931002');
    chega(ctx, 'C3', 'Rua D', '6', '20931002');
    chega(ctx, 'C4', 'Rua D', '6', '20931002', { complemento: 'manilha' });
    expect(['C1', 'C2', 'C3', 'C4'].map(onde)).toEqual(['Associação da Clemente/numero', 'Rua Carlos Seidl/rua', '-/pergunta', 'Manilha/rua']);
    expect(visaoTriagem(ctx).perguntasDeCep[0].motivo).toBe('cep');
    responderCep(ctx, { rua: 'Rua D', cep: '20931002', regiaoId: manilha.id, ator: 'Hugo' });
    expect(onde('C3')).toBe('Manilha/cep');
    expect(lerDesenho(ctx).lugares).toEqual([]);
  });
  it('rua desconhecida entra pelo CEP, aparece para conferir, e confirmar ensina a rua', () => {
    const { ctx, manilha, onde } = cenario();
    chega(ctx, 'D1', 'Rua D', '2', '20931014');
    chega(ctx, 'N1', 'Beco Novo', '2', '20931014');
    chega(ctx, 'N2', 'Beco Perdido', '2', '20000000');
    expect([onde('N1'), onde('N2')]).toEqual(['Manilha/cep', '-/-']);
    expect(visaoTriagem(ctx).peloCep.map((x) => [x.ruaNome, x.caixa.nome])).toEqual([['Beco Novo', 'Manilha']]);
    responderCep(ctx, { rua: 'Beco Novo', cep: '20931014', regiaoId: manilha.id, ator: 'Hugo' });
    expect(visaoTriagem(ctx).peloCep).toEqual([]);
    chega(ctx, 'N3', 'Beco Novo', '9', '');
    expect(onde('N3')).toBe('Manilha/rua');
  });
  it('CEP de duas caixas não decide: vira dica', () => {
    const { ctx, chatuba, onde } = cenario();
    definirRegiao(ctx, { rua: 'Rua Longa', regiaoId: chatuba.id, ator: 'Hugo' });
    chega(ctx, 'A1', 'Rua D', '1', '20931014');
    chega(ctx, 'A2', 'Rua Longa', '1', '20931014');
    chega(ctx, 'A3', 'Beco Novo', '1', '20931014');
    expect(onde('A3')).toBe('-/-');
    expect(visaoTriagem(ctx).semCaixa[0].sugestoes.map((s) => s.nome).sort()).toEqual(['Associação da Chatuba', 'Manilha']);
  });
});
