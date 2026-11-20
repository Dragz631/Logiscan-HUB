/**
 * ESTUDO — foto da entrega que o Street manda para o HUB (Esteira de Baixas).
 * Prova, nos dois bancos, que: a foto liga ao pacote; entrega + 2 fotos = confirmação COMPLETA (portão da baixa);
 * mandar a mesma foto duas vezes não duplica; foto antes da entrega ou de outro ajudante é recusada;
 * arquivo que não é imagem é recusado; o arquivo vai para a pasta do PC e só admin lê.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterEach, describe, expect, it } from 'vitest';
import { iniciarRota } from '../src/application/cargas';
import { fechamentoDaCarga } from '../src/application/fechamento';
import { confirmarImportacao, prepararImportacao } from '../src/application/importacao';
import { atribuirRuas, criarPerfil } from '../src/application/orquestracao';
import { aplicarConhecimentoInicial } from '../src/application/regioes';
import { provasDoPacote, receberProva } from '../src/application/provas';
import { reprojetarPacotes } from '../src/application/registrarEvento';
import { receberEventosStreet } from '../src/application/transporteStreet';
import { podeFicarProntoParaBaixa } from '../src/domain/confirmacao';
import { criarApi } from '../src/server/app';
import { criarArmazemDeProvasFs } from '../src/infrastructure/provasFs';
import { readFileSync } from 'node:fs';
import { criarArmazemSqlite } from '../src/infrastructure/sqlite';
import type { Contexto } from '../src/application/portas';
import { DIALETO_DE_TESTE, bancoDeTeste, contextoDeTeste, documento, pacote } from './ajuda';

const CATALOGO = JSON.parse(readFileSync('src/infrastructure/conhecimento/conhecimento-inicial.json', 'utf8'));
const pastas: string[] = [];
afterEach(() => pastas.splice(0).forEach((p) => rmSync(p, { recursive: true, force: true })));

/** Uma "foto" de mentira que começa como JPEG de verdade (os 3 primeiros bytes) e tem o tamanho pedido. */
const jpeg = (tamanho: number, semente = 1) => {
  const b = Buffer.alloc(tamanho, semente);
  b[0] = 0xff; b[1] = 0xd8; b[2] = 0xff; b[3] = 0xe0;
  return new Uint8Array(b);
};

function cenario(comArmazem = true) {
  const pasta = mkdtempSync(join(tmpdir(), 'hub-provas-'));
  pastas.push(pasta);
  const base = contextoDeTeste();
  const ctx = comArmazem ? { ...base, provas: criarArmazemDeProvasFs(pasta) } : base;
  aplicarConhecimentoInicial(ctx, CATALOGO);
  const seidl = (cod: string, nome: string, n: string, card: number) =>
    pacote({ tracking_code: cod, recipient_name: nome, street: 'Rua Carlos Seidl', number: n, complement: 'Casa 4', cep: '20931002' }, card);
  const r = prepararImportacao(ctx, { arquivo: 'lote.json', conteudo: documento([seidl('S1', 'Maria Souza', '10', 0), seidl('S2', 'José Lima', '12', 1)]) });
  if (!r.ok) throw new Error('import');
  confirmarImportacao(ctx, r.loteId, 'Galpão');
  const hugo = criarPerfil(ctx, { nome: 'Hugo' });
  const joao = criarPerfil(ctx, { nome: 'João' });
  const cx1 = ctx.armazem.regioes.listar().find((x) => x.numero === '1')!;
  const carga = atribuirRuas(ctx, { ajudanteId: hugo.id, ruas: [`regiao:${cx1.id}`], ator: 'G', chave: 'h' }).carga;
  iniciarRota(ctx, carga.id, 'G');
  const p = (c: string) => ctx.armazem.pacotes.porChave('jtexpress', c)!;
  const entrega = (cod: string, recebedor: { tipo: string; detalhes: string }) =>
    receberEventosStreet(ctx, {
      schema: 'logiscan.street-eventos/v0',
      gerado_em: '2026-09-23T16:00:00.000Z',
      ajudante: { id: hugo.id, nome: hugo.nome },
      eventos: [{ id_evento: `e-${cod}`, carga_id: carga.id, codigo: '', tipo: 'ENTREGA_REGISTRADA', hub_pacote_id: p(cod).id, ocorrido_em: '2026-09-23T14:00:00.000Z', recebedor }],
    });
  return { ctx, pasta, hugo, joao, carga, p, entrega };
}

