/**
 * V0.8 — FOTO DA ENTREGA, ESTEIRA DE BAIXAS e ARQUIVO no Telegram, do celular até a foto sair do HUB.
 * O Telegram aqui é um servidor de mentira que fala como o de verdade (e cai, e manda esperar, quando o teste pede).
 */
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { FOTOS_POR_MINUTO, escolherGrupo, gruposDoBot, lerFoto, ligarBot, passoDoArquivo, situacaoDoArquivo } from '../src/application/arquivo';
import { iniciarRota } from '../src/application/cargas';
import { baixarPacote, desfazerBaixa, esteira as pedaco, separarDaEsteira } from '../src/application/esteira';
import { fechamentoDaCarga } from '../src/application/fechamento';
import { confirmarImportacao, prepararImportacao } from '../src/application/importacao';
import { atribuirRuas, baixasDaOperacao, criarPerfil, detalharPerfil, finalizarRota } from '../src/application/orquestracao';
import { provasDoPacote, receberProva } from '../src/application/provas';
import { repassarRota } from '../src/application/repasseRota';
import { aplicarConhecimentoInicial } from '../src/application/regioes';
import { reprojetarPacotes } from '../src/application/registrarEvento';
import { cifrar, decifrar } from '../src/application/segredos';
import { receberEventosStreet } from '../src/application/transporteStreet';
import { arrumarEsteira, nomeParaBaixa, ordenarEsteira } from '../src/domain/baixa';
import type { Contexto } from '../src/application/portas';
import type { TipoDeProva } from '../src/domain/eventos';
import { LIMITE_DA_LEGENDA, legendaDoArquivo } from '../src/domain/legenda';
import { criarArquivoTelegram } from '../src/infrastructure/arquivoTelegram';
import { criarArmazemDeProvasFs } from '../src/infrastructure/provasFs';
import { criarArmazemDeProvasSupabase } from '../src/infrastructure/provasSupabase';
import { criarApi } from '../src/server/app';
import { contextoDeTeste, documento, pacote } from './ajuda';

const CATALOGO = JSON.parse(readFileSync('src/infrastructure/conhecimento/conhecimento-inicial.json', 'utf8'));
const TOKEN = '123456789:AAabcdefghijklmnopqrstuvwxyz012345678';
/** A esteira como a tela vê: tudo, já arrumado. */
const esteira = (ctx: Contexto) => {
  const p = pedaco(ctx);
  return { ...arrumarEsteira(p.itens), baixadosHoje: p.baixadosHoje };
};
const fechar: (() => void)[] = [];
afterEach(() => fechar.splice(0).forEach((f) => f()));
beforeAll(() => {
  process.env.HUB_SEGREDO = 'segredo-de-teste';
});

/** Uma "foto" que começa como JPEG de verdade; a semente faz cada uma ser um arquivo diferente. */
function jpeg(semente: number, tamanho = 900) {
  const b = Buffer.alloc(tamanho, semente % 251);
  b.set([0xff, 0xd8, 0xff, 0xe0], 0);
  b.writeUInt32BE(semente, 8);
  return new Uint8Array(b);
}

