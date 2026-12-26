/** V1.0 — MAPA: área ensina ruas, pacote novo cai na caixa sozinho; rua dividida por número; PIN novo. */
import { describe, expect, it } from 'vitest';
import { criarConta, aprovarConta, definirPrimeiroPin, entrar, garantirMaster, novoPin } from '../src/application/contas';
import { batizarVia, desenharRua, guardarArea, lerDesenho, marcarCasa, tirarTrecho, visaoDoMapa } from '../src/application/mapa';
import { criarRegiao, definirRegiao, resolvedorDeCaixa } from '../src/application/regioes';
import { type Ponto, juntarRuas, nomeNosPacotes, parteDentro, pontas, trechoDaCasa } from '../src/domain/mapa';
import type { Pacote } from '../src/domain/pacote';
import { contextoDeTeste } from './ajuda';

const quadrado: Ponto[] = [[0, 0], [100, 0], [100, 100], [0, 100]];
const pacote = (rua: string, numero: string) => ({ id: `${rua}${numero}`, versao: 1, estado: 'NAO_ATRIBUIDO', dados: { destinatario: 'Teste', rua, numero, complemento: '', bairro: 'Caju', cep: '' } }) as unknown as Pacote;

describe('geometria e nomes', () => {
  it('mede quanto da rua está dentro', () => {
    expect(parteDentro([[[10, 10], [90, 10]]], quadrado)).toBe(1);
    expect(parteDentro([[[50, 50], [150, 50]]], quadrado)).toBeCloseTo(0.5, 1);
    expect(parteDentro([[[200, 0], [300, 0]]], quadrado)).toBe(0);
  });
  it('junta pedaços da mesma rua e separa rua de nome igual em outro lugar', () => {
    const r = juntarRuas([
      { id: '1', nome: 'Rua A', pontos: [[0, 0], [50, 0]] },
      { id: '2', nome: 'Rua A', pontos: [[50, 0], [90, 0]] },
      { id: '3', nome: 'Rua A', pontos: [[900, 0], [950, 0]] },
      { id: '4', nome: null, pontos: [[0, 0], [1, 1]] },
    ]);
    expect(r.map((x) => [x.metros, x.repetida])).toEqual([[90, true], [50, true]]);
    expect(pontas(r[0]).map((p) => p[0]).sort((a, b) => a - b)).toEqual([0, 90]);
  });
  it('liga o nome do mapa ao dos pacotes sem confundir ruas de letra', () => {
    const c = ['Rua Leão XIII', 'Rua do Canal', 'Rua A', 'Rua Praia do Caju'];
    expect(nomeNosPacotes('Avenida Leão XIII', c)).toBe('Rua Leão XIII');
    expect(nomeNosPacotes('Rua Canal', c)).toBe('Rua do Canal');
    expect(nomeNosPacotes('Praia do Caju', c)).toBe('Rua Praia do Caju');
    expect(nomeNosPacotes('Travessa A', c)).toBeNull();
  });
  it('o trecho menor manda; casa sem número não cai em trecho', () => {
    const t = [{ id: 'g', ruaChave: 'x', ruaNome: 'X', regiaoId: 'g', de: 1, ate: 500 }, { id: 'p', ruaChave: 'x', ruaNome: 'X', regiaoId: 'p', de: 10, ate: 20 }];
    expect(trechoDaCasa(t, 'x', '15 A')?.id).toBe('p');
    expect(trechoDaCasa(t, 'x', '30')?.id).toBe('g');
    expect(trechoDaCasa(t, 'x', 'S/N')).toBeNull();
  });
});