describe('foto da entrega (estudo da Esteira)', () => {
  it('1. entrega + foto do pacote + foto do local = confirmação COMPLETA e pronta para a baixa', async () => {
    const { ctx, hugo, p, entrega } = cenario();
    entrega('S1', { tipo: 'portaria', detalhes: 'Seu Jorge' });
    expect(p('S1').confirmacaoEntrega).toEqual({ status: 'INCOMPLETA', faltando: ['foto_pacote', 'foto_local'] });
    await receberProva(ctx, { pacoteId: p('S1').id, ajudanteId: hugo.id, tipo: 'FOTO_PACOTE', conteudo: jpeg(2000, 1), mime: 'image/jpeg' });
    expect(p('S1').confirmacaoEntrega).toEqual({ status: 'INCOMPLETA', faltando: ['foto_local'] });
    expect(podeFicarProntoParaBaixa(p('S1'))).toBe(false);
    await receberProva(ctx, { pacoteId: p('S1').id, ajudanteId: hugo.id, tipo: 'FOTO_LOCAL', conteudo: jpeg(2000, 2), mime: 'image/jpeg' });
    expect(p('S1').confirmacaoEntrega).toEqual({ status: 'COMPLETA', faltando: [] });
    expect(podeFicarProntoParaBaixa(p('S1'))).toBe(true);
    expect(provasDoPacote(ctx, p('S1').id).map((x) => [x.tipo, x.enviadoPor])).toEqual([['FOTO_PACOTE', 'Hugo'], ['FOTO_LOCAL', 'Hugo']]);
  });

  it('1b. a foto da entrada (varanda, número da casa) é guardada mas não conta para a baixa', async () => {
    const { ctx, hugo, p, entrega } = cenario();
    entrega('S1', { tipo: 'proprio_morador', detalhes: 'Maria' });
    await receberProva(ctx, { pacoteId: p('S1').id, ajudanteId: hugo.id, tipo: 'FOTO_ENTRADA', conteudo: jpeg(900, 8), mime: 'image/jpeg' });
    expect(p('S1').confirmacaoEntrega).toEqual({ status: 'INCOMPLETA', faltando: ['foto_pacote', 'foto_local'] }); // continua faltando as duas
    expect(provasDoPacote(ctx, p('S1').id).map((x) => x.tipo)).toEqual(['FOTO_ENTRADA']);
    await receberProva(ctx, { pacoteId: p('S1').id, ajudanteId: hugo.id, tipo: 'FOTO_PACOTE', conteudo: jpeg(900, 1), mime: 'image/jpeg' });
    await receberProva(ctx, { pacoteId: p('S1').id, ajudanteId: hugo.id, tipo: 'FOTO_LOCAL', conteudo: jpeg(900, 2), mime: 'image/jpeg' });
    expect(p('S1').confirmacaoEntrega?.status).toBe('COMPLETA'); // com ou sem a da entrada
  });

  it('2. a mesma foto mandada duas vezes não duplica (arquivo e evento)', async () => {
    const { ctx, hugo, p, entrega } = cenario();
    entrega('S1', { tipo: 'proprio_morador', detalhes: 'Maria' });
    const foto = { pacoteId: p('S1').id, ajudanteId: hugo.id, tipo: 'FOTO_PACOTE' as const, conteudo: jpeg(1500, 7), mime: 'image/jpeg' };
    const a = await receberProva(ctx, foto);
    const b = await receberProva(ctx, foto);
    expect([a.repetida, b.repetida]).toEqual([false, true]);
    expect(a.sha256).toBe(b.sha256);
    expect(provasDoPacote(ctx, p('S1').id)).toHaveLength(1);
  });

  it('3. foto antes da entrega ser registrada é recusada (o Street tenta de novo depois)', async () => {
    const { ctx, hugo, p } = cenario();
    await expect(receberProva(ctx, { pacoteId: p('S1').id, ajudanteId: hugo.id, tipo: 'FOTO_PACOTE', conteudo: jpeg(900), mime: 'image/jpeg' })).rejects.toMatchObject({ codigo: 'ENTREGA_AINDA_NAO_REGISTRADA' });
    expect(provasDoPacote(ctx, p('S1').id)).toHaveLength(0);
  });

  it('4. foto de outro ajudante (que não tem o pacote) é recusada', async () => {
    const { ctx, joao, p, entrega } = cenario();
    entrega('S1', { tipo: 'proprio_morador', detalhes: 'Maria' });
    await expect(receberProva(ctx, { pacoteId: p('S1').id, ajudanteId: joao.id, tipo: 'FOTO_LOCAL', conteudo: jpeg(900), mime: 'image/jpeg' })).rejects.toMatchObject({ codigo: 'NAO_E_DO_AJUDANTE' });
  });

  it('5. recusa o que não é foto: formato errado, arquivo vazio, grande demais, cabeçalho que não bate', async () => {
    const { ctx, hugo, p, entrega } = cenario();
    entrega('S1', { tipo: 'proprio_morador', detalhes: 'Maria' });
    const base = { pacoteId: p('S1').id, ajudanteId: hugo.id, tipo: 'FOTO_PACOTE' as const };
    await expect(receberProva(ctx, { ...base, conteudo: jpeg(500), mime: 'application/pdf' })).rejects.toMatchObject({ codigo: 'FORMATO_DE_FOTO_INVALIDO' });
    await expect(receberProva(ctx, { ...base, conteudo: new Uint8Array(0), mime: 'image/jpeg' })).rejects.toMatchObject({ codigo: 'FOTO_VAZIA' });
    await expect(receberProva(ctx, { ...base, conteudo: jpeg(3 * 1024 * 1024 + 1), mime: 'image/jpeg' })).rejects.toMatchObject({ codigo: 'FOTO_GRANDE_DEMAIS' });
    await expect(receberProva(ctx, { ...base, conteudo: new TextEncoder().encode('<script>alert(1)</script>'), mime: 'image/jpeg' })).rejects.toMatchObject({ codigo: 'FOTO_INVALIDA' });
    expect(provasDoPacote(ctx, p('S1').id)).toHaveLength(0);
  });

  it('6. HUB sem pasta de fotos (como a Vercel) recusa com mensagem clara em vez de perder a foto', async () => {
    const { ctx, hugo, p, entrega } = cenario(false);
    entrega('S1', { tipo: 'proprio_morador', detalhes: 'Maria' });
    await expect(receberProva(ctx, { pacoteId: p('S1').id, ajudanteId: hugo.id, tipo: 'FOTO_PACOTE', conteudo: jpeg(900), mime: 'image/jpeg' })).rejects.toMatchObject({ codigo: 'SEM_ARMAZEM_DE_FOTOS' });
  });

  it('7. o histórico continua a fonte da verdade: reprojetar não muda nada e o fechamento mostra a prova completa', async () => {
    const { ctx, hugo, carga, p, entrega } = cenario();
    entrega('S1', { tipo: 'portaria', detalhes: 'Seu Jorge' });
    await receberProva(ctx, { pacoteId: p('S1').id, ajudanteId: hugo.id, tipo: 'FOTO_PACOTE', conteudo: jpeg(800, 3), mime: 'image/jpeg' });
    await receberProva(ctx, { pacoteId: p('S1').id, ajudanteId: hugo.id, tipo: 'FOTO_LOCAL', conteudo: jpeg(800, 4), mime: 'image/jpeg' });
    expect(reprojetarPacotes(ctx.armazem)).toBe(0);
    const f = fechamentoDaCarga(ctx, carga.id);
    expect(f.provasCompletas).toBe(1);
    expect(f.entregas.find((e) => e.pacoteId === p('S1').id)).toMatchObject({ provaCompleta: true, recebedor: { tipo: 'portaria', detalhes: 'Seu Jorge' } });
  });
});