/** Um Telegram de mentira: guarda o que recebeu e devolve no formato da API de bots. */
async function telegramDeMentira() {
  const t = { mensagens: [] as { id: number; legendas: string[]; fotos: Buffer[] }[], textos: [] as string[], apagadas: [] as number[], fora: false, esperar: 0, proximo: 100 };
  const app = express();
  app.use(express.json());
  app.use(express.raw({ type: 'multipart/form-data', limit: '50mb' }));
  const fotos = new Map<string, Buffer>();
  const guardar = (b: Buffer) => {
    const id = `ref-${fotos.size + 1}`;
    fotos.set(id, b);
    return { message_id: t.proximo++, photo: [{ file_id: `${id}-pequena`, width: 90, height: 160 }, { file_id: id, width: 720, height: 1280 }] };
  };
  app.post('/bot:token/:metodo', async (req, res) => {
    if (t.fora) return req.socket.destroy();
    if (req.params.token !== TOKEN) return res.status(401).json({ ok: false, description: 'Unauthorized' });
    if (t.esperar) return res.status(429).json({ ok: false, description: `Too Many Requests: retry after ${t.esperar}`, parameters: { retry_after: t.esperar } });
    const m = req.params.metodo;
    if (m === 'getMe') return res.json({ ok: true, result: { username: 'logiscan_teste_bot', first_name: 'LogiScan' } });
    if (m === 'getUpdates') {
      return res.json({ ok: true, result: [
        { my_chat_member: { chat: { id: -1001, type: 'supergroup', title: 'Arquivo LogiScan' }, new_chat_member: { status: 'administrator' } } },
        { message: { chat: { id: 77, type: 'private' } } },
      ] });
    }
    if (m === 'sendMessage') return (t.textos.push(req.body.text), res.json({ ok: true, result: { message_id: t.proximo++ } }));
    if (m === 'deleteMessages') return (t.apagadas.push(...req.body.message_ids), res.json({ ok: true, result: true }));
    if (m === 'getFile') return res.json({ ok: true, result: { file_path: `fotos/${req.body.file_id}` } });
    const form = await new Response(new Uint8Array(req.body), { headers: { 'content-type': String(req.headers['content-type']) } }).formData();
    const bytes = async (k: string) => Buffer.from(await (form.get(k) as Blob).arrayBuffer());
    if (m === 'sendPhoto') {
      const b = await bytes('photo');
      t.mensagens.push({ id: t.proximo, legendas: [String(form.get('caption') ?? '')], fotos: [b] });
      return res.json({ ok: true, result: guardar(b) });
    }
    const media = JSON.parse(String(form.get('media'))) as { media: string; caption?: string }[];
    const bs = await Promise.all(media.map((x) => bytes(x.media.replace('attach://', ''))));
    t.mensagens.push({ id: t.proximo, legendas: media.map((x) => x.caption ?? ''), fotos: bs });
    return res.json({ ok: true, result: bs.map(guardar) });
  });
  app.get('/file/bot:token/fotos/:id', (req, res) => {
    const b = fotos.get(req.params.id);
    return b ? res.type('image/jpeg').send(b) : res.sendStatus(404);
  });
  const srv = app.listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  fechar.push(() => srv.close());
  return { t, url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}` };
}

/** Raul leva `n` pacotes da Carlos Seidl (o n-ésimo mora no número 10+n, salvo se `mesmoLugar`). */
async function cenario(n = 3, op: { mesmoLugar?: boolean; telegram?: boolean } = {}) {
  const pasta = mkdtempSync(join(tmpdir(), 'hub-provas-'));
  fechar.push(() => rmSync(pasta, { recursive: true, force: true }));
  const { t, url } = await telegramDeMentira();
  const ctx = { ...contextoDeTeste(), provas: criarArmazemDeProvasFs(pasta), arquivo: criarArquivoTelegram(url) };
  aplicarConhecimentoInicial(ctx, CATALOGO);
  const lote = Array.from({ length: n }, (_, i) =>
    pacote({ tracking_code: `88800000000${String(i).padStart(4, '0')}`, recipient_name: `Pessoa ${i}`, street: 'Rua Carlos Seidl', number: op.mesmoLugar ? '950' : String(10 + i), cep: '20931002' }, i));
  const r = prepararImportacao(ctx, { arquivo: 'lote.json', conteudo: documento(lote) });
  if (!r.ok) throw new Error('import');
  confirmarImportacao(ctx, r.loteId, 'Galpão');
  const raul = criarPerfil(ctx, { nome: 'Raul' });
  const cx = ctx.armazem.regioes.listar().find((x) => x.numero === '1')!;
  const carga = atribuirRuas(ctx, { ajudanteId: raul.id, ruas: [`regiao:${cx.id}`], ator: 'G', chave: 'h' }).carga;
  iniciarRota(ctx, carga.id, 'G');
  const p = (i: number) => ctx.armazem.pacotes.porChave('jtexpress', `88800000000${String(i).padStart(4, '0')}`)!;
  const entrega = (i: number, recebedor = { tipo: 'portaria', detalhes: 'Seu Jorge' }) =>
    receberEventosStreet(ctx, {
      schema: 'logiscan.street-eventos/v0', gerado_em: ctx.relogio.agora(), ajudante: { id: raul.id, nome: raul.nome },
      eventos: [{ id_evento: `e-${i}`, carga_id: carga.id, codigo: '', tipo: 'ENTREGA_REGISTRADA', hub_pacote_id: p(i).id, ocorrido_em: ctx.relogio.agora(), recebedor }],
    });
  const foto = (quais: number[], tipos: TipoDeProva[], semente: number, ajudanteId = raul.id) =>
    receberProva(ctx, { pacoteIds: quais.map((i) => p(i).id), ajudanteId, tipos, conteudo: jpeg(semente), mime: 'image/jpeg' });
  /** Entrega com as duas fotos (o caso normal). */
  const completa = async (i: number) => {
    entrega(i);
    await foto([i], ['FOTO_PACOTE'], 1000 + i);
    await foto([i], ['FOTO_LOCAL'], 2000 + i);
  };
  if (op.telegram !== false) {
    await ligarBot(ctx, { token: TOKEN, ator: 'Hugo' });
    await escolherGrupo(ctx, { id: '-1001', titulo: 'Arquivo LogiScan', ator: 'Hugo' });
  }
  const arquivos = () => readdirSync(pasta, { recursive: true }).filter((f) => String(f).length > 40).length;
  return { ctx, t, raul, carga, p, entrega, foto, completa, arquivos };
}

describe('receber a foto', () => {
  it('1. etiqueta + local = pronto para a baixa; a da entrada é extra; repetir não duplica nada', async () => {
    const { ctx, p, entrega, foto, arquivos, carga } = await cenario();
    entrega(0);
    await foto([0], ['FOTO_ENTRADA'], 1);
    expect(p(0).confirmacaoEntrega?.faltando).toEqual(['foto_pacote', 'foto_local']);
    await foto([0], ['FOTO_PACOTE'], 2);
    await foto([0], ['FOTO_LOCAL'], 3);
    const r = await foto([0], ['FOTO_LOCAL'], 3);
    expect(r.aceitos).toEqual([p(0).id]);
    expect(p(0).confirmacaoEntrega).toEqual({ status: 'COMPLETA', faltando: [] });
    expect(provasDoPacote(ctx, p(0).id).map((x) => [x.tipo, x.onde])).toEqual([['FOTO_ENTRADA', 'HUB'], ['FOTO_PACOTE', 'HUB'], ['FOTO_LOCAL', 'HUB']]);
    expect(arquivos()).toBe(3);
    expect(fechamentoDaCarga(ctx, carga.id).provasCompletas).toBe(1);
    expect(reprojetarPacotes(ctx.armazem)).toBe(0); // o histórico continua a fonte da verdade
  });

  it('2. uma foto só com etiqueta e local juntos já completa a prova', async () => {
    const { p, entrega, foto, arquivos } = await cenario();
    entrega(0);
    await foto([0], ['FOTO_PACOTE', 'FOTO_LOCAL'], 7);
    expect(p(0).confirmacaoEntrega?.status).toBe('COMPLETA');
    expect(arquivos()).toBe(1);
  });

  it('3. a foto do lugar vale para o lote inteiro; pacote ainda não entregue espera sem atrapalhar os outros', async () => {
    const { ctx, p, entrega, foto } = await cenario(3, { mesmoLugar: true });
    entrega(0);
    entrega(1);
    const r = await foto([0, 1, 2], ['FOTO_LOCAL'], 9);
    expect(r.aceitos.sort()).toEqual([p(0).id, p(1).id].sort());
    expect(r.esperando).toEqual([p(2).id]);
    entrega(2);
    expect((await foto([0, 1, 2], ['FOTO_LOCAL'], 9)).aceitos).toHaveLength(3);
    expect(ctx.armazem.fotos.resumo().noHub).toBe(1);
  });

  it('4. recusa foto de quem não está com o pacote e arquivo que não é foto; sem entrega nada é guardado', async () => {
    const { ctx, p, raul, entrega, foto, arquivos } = await cenario();
    expect((await foto([0], ['FOTO_PACOTE'], 1)).esperando).toEqual([p(0).id]);
    expect(arquivos()).toBe(0);
    entrega(0);
    const joao = criarPerfil(ctx, { nome: 'João' });
    expect((await foto([0], ['FOTO_PACOTE'], 1, joao.id)).recusados[0].codigo).toBe('NAO_E_DO_AJUDANTE');
    const base = { pacoteIds: [p(0).id], ajudanteId: raul.id, tipos: ['FOTO_PACOTE' as const] };
    await expect(receberProva(ctx, { ...base, conteudo: jpeg(1), mime: 'application/pdf' })).rejects.toMatchObject({ codigo: 'FORMATO_DE_FOTO_INVALIDO' });
    await expect(receberProva(ctx, { ...base, conteudo: new TextEncoder().encode('<script>'), mime: 'image/jpeg' })).rejects.toMatchObject({ codigo: 'FOTO_INVALIDA' });
    await expect(receberProva(ctx, { ...base, conteudo: jpeg(1, 3 * 1024 * 1024 + 1), mime: 'image/jpeg' })).rejects.toMatchObject({ codigo: 'FOTO_GRANDE_DEMAIS' });
    expect(arquivos()).toBe(0);
  });
});

describe('a Esteira', () => {
  it('5. só entra na fila quem tem as fotos; quem não tem aparece à parte com o nome do ajudante', async () => {
    const { ctx, completa, entrega } = await cenario(4);
    await completa(0);
    entrega(1);
    const e = esteira(ctx);
    expect(e.fila.map((i) => [i.destinatario, i.recebeu, i.recebedor])).toEqual([['Pessoa 0', 'Seu Jorge', 'Recebido pela portaria: Seu Jorge']]);
    expect(e.fila[0].fotos.map((f) => f.tipos)).toEqual([['FOTO_PACOTE'], ['FOTO_LOCAL']]);
    expect(e.semFoto.map((i) => [i.destinatario, i.ajudante])).toEqual([['Pessoa 1', 'Raul']]);
  });

  it('6. dar baixa tira da fila e conta no dia; duplo clique não duplica; desfazer devolve; o histórico guarda tudo', async () => {
    const { ctx, p, completa } = await cenario();
    await completa(0);
    baixarPacote(ctx, { pacoteId: p(0).id, ator: 'Mãe' });
    baixarPacote(ctx, { pacoteId: p(0).id, ator: 'Mãe' });
    expect(p(0).estado).toBe('BAIXADO');
    expect(esteira(ctx)).toMatchObject({ fila: [], baixadosHoje: 1 });
    desfazerBaixa(ctx, { pacoteId: p(0).id, ator: 'Mãe' });
    expect(esteira(ctx).fila).toHaveLength(1);
    baixarPacote(ctx, { pacoteId: p(0).id, ator: 'Mãe' });
    expect(ctx.armazem.eventos.doPacote(p(0).id).map((e) => e.tipo).slice(-3)).toEqual(['BAIXADO', 'BAIXA_DESFEITA', 'BAIXADO']);
    expect(reprojetarPacotes(ctx.armazem)).toBe(0);
  });

  it('7. sem foto só baixa se a pessoa mandar; pacote que não foi entregue nunca', async () => {
    const { ctx, p, entrega } = await cenario();
    expect(() => baixarPacote(ctx, { pacoteId: p(0).id, ator: 'Mãe' })).toThrow(/só se dá baixa de pacote entregue/);
    entrega(0);
    expect(() => baixarPacote(ctx, { pacoteId: p(0).id, ator: 'Mãe' })).toThrow(/incompleta/);
    baixarPacote(ctx, { pacoteId: p(0).id, ator: 'Mãe', semProva: true });
    expect(p(0).estado).toBe('BAIXADO');
  });

  it('8. "deu problema" separa o pacote com o motivo; uma foto nova devolve ele para a fila', async () => {
    const { ctx, p, completa, foto } = await cenario();
    await completa(0);
    separarDaEsteira(ctx, { pacoteId: p(0).id, ator: 'Mãe', motivo: 'etiqueta ilegível' });
    expect(esteira(ctx).separados.map((i) => i.problema)).toEqual(['etiqueta ilegível']);
    ctx.avancar(5);
    await foto([0], ['FOTO_PACOTE'], 55);
    expect(esteira(ctx).fila).toHaveLength(1);
  });

  it('8b. a tela aberta recebe só o que mudou, e juntando os pedaços chega na mesma esteira', async () => {
    const { ctx, p, completa, entrega } = await cenario(5);
    for (let i = 0; i < 3; i++) await completa(i);
    const inteira = pedaco(ctx);
    expect([inteira.mexidos, inteira.itens.length]).toEqual([null, 3]);
    expect(pedaco(ctx, inteira.marca)).toMatchObject({ mexidos: [], itens: [], marca: inteira.marca });
    baixarPacote(ctx, { pacoteId: p(0).id, ator: 'Mãe' });
    entrega(3);
    const so = pedaco(ctx, inteira.marca);
    expect(so.mexidos!.sort()).toEqual([p(0).id, p(3).id].sort());
    expect(so.itens.map((i) => i.pacoteId)).toEqual([p(3).id]);
    const juntos = [...inteira.itens.filter((i) => !so.mexidos!.includes(i.pacoteId)), ...so.itens];
    expect(juntos.map((i) => i.pacoteId).sort()).toEqual(pedaco(ctx).itens.map((i) => i.pacoteId).sort());
    expect(pedaco(ctx, inteira.marca + 9999).mexidos).toBeNull(); // banco trocado ou restaurado: manda tudo de novo
  });

  it('9. ordem: da mais antiga para a mais nova, com os do mesmo lugar em sequência e numerados', () => {
    const x = (id: string, numero: string, hora: string, foto: string | null = null) => ({ pacoteId: id, codigo: id, ajudanteId: 'raul', rua: 'Rua Carlos Seidl', numero, quando: `2026-12-24T${hora}:00.000Z`, fotoDoLocal: foto });
    const { ordem, lotes } = ordenarEsteira([x('c', '950', '14:05'), x('a', '950', '14:00'), x('b', '12', '14:02'), x('d', '950', '18:00'), x('e', '77', '14:30', 'F'), x('f', '78', '14:31', 'F')]);
    expect(ordem).toEqual(['a', 'c', 'b', 'e', 'f', 'd']);
    expect(lotes.get('c')).toEqual({ chave: 'a', posicao: 2, tamanho: 2 });
    expect(lotes.get('f')?.tamanho).toBe(2); // números diferentes, mas a MESMA foto do lugar
    expect(lotes.get('d')?.tamanho).toBe(1); // mesmo endereço, horas depois: outra entrega
    expect(nomeParaBaixa({ tipo: 'proprio_morador', detalhes: 'Próprio Morador' }, 'Maria')).toBe('Maria');
    expect(nomeParaBaixa({ tipo: 'vizinho', detalhes: 'Dona Rita' }, 'Maria')).toBe('Dona Rita');
  });
});

describe('o arquivo no Telegram', () => {
  it('10. ligar: confere o código, acha o grupo sozinho, avisa no grupo; o código nunca fica à vista', async () => {
    const { ctx, t } = await cenario(1, { telegram: false });
    expect(situacaoDoArquivo(ctx).situacao).toBe('DESLIGADO');
    await expect(ligarBot(ctx, { token: 'oi', ator: 'Hugo' })).rejects.toMatchObject({ codigo: 'CODIGO_INVALIDO' });
    await expect(ligarBot(ctx, { token: `${TOKEN}x`, ator: 'Hugo' })).rejects.toThrow('o Telegram não reconheceu o código do bot');
    expect(await ligarBot(ctx, { token: ` ${TOKEN} `, ator: 'Hugo' })).toEqual({ bot: 'logiscan_teste_bot' });
    expect(ctx.armazem.configuracoes.ler('arquivo.token')).not.toContain(TOKEN.slice(10));
    expect(await gruposDoBot(ctx)).toEqual([{ id: '-1001', titulo: 'Arquivo LogiScan' }]);
    await escolherGrupo(ctx, { id: '-1001', titulo: 'Arquivo LogiScan', ator: 'Hugo' });
    expect(t.textos[0]).toContain('LogiScan ligado aqui');
    expect(situacaoDoArquivo(ctx)).toMatchObject({ situacao: 'LIGADO', grupo: 'Arquivo LogiScan', bot: 'logiscan_teste_bot' });
    expect(decifrar(cifrar('abc', 's1'), 's2')).toBeUndefined();
  });

  it('11. as fotos do pacote vão juntas, com a ficha na legenda; passo repetido não manda de novo', async () => {
    const { ctx, t, completa } = await cenario();
    await completa(0);
    expect((await passoDoArquivo(ctx)).mandadas).toBe(2);
    expect((await passoDoArquivo(ctx)).mandadas).toBe(0);
    expect(t.mensagens).toHaveLength(1);
    expect(t.mensagens[0].legendas[0]).toMatch(/^888000000000000\nPessoa 0\nRua Carlos Seidl, 10\nRecebido pela portaria: Seu Jorge\nRaul · /);
    expect(t.mensagens[0].legendas[1]).toBe('');
  });

  it('12. lote: álbuns de até 10, a legenda traz o código de cada pacote do álbum', async () => {
    const { ctx, t, entrega, foto } = await cenario(12, { mesmoLugar: true });
    for (let i = 0; i < 12; i++) entrega(i);
    await foto(Array.from({ length: 12 }, (_, i) => i), ['FOTO_LOCAL'], 500);
    for (let i = 0; i < 12; i++) await foto([i], ['FOTO_PACOTE'], 600 + i);
    expect((await passoDoArquivo(ctx, { albuns: 5 })).mandadas).toBe(13);
    expect(t.mensagens.map((m) => m.fotos.length)).toEqual([10, 3]);
    const tudo = t.mensagens.flatMap((m) => m.legendas).join('\n');
    for (let i = 0; i < 12; i++) expect(tudo).toContain(`88800000000${String(i).padStart(4, '0')}`);
  });

  it('13. a foto só sai do HUB com a baixa dada E o Telegram confirmado, e depois é buscada de volta idêntica', async () => {
    const { ctx, p, completa, arquivos } = await cenario();
    await completa(0);
    await passoDoArquivo(ctx);
    ctx.avancar(60);
    expect((await passoDoArquivo(ctx)).apagadasDoHub).toBe(0); // arquivada, mas sem baixa
    baixarPacote(ctx, { pacoteId: p(0).id, ator: 'Mãe' });
    expect((await passoDoArquivo(ctx)).apagadasDoHub).toBe(0); // ainda dá para desfazer
    ctx.avancar(31);
    expect((await passoDoArquivo(ctx)).apagadasDoHub).toBe(2);
    expect(arquivos()).toBe(0);
    const [prova] = provasDoPacote(ctx, p(0).id);
    expect(prova.onde).toBe('ARQUIVO');
    expect((await lerFoto(ctx, p(0).id, prova.sha256))?.bytes).toEqual(jpeg(1000));
    expect(await lerFoto(ctx, p(1).id, prova.sha256)).toBeUndefined(); // hash certo, pacote errado
  });

  it('14. Telegram fora do ar: baixa segue, NENHUMA foto é apagada, e quando volta ele termina', async () => {
    const { ctx, t, p, completa, arquivos } = await cenario();
    await completa(0);
    t.fora = true;
    expect((await passoDoArquivo(ctx)).erro).toBe('o Telegram não respondeu');
    baixarPacote(ctx, { pacoteId: p(0).id, ator: 'Mãe' });
    ctx.avancar(600);
    expect((await passoDoArquivo(ctx)).apagadasDoHub).toBe(0);
    expect(arquivos()).toBe(2);
    expect(situacaoDoArquivo(ctx)).toMatchObject({ esperando: 2, comErro: 2 });
    t.fora = false;
    expect(await passoDoArquivo(ctx)).toMatchObject({ mandadas: 2, apagadasDoHub: 2, erro: null });
    expect(situacaoDoArquivo(ctx)).toMatchObject({ esperando: 0, comErro: 0 });
  });

  it('15. sem Telegram ligado nada é apagado, nem com a baixa dada', async () => {
    const { ctx, p, completa, arquivos } = await cenario(1, { telegram: false });
    await completa(0);
    baixarPacote(ctx, { pacoteId: p(0).id, ator: 'Mãe' });
    ctx.avancar(6000);
    await passoDoArquivo(ctx, { faxina: true });
    expect(arquivos()).toBe(2);
  });

  it('16. respeita o ritmo do Telegram (por minuto) e o "espere" quando ele manda', async () => {
    const { ctx, t, completa } = await cenario(14);
    for (let i = 0; i < 14; i++) await completa(i);
    expect((await passoDoArquivo(ctx, { albuns: 50 })).mandadas).toBe(FOTOS_POR_MINUTO);
    expect((await passoDoArquivo(ctx, { albuns: 50 })).mandadas).toBe(0);
    ctx.avancar(2);
    t.esperar = 90;
    expect((await passoDoArquivo(ctx)).erro).toBe('o Telegram pediu para ir mais devagar');
    t.esperar = 0;
    ctx.avancar(1);
    expect((await passoDoArquivo(ctx)).mandadas).toBe(0); // ainda dentro dos 90 s
    ctx.avancar(1);
    expect((await passoDoArquivo(ctx, { albuns: 50 })).mandadas).toBe(28 - FOTOS_POR_MINUTO);
  });

  it('17. dois passos ao mesmo tempo (duas instâncias na nuvem) não mandam a mesma foto duas vezes', async () => {
    const { ctx, t, completa } = await cenario(3);
    for (let i = 0; i < 3; i++) await completa(i);
    await Promise.all([passoDoArquivo(ctx, { albuns: 5 }), passoDoArquivo(ctx, { albuns: 5 }), passoDoArquivo(ctx, { albuns: 5 })]);
    expect(t.mensagens.flatMap((m) => m.fotos)).toHaveLength(6);
  });

  it('18. passados 90 dias a foto é apagada também do Telegram, e a ficha continua', async () => {
    const { ctx, t, p, completa } = await cenario();
    await completa(0);
    await passoDoArquivo(ctx);
    baixarPacote(ctx, { pacoteId: p(0).id, ator: 'Mãe' });
    ctx.avancar(89 * 24 * 60);
    expect((await passoDoArquivo(ctx, { faxina: true })).expiradas).toBe(0);
    ctx.avancar(2 * 24 * 60);
    expect((await passoDoArquivo(ctx, { faxina: true })).expiradas).toBe(2);
    expect(t.apagadas).toHaveLength(2);
    const [prova] = provasDoPacote(ctx, p(0).id);
    expect(prova.onde).toBe('APAGADA');
    expect(await lerFoto(ctx, p(0).id, prova.sha256)).toBeUndefined();
    expect(ctx.armazem.eventos.doPacote(p(0).id).some((e) => e.tipo === 'ENTREGA_REGISTRADA')).toBe(true);
  });

  it('19. legenda nunca passa do limite: com muitos pacotes caem os nomes, depois a lista vai à parte', () => {
    const x = (n: number) => Array.from({ length: n }, (_, i) => ({ codigo: `8880000000${10000 + i}`, destinatario: `Pessoa de nome comprido ${i}`, endereco: 'Rua Carlos Seidl, 950', recebedor: null, ajudante: 'Raul', quando: '2026-12-24T17:00:00.000Z' }));
    for (const n of [1, 10, 40, 100]) expect(legendaDoArquivo(x(n)).legenda.length).toBeLessThanOrEqual(LIMITE_DA_LEGENDA);
    expect(legendaDoArquivo(x(10)).legenda).toContain('Pessoa de nome comprido 9');
    expect(legendaDoArquivo(x(40)).legenda).toContain('888000000010039');
    expect(legendaDoArquivo(x(100)).resto).toContain('888000000010060');
  });
});

describe('o depósito no Supabase', () => {
  it('20. cria o depósito privado na primeira foto, lê de volta, apaga, e a chave só vai no cabeçalho', async () => {
    const guardados = new Map<string, Uint8Array>();
    let existe = false;
    const pedidos: string[] = [];
    const falso = (async (u: string, init: RequestInit = {}) => {
      const metodo = init.method ?? 'GET';
      pedidos.push(`${metodo} ${u}`);
      expect((init.headers as Record<string, string>).Authorization).toBe('Bearer chave-secreta');
      if (u.endsWith('/storage/v1/bucket')) {
        expect(JSON.parse(String(init.body)).public).toBe(false);
        existe = true;
        return new Response('{}');
      }
      if (metodo === 'POST') {
        if (!existe) return new Response('{"error":"Bucket not found"}', { status: 400 });
        guardados.set(u, init.body as Uint8Array);
        return new Response('{}');
      }
      if (metodo === 'DELETE') return new Response('{}', { status: guardados.delete(u) ? 200 : 400 });
      return guardados.has(u) ? new Response(guardados.get(u) as BodyInit) : new Response('{"error":"not_found"}', { status: 400 });
    }) as typeof fetch;
    const d = criarArmazemDeProvasSupabase('https://x.supabase.co/', 'chave-secreta', falso);
    const { sha256 } = await d.guardar(jpeg(5), 'image/jpeg');
    expect(await d.ler(sha256)).toEqual(jpeg(5));
    await d.apagar(sha256);
    await d.apagar(sha256);
    expect(await d.ler(sha256)).toBeUndefined();
    expect(await d.ler('../../etc')).toBeUndefined();
    expect(pedidos.join()).not.toContain('chave-secreta');
  });
});

describe('pela API', () => {
  it('20b. o Street que já tem a carga recebe resposta vazia; quando ela muda, vem inteira', async () => {
    const { ctx, raul, carga } = await cenario(2);
    const app = express();
    app.use('/api', criarApi(ctx));
    const srv = app.listen(0, '127.0.0.1');
    await new Promise((r) => srv.once('listening', r));
    fechar.push(() => srv.close());
    const u = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/street/perfis/${raul.id}/cargas`;
    const a = await fetch(u);
    const marca = a.headers.get('x-marca')!;
    expect((await a.json())[0].pacotes).toHaveLength(2);
    expect((await fetch(`${u}?tenho=${marca}`)).status).toBe(204);
    const joao = criarPerfil(ctx, { nome: 'João' });
    repassarRota(ctx, { cargaId: carga.id, paraAjudanteId: joao.id, ator: 'G', chave: 'rep' });
    const b = await fetch(`${u}?tenho=${marca}`);
    expect(b.status).toBe(200);
    expect(await b.json()).not.toEqual([]);
  });

  it('21. Street manda a foto, a Esteira mostra, a baixa é dada e a foto volta pela rota do pacote', async () => {
    const { ctx, p, raul, entrega } = await cenario(2);
    const app = express();
    app.use('/api', criarApi(ctx));
    const srv = app.listen(0, '127.0.0.1');
    await new Promise((r) => srv.once('listening', r));
    fechar.push(() => srv.close());
    const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api`;
    const post = (u: string, b: unknown) => fetch(base + u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
    const mandar = (q: string, corpo: Uint8Array, tipo = 'image/jpeg') => fetch(`${base}/street/fotos?${q}`, { method: 'POST', headers: { 'content-type': tipo }, body: corpo as BodyInit });
    const id = p(0).id;

    expect(await (await mandar(`ajudante=${raul.id}&pacotes=${id}&tipos=pacote,local`, jpeg(1))).json()).toMatchObject({ ok: true, aceitos: [], esperando: [id] });
    entrega(0);
    expect((await mandar(`ajudante=${raul.id}&pacotes=${id}&tipos=qualquer`, jpeg(1))).status).toBe(400);
    expect((await mandar(`ajudante=${raul.id}&pacotes=${id}&tipos=pacote`, new TextEncoder().encode('oi'), 'text/plain')).status).toBe(400);
    const r = await (await mandar(`ajudante=${raul.id}&pacotes=${id}&tipos=pacote,local`, jpeg(1))).json();
    expect(r.aceitos).toEqual([id]);

    const e = await (await fetch(`${base}/esteira`)).json();
    expect(e.itens[0]).toMatchObject({ codigo: '888000000000000', situacao: 'PRONTO', fotos: [{ tipos: ['FOTO_PACOTE', 'FOTO_LOCAL'] }] });
    expect(e.arquivo.situacao).toBe('LIGADO');
    const volta = await fetch(`${base}/pacotes/${id}/provas/${r.sha256}`);
    expect(new Uint8Array(await volta.arrayBuffer())).toEqual(jpeg(1));
    expect((await post(`/pacotes/${id}/baixar`, { ator: 'Mãe' })).status).toBe(200);
    expect((await (await fetch(`${base}/esteira`)).json()).baixadosHoje).toBe(1);
    expect((await post(`/pacotes/${p(1).id}/baixar`, { ator: 'Mãe' })).status).toBe(409);
    expect(await (await fetch(`${base}/visita-diaria`)).json()).toEqual({ ok: true, fotos: 'ok' });
    // Diagnóstico: o caminho da imagem devolve o tamanho, e o motivo contado pelo celular fica guardado no HUB.
    const teste = await fetch(`${base}/street/fotos/teste`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: jpeg(5) as BodyInit });
    expect(await teste.json()).toEqual({ bytes: 900 });
    expect((await post('/street/fotos/presa', { ajudanteId: 'x', motivo: 'HUB respondeu 500', quantas: 10 })).status).toBe(200);
    expect(ctx.armazem.configuracoes.ler('fotos.presa.x')).toContain('10 no celular: HUB respondeu 500');
  });
});

describe('o pátio com a baixa andando', () => {
  it('22. dar a baixa não tira a entrega do ajudante: o progresso não volta e a rota pode ser finalizada', async () => {
    const { ctx, raul, carga, completa, p } = await cenario(3);
    for (const i of [0, 1, 2]) await completa(i);
    baixarPacote(ctx, { pacoteId: p(0).id, ator: 'Mãe' });
    baixarPacote(ctx, { pacoteId: p(1).id, ator: 'Mãe' });
    const perfil = detalharPerfil(ctx, raul.id);
    expect([perfil.entregues, perfil.pendentes, perfil.progresso, perfil.carga?.situacao]).toEqual([3, 0, 100, 'CONCLUIDA']);
    expect(perfil.caixasRecebidas[0]).toMatchObject({ entregues: 3, pendentes: 0 });
    expect(perfil.ruasDaCarga[0]).toMatchObject({ entregues: 3, pendentes: 0 });
    expect(baixasDaOperacao(ctx)).toEqual({ esperando: 1, hoje: 2 });
    finalizarRota(ctx, carga.id, 'Hugo');
    expect(ctx.armazem.cargas.eventos(carga.id).at(-1)).toMatchObject({ tipo: 'ROTA_FINALIZADA', dados: { entregues: 3, insucessos: 0 } });
  });

  it('23. a tela aberta o dia todo só recebe a operação de novo quando algo muda', async () => {
    const { ctx, completa, p } = await cenario(2);
    const app = express();
    app.use('/api', criarApi(ctx));
    const srv = app.listen(0, '127.0.0.1');
    await new Promise((r) => srv.once('listening', r));
    fechar.push(() => srv.close());
    const ver = (tenho = '') => fetch(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/api/orquestrador?tenho=${tenho}`);
    const a = await (await ver()).json();
    expect(a.baixas).toEqual({ esperando: 0, hoje: 0 });
    expect((await ver(a.marca)).status).toBe(204);
    await completa(0);
    const b = await (await ver(a.marca)).json();
    expect([b.baixas.esperando, b.perfis[0].entregues]).toEqual([1, 1]);
    baixarPacote(ctx, { pacoteId: p(0).id, ator: 'Mãe' });
    const c = await (await ver(b.marca)).json();
    expect([c.baixas.hoje, c.perfis[0].entregues]).toEqual([1, 1]);
    expect((await ver(c.marca)).status).toBe(204);
  });
});

