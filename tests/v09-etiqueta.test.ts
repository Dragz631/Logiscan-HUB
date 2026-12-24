/** V0.9 — foto da etiqueta vira pacote na rota de quem fotografou, de qualquer transportadora. */
import type { AddressInfo } from 'node:net';
import express from 'express';
import { describe, expect, it } from 'vitest';
import { type EtiquetaLida, consultarEtiqueta, registrarEtiqueta } from '../src/application/etiqueta';
import { detalharPacote } from '../src/application/consultas';
import { confirmarImportacao, prepararImportacao } from '../src/application/importacao';
import { esteira } from '../src/application/esteira';
import { criarPerfil, detalharPerfil, listarPerfis } from '../src/application/orquestracao';
import { cargasDoPerfil, receberEventosStreet } from '../src/application/transporteStreet';
import type { Contexto } from '../src/application/portas';
import { reprojetarPacotes } from '../src/application/registrarEvento';
import { criarApi } from '../src/server/app';
import { contextoDeTeste, documento, pacote } from './ajuda';

const cenario = () => {
  const ctx = contextoDeTeste();
  return { ctx, bia: criarPerfil(ctx, { nome: 'Bia' }), leo: criarPerfil(ctx, { nome: 'Leo' }) };
};
const lida = (ajudanteId: string, codigo = 'AJ000000000000001', dados: EtiquetaLida['dados'] = {}): EtiquetaLida => ({
  ajudanteId, codigo, transportadora: 'anjun', dados: { destinatario: 'Dona Rita', rua: 'Rua Carlos Seidl', numero: '873', ...dados },
});
const entregar = (ctx: Contexto, a: { id: string; nome: string }, r: { pacote_id: string; carga_id: string; codigo: string }) =>
  receberEventosStreet(ctx, {
    schema: 'logiscan.street-eventos/v0', gerado_em: ctx.relogio.agora(), ajudante: a,
    eventos: [{ id_evento: `e-${r.pacote_id}`, tipo: 'ENTREGA_REGISTRADA', carga_id: r.carga_id, hub_pacote_id: r.pacote_id, codigo: r.codigo, ocorrido_em: ctx.relogio.agora(), recebedor: { tipo: 'proprio_morador', detalhes: 'Rita' } }],
  });