describe('foto da entrega pela API (Street → HUB)', () => {
  const abertos: { close: () => void }[] = [];
  afterEach(() => abertos.splice(0).forEach((s) => s.close()));

  async function subir(ctx: ReturnType<typeof cenario>['ctx']) {
    const app = express();
    app.use('/api', criarApi(ctx));
    const srv = app.listen(0, '127.0.0.1');
    await new Promise((r) => srv.once('listening', r));
    abertos.push(srv);
    return `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api`;
  }

  it('8. POST /street/provas grava (201), repetir dá 200, foto antes da entrega dá 409, e o admin lê o mesmo arquivo de volta', async () => {
    const { ctx, hugo, p, entrega } = cenario();
    const base = await subir(ctx);
    const url = (id: string, tipo: string) => `${base}/street/provas/${id}?ajudante=${hugo.id}&tipo=${tipo}`;
    const foto = jpeg(4000, 9);

    const cedo = await fetch(url(p('S1').id, 'pacote'), { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: foto });
    expect(cedo.status).toBe(409);
    expect((await cedo.json()).codigo).toBe('ENTREGA_AINDA_NAO_REGISTRADA');

    entrega('S1', { tipo: 'vizinho', detalhes: 'Dona Rita' });
    const a = await fetch(url(p('S1').id, 'pacote'), { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: foto });
    expect(a.status).toBe(201);
    const corpo = await a.json();
    expect(corpo).toMatchObject({ ok: true, tamanho: 4000, repetida: false });
    const b = await fetch(url(p('S1').id, 'pacote'), { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: foto });
    expect(b.status).toBe(200);

    const semTipo = await fetch(`${base}/street/provas/${p('S1').id}?ajudante=${hugo.id}`, { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body: foto });
    expect(semTipo.status).toBe(400);
    const texto = await fetch(url(p('S1').id, 'local'), { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'oi' });
    expect(texto.status).toBeGreaterThanOrEqual(400);

    const lista = await (await fetch(`${base}/pacotes/${p('S1').id}/provas`)).json();
    expect(lista).toHaveLength(1);
    const volta = await fetch(`${base}/pacotes/${p('S1').id}/provas/${corpo.sha256}`);
    expect(volta.headers.get('content-type')).toBe('image/jpeg');
    expect(new Uint8Array(await volta.arrayBuffer())).toEqual(foto);
    const outro = await fetch(`${base}/pacotes/${p('S2').id}/provas/${corpo.sha256}`); // hash certo, pacote errado
    expect(outro.status).toBe(404);
  });
});