describe('dia cheio', () => {
  it('200 fotos de dois ajudantes ao mesmo tempo, com reenvio: nenhuma some, nenhuma dobra, cada uma no nome de quem tirou', async () => {
    const { ctx, t, raul, p, entrega, foto } = await cenario(50);
    const lote = Array.from({ length: 50 }, (_, i) => pacote({ tracking_code: `8880000001${String(i).padStart(5, '0')}`, recipient_name: `Vizinha ${i}`, street: 'Rua General Sampaio', number: String(10 + i), cep: '20931350' }, i));
    const r = prepararImportacao(ctx, { arquivo: 'lote2.json', conteudo: documento(lote) });
    if (!r.ok) throw new Error('import');
    confirmarImportacao(ctx, r.loteId, 'Galpão');
    const irmao = criarPerfil(ctx, { nome: 'Gabriel' });
    const cx = ctx.armazem.regioes.listar().find((x) => x.numero === '2')!;
    const carga = atribuirRuas(ctx, { ajudanteId: irmao.id, ruas: [`regiao:${cx.id}`], ator: 'G', chave: 'h2' }).carga;
    iniciarRota(ctx, carga.id, 'G');
    const q = (i: number) => ctx.armazem.pacotes.porChave('jtexpress', `8880000001${String(i).padStart(5, '0')}`)!;
    for (let i = 0; i < 50; i++) {
      entrega(i);
      receberEventosStreet(ctx, {
        schema: 'logiscan.street-eventos/v0', gerado_em: ctx.relogio.agora(), ajudante: { id: irmao.id, nome: irmao.nome },
        eventos: [{ id_evento: `g-${i}`, carga_id: carga.id, codigo: '', tipo: 'ENTREGA_REGISTRADA', hub_pacote_id: q(i).id, ocorrido_em: ctx.relogio.agora(), recebedor: { tipo: 'portaria', detalhes: 'Seu Jorge' } }],
      });
    }
    const dele = (i: number, tipo: TipoDeProva, semente: number) => receberProva(ctx, { pacoteIds: [q(i).id], ajudanteId: irmao.id, tipos: [tipo], conteudo: jpeg(semente), mime: 'image/jpeg' });
    const envios = Array.from({ length: 50 }, (_, i) => [
      foto([i], ['FOTO_PACOTE'], 1000 + i), dele(i, 'FOTO_PACOTE', 3000 + i), foto([i], ['FOTO_LOCAL'], 2000 + i), dele(i, 'FOTO_LOCAL', 4000 + i),
      ...(i % 5 === 0 ? [foto([i], ['FOTO_PACOTE'], 1000 + i)] : []), // a internet caiu na resposta: o celular manda de novo
    ]).flat();
    expect((await Promise.all(envios)).every((x) => x.aceitos.length === 1 && !x.recusados.length)).toBe(true);
    expect(esteira(ctx).fila).toHaveLength(100);
    // Foto de um no nome do outro não passa.
    expect((await receberProva(ctx, { pacoteIds: [q(0).id], ajudanteId: raul.id, tipos: ['FOTO_LOCAL'], conteudo: jpeg(9999), mime: 'image/jpeg' })).recusados).toHaveLength(1);

    let minutos = 0;
    while (t.mensagens.flatMap((m) => m.fotos).length < 200 && minutos < 60) {
      ctx.avancar(1.1);
      minutos++;
      await passoDoArquivo(ctx, { albuns: 10 });
    }
    const chegaram = t.mensagens.flatMap((m) => m.fotos.map((b) => b.toString('hex')));
    expect([chegaram.length, new Set(chegaram).size]).toEqual([200, 200]);
    expect(minutos).toBeLessThanOrEqual(13); // o Telegram aceita umas 18 por minuto
    const legendas = t.mensagens.flatMap((m) => m.legendas).filter(Boolean);
    expect([legendas.filter((l) => l.includes('Raul')).length, legendas.filter((l) => l.includes('Gabriel')).length]).toEqual([50, 50]);
    expect([p(0).confirmacaoEntrega?.status, q(49).confirmacaoEntrega?.status]).toEqual(['COMPLETA', 'COMPLETA']);
  });
});