describe('etiqueta fotografada no Street', () => {
  it('sem carga: cria o pacote, a carga e já sai para a rota; a entrega vale no HUB', () => {
    const { ctx, bia } = cenario();
    const r = registrarEtiqueta(ctx, lida(bia.id));
    expect(r.ja_estava).toBe(false);
    const [doc] = cargasDoPerfil(ctx, bia.id);
    expect(doc.pacotes).toHaveLength(1);
    expect(doc.pacotes[0]).toMatchObject({ hub_pacote_id: r.pacote_id, transportadora: 'anjun', codigo: 'AJ000000000000001', numero: '873', destinatario: 'Dona Rita' });
    expect(ctx.armazem.pacotes.porId(r.pacote_id)?.estado).toBe('EM_ROTA');
    expect(entregar(ctx, bia, r)).toMatchObject({ ok: true, aceitos: 1 });
    expect(detalharPacote(ctx, r.pacote_id)).toBeTruthy();
    expect(esteira(ctx).itens).toMatchObject([{ codigo: 'AJ000000000000001', transportadora: 'anjun', situacao: 'SEM_FOTO' }]);
    expect(listarPerfis(ctx)).toHaveLength(2);
    expect(detalharPerfil(ctx, bia.id)).toBeTruthy();
  });
  it('a segunda entra na mesma carga; repetir a foto não duplica; a história refeita dá o mesmo resultado', () => {
    const { ctx, bia } = cenario();
    const a = registrarEtiqueta(ctx, lida(bia.id));
    const b = registrarEtiqueta(ctx, lida(bia.id, 'AJ000000000000002', { numero: '398' }));
    expect(b.carga_id).toBe(a.carga_id);
    expect(registrarEtiqueta(ctx, lida(bia.id, ' aj000000000000001 '))).toMatchObject({ pacote_id: a.pacote_id, ja_estava: true });
    expect(cargasDoPerfil(ctx, bia.id)[0].pacotes).toHaveLength(2);
    const antes = ctx.armazem.pacotes.listar({});
    reprojetarPacotes(ctx.armazem);
    expect(ctx.armazem.pacotes.listar({})).toEqual(antes);
  });
  it('pacote que veio do print: a foto não sobrescreve o endereço e a consulta já devolve quem é', () => {
    const { ctx, bia } = cenario();
    const lote = prepararImportacao(ctx, { arquivo: 'a.json', conteudo: documento([pacote({ tracking_code: '888000000000001', recipient_name: 'Seu Jorge', street: 'Rua Carlos Seidl', number: '950' })]) });
    if (!lote.ok) throw new Error('lote');
    confirmarImportacao(ctx, lote.loteId, 'Hugo');
    const q = { ajudanteId: bia.id, transportadora: 'jtexpress' as const, codigo: '888000000000001' };
    expect(consultarEtiqueta(ctx, q)).toMatchObject({ conhecido: true, impedimento: null, dados: { destinatario: 'Seu Jorge', numero: '950' } });
    const r = registrarEtiqueta(ctx, { ...q, dados: { destinatario: 'Sen Jorqe', rua: 'Rua Errada', numero: '1' } });
    expect(ctx.armazem.pacotes.porId(r.pacote_id)).toMatchObject({ estado: 'EM_ROTA', dados: { destinatario: 'Seu Jorge', numero: '950' } });
  });
  it('com outro ajudante ou já entregue: recusa, diz por quê e não mostra o endereço', () => {
    const { ctx, bia, leo } = cenario();
    const r = registrarEtiqueta(ctx, lida(bia.id));
    const q = { ajudanteId: leo.id, transportadora: 'anjun' as const, codigo: r.codigo };
    expect(consultarEtiqueta(ctx, q)).toMatchObject({ conhecido: true, dados: null, impedimento: expect.stringContaining('Bia') });
    expect(() => registrarEtiqueta(ctx, lida(leo.id))).toThrow(/está com Bia/);
    expect(ctx.armazem.cargas.ativaDoAjudante(leo.id)).toBeUndefined();
    entregar(ctx, bia, r);
    expect(() => registrarEtiqueta(ctx, lida(bia.id))).toThrow(/já foi entregue/);
  });
  it('sem rua ou número, ou com código estranho, não cria nada', () => {
    const { ctx, bia } = cenario();
    expect(() => registrarEtiqueta(ctx, lida(bia.id, undefined, { numero: ' ' }))).toThrow(/rua e o número/);
    expect(() => registrarEtiqueta(ctx, lida(bia.id, 'https://x'))).toThrow(/código/);
    expect(ctx.armazem.pacotes.listar({})).toHaveLength(0);
    expect(ctx.armazem.cargas.ativaDoAjudante(bia.id)).toBeUndefined();
  });
  it('pela internet: consulta, registra e recusa transportadora desconhecida', async () => {
    const { ctx, bia } = cenario();
    const s = express().use('/api', criarApi(ctx)).listen(0);
    const pedir = async (caminho: string, corpo: unknown) => {
      const r = await fetch(`http://127.0.0.1:${(s.address() as AddressInfo).port}/api/street${caminho}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) });
      return { status: r.status, corpo: (await r.json()) as Record<string, unknown> };
    };
    try {
      const { dados: _d, ...q } = lida(bia.id);
      expect((await pedir('/etiquetas/consulta', q)).corpo).toEqual({ conhecido: false, dados: null, impedimento: null });
      expect((await pedir('/etiquetas', lida(bia.id))).corpo).toMatchObject({ ja_estava: false });
      expect((await pedir('/etiquetas/consulta', q)).corpo).toMatchObject({ conhecido: true });
      expect((await pedir('/etiquetas', { ...lida(bia.id), transportadora: 'xpto' })).status).toBe(400);
    } finally {
      s.close();
    }
  });
});