describe('duas cópias do HUB na MESMA base (a da Vercel e a do PC com disco)', () => {
  it('9. a Vercel registra a entrega, o PC recebe a foto, e a Vercel enxerga a confirmação completa; só o PC guarda arquivo', async () => {
    const pasta = mkdtempSync(join(tmpdir(), 'hub-provas-'));
    pastas.push(pasta);
    const db = bancoDeTeste();
    const copia = (prefixo: string, provas: boolean): Contexto => {
      let n = 0;
      return {
        armazem: criarArmazemSqlite(db, DIALETO_DE_TESTE),
        relogio: { agora: () => '2026-09-23T14:30:00.000Z' },
        ids: { novo: () => `${prefixo}-${String(++n).padStart(4, '0')}` },
        ...(provas ? { provas: criarArmazemDeProvasFs(pasta) } : {}),
      };
    };
    const vercel = copia('v', false);
    const pc = copia('pc', true);
    aplicarConhecimentoInicial(vercel, CATALOGO);
    const r = prepararImportacao(vercel, { arquivo: 'lote.json', conteudo: documento([pacote({ tracking_code: 'S1', recipient_name: 'Maria Souza', street: 'Rua Carlos Seidl', number: '10', complement: 'Casa 4', cep: '20931002' }, 0)]) });
    if (!r.ok) throw new Error('import');
    confirmarImportacao(vercel, r.loteId, 'Galpão');
    const hugo = criarPerfil(vercel, { nome: 'Hugo' });
    const cx1 = vercel.armazem.regioes.listar().find((x) => x.numero === '1')!;
    const carga = atribuirRuas(vercel, { ajudanteId: hugo.id, ruas: [`regiao:${cx1.id}`], ator: 'G', chave: 'h' }).carga;
    iniciarRota(vercel, carga.id, 'G');
    const id = vercel.armazem.pacotes.porChave('jtexpress', 'S1')!.id;
    receberEventosStreet(vercel, {
      schema: 'logiscan.street-eventos/v0', gerado_em: '2026-09-23T16:00:00.000Z', ajudante: { id: hugo.id, nome: hugo.nome },
      eventos: [{ id_evento: 'e-1', carga_id: carga.id, codigo: '', tipo: 'ENTREGA_REGISTRADA', hub_pacote_id: id, ocorrido_em: '2026-09-23T14:00:00.000Z', recebedor: { tipo: 'portaria', detalhes: 'Seu Jorge' } }],
    });

    await expect(receberProva(vercel, { pacoteId: id, ajudanteId: hugo.id, tipo: 'FOTO_PACOTE', conteudo: jpeg(900), mime: 'image/jpeg' })).rejects.toMatchObject({ codigo: 'SEM_ARMAZEM_DE_FOTOS' });
    await receberProva(pc, { pacoteId: id, ajudanteId: hugo.id, tipo: 'FOTO_PACOTE', conteudo: jpeg(900, 5), mime: 'image/jpeg' });
    await receberProva(pc, { pacoteId: id, ajudanteId: hugo.id, tipo: 'FOTO_LOCAL', conteudo: jpeg(900, 6), mime: 'image/jpeg' });

    expect(vercel.armazem.pacotes.porId(id)!.confirmacaoEntrega).toEqual({ status: 'COMPLETA', faltando: [] });
    expect(provasDoPacote(vercel, id)).toHaveLength(2); // a Vercel vê QUE há fotos, mesmo sem ter os arquivos
    expect(fechamentoDaCarga(vercel, carga.id).provasCompletas).toBe(1);
  });
});