describe('área da caixa', () => {
  it('ensina as ruas, respeita a de outra caixa e troca só quando mandam', () => {
    const ctx = contextoDeTeste();
    const a = criarRegiao(ctx, 'Quinta', 'Hugo');
    const b = criarRegiao(ctx, 'Seidl', 'Hugo');
    definirRegiao(ctx, { rua: 'Rua Carlos Seidl', regiaoId: b.id, ator: 'Hugo' });
    const r = guardarArea(ctx, { regiaoId: a.id, pontos: quadrado, ruas: [{ nome: 'Travessa José Pinheiro' }, { nome: 'Rua Carlos Seidl' }], ator: 'Hugo' });
    expect(r).toEqual({ ensinadas: 1, trechos: 0, repetidas: 0, conflitos: [{ rua: 'Rua Carlos Seidl', caixa: 'Seidl' }] });
    expect(resolvedorDeCaixa(ctx)(pacote('TRAVESSA JOSE PINHEIRO', '4')).caixa?.nome).toBe('Quinta');
    expect(resolvedorDeCaixa(ctx)(pacote('Rua Carlos Seidl', '4')).caixa?.nome).toBe('Seidl');
    guardarArea(ctx, { regiaoId: a.id, pontos: null, ruas: [{ nome: 'Rua Carlos Seidl', trocar: true }], ator: 'Hugo' });
    expect(resolvedorDeCaixa(ctx)(pacote('Rua Carlos Seidl', '4')).caixa?.nome).toBe('Quinta');
    expect(lerDesenho(ctx).areas[a.id]).toHaveLength(4);
    guardarArea(ctx, { regiaoId: a.id, pontos: [], ruas: [], ator: 'Hugo' });
    expect(lerDesenho(ctx).areas[a.id]).toBeUndefined();
    expect(resolvedorDeCaixa(ctx)(pacote('Travessa José Pinheiro', '4')).caixa?.nome).toBe('Quinta');
  });
  it('rua dividida: o número da casa decide, e volta ao normal ao tirar', () => {
    const ctx = contextoDeTeste();
    const a = criarRegiao(ctx, 'Chatuba', 'Hugo');
    const b = criarRegiao(ctx, 'Seidl', 'Hugo');
    definirRegiao(ctx, { rua: 'Rua Carlos Seidl', regiaoId: b.id, ator: 'Hugo' });
    guardarArea(ctx, { regiaoId: a.id, pontos: null, ruas: [{ nome: 'Rua Carlos Seidl', de: 900, ate: 1000 }], ator: 'Hugo' });
    const onde = (n: string) => resolvedorDeCaixa(ctx)(pacote('Rua Carlos Seidl', n)).caixa?.nome;
    expect([onde('950'), onde('100'), onde('S/N')]).toEqual(['Chatuba', 'Seidl', 'Seidl']);
    tirarTrecho(ctx, lerDesenho(ctx).trechos[0].id, 'Hugo');
    expect(onde('950')).toBe('Seidl');
    expect(() => guardarArea(ctx, { regiaoId: a.id, pontos: null, ruas: [{ nome: 'Rua X', de: 9, ate: 3 }], ator: 'Hugo' })).toThrow(/maior/);
  });
  it('guarda nome dado, rua desenhada e casa marcada', () => {
    const ctx = contextoDeTeste();
    batizarVia(ctx, '123', 'Beco do Zé', 'Hugo');
    desenharRua(ctx, 'Travessa Nova', [[0, 0], [5, 5]], 'Hugo');
    marcarCasa(ctx, { ruaNome: 'Travessa Nova', numero: '7', tipo: 'dificil', nota: 'portão verde', ponto: [1, 1] }, 'Hugo');
    const d = visaoDoMapa(ctx).desenho;
    expect([d.nomes['123'], d.desenhadas[0].nome, d.casas[0].numero]).toEqual(['Beco do Zé', 'Travessa Nova', '7']);
    expect(() => desenharRua(ctx, ' ', [[0, 0], [5, 5]], 'Hugo')).toThrow();
  });
});

describe('PIN novo', () => {
  it('só a master faz; o antigo para, o novo entra', () => {
    const ctx = contextoDeTeste();
    garantirMaster(ctx, { usuario: 'chefe', ajudanteNome: 'Chefe', codigoDeAtivacao: 'codigo-de-teste-unico' });
    definirPrimeiroPin(ctx, { usuario: 'chefe', codigo: 'codigo-de-teste-unico', pin: '654321' });
    const master = ctx.armazem.contas.porUsuario('chefe')!;
    criarConta(ctx, { nome: 'Maria', usuario: 'maria', pin: '135790' });
    const maria = ctx.armazem.contas.porUsuario('maria')!;
    expect(() => novoPin(ctx, master, maria.id)).toThrow(/aprove/);
    aprovarConta(ctx, master, { contaId: maria.id, como: 'AJUDANTE', criarPerfilNovo: true });
    expect(() => novoPin(ctx, ctx.armazem.contas.porId(maria.id)!, maria.id)).toThrow(/master/);
    expect(() => novoPin(ctx, master, master.id)).toThrow(/master/);
    const { pin } = novoPin(ctx, master, maria.id);
    expect(pin).toMatch(/^\d{6}$/);
    if (pin !== '135790') expect(() => entrar(ctx, { usuario: 'maria', pin: '135790' })).toThrow();
    expect(entrar(ctx, { usuario: 'maria', pin }).perfil.nome).toBe('Maria');
    expect(JSON.stringify(ctx.armazem.contas.historico(maria.id))).not.toContain(pin);
  });
});
