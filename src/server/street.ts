/**
 * Rotas do TRANSPORTE HTTP HUB ↔ Street (/api/street/*) e das CONTAS (criar conta, entrar, renovar, sair).
 *
 * Públicas (sem token): criar conta, entrar, renovar, primeiro acesso.
 * Com login obrigatório (Vercel): o resto só responde ao ajudante dono do perfil (ver `autenticacao.ts`).
 * CORS: origens locais (localhost / 127.0.0.1 / rede 192.168.x / 10.x), o Street da Vercel e as extras de HUB_ORIGENS.
 */
import express from 'express';
import { z } from 'zod';
import { criarConta, definirPrimeiroPin, entrar, renovar, sair } from '../application/contas';
import type { Contexto } from '../application/portas';
import { passoDoArquivo } from '../application/arquivo';
import { consultarEtiqueta, registrarEtiqueta } from '../application/etiqueta';
import { TRANSPORTADORAS } from '../domain/transportadora';
import { TIPOS_DE_FOTO, TAMANHO_MAXIMO_DA_FOTO, receberProva } from '../application/provas';
import type { TipoDeProva } from '../domain/eventos';
import { cargasDoPerfil, confirmarRecebimento, perfisParaStreet, receberEventosStreet, registrarVisto } from '../application/transporteStreet';
import { exigirAjudanteDoPerfil, exigirLogin, lerToken } from './autenticacao';

const ORIGEM_LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)(:\d+)?$/;
const ORIGENS_FIXAS = ['https://safa-sanha.vercel.app'];

function origemPermitida(origem: string): boolean {
  if (ORIGEM_LOCAL.test(origem) || ORIGENS_FIXAS.includes(origem)) return true;
  return (process.env.HUB_ORIGENS ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean)
    .includes(origem);
}

const CriarConta = z.object({
  nome: z.string(),
  usuario: z.string(),
  pin: z.string(),
  telefone: z.string().nullish(),
  veiculo: z.string().nullish(),
});
const Entrar = z.object({ usuario: z.string(), pin: z.string() });
const Renovar = z.object({ renovar: z.string() });
const PrimeiroAcesso = z.object({ usuario: z.string(), codigo: z.string(), pin: z.string() });

const TIPO_DA_FOTO: Record<string, TipoDeProva> = { pacote: 'FOTO_PACOTE', local: 'FOTO_LOCAL', entrada: 'FOTO_ENTRADA' };
const lista = (v: unknown): string[] => (typeof v === 'string' ? v.split(',').map((x) => x.trim()).filter(Boolean) : []);

export function criarRotasStreet(ctx: Contexto): express.Router {
  const r = express.Router();

  r.use((req, res, next) => {
    const origem = req.headers.origin;
    if (origem && origemPermitida(origem)) {
      res.setHeader('Access-Control-Allow-Origin', origem);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });

  // ---- Contas (públicas) ----
  r.post('/contas', (req, res) => {
    res.status(201).json(criarConta(ctx, CriarConta.parse(req.body)));
  });
  r.post('/login', (req, res) => {
    res.json(entrar(ctx, Entrar.parse(req.body)));
  });
  r.post('/renovar', (req, res) => {
    res.json(renovar(ctx, Renovar.parse(req.body)));
  });
  r.post('/primeiro-acesso', (req, res) => {
    definirPrimeiroPin(ctx, PrimeiroAcesso.parse(req.body));
    res.json({ ok: true });
  });
  r.post('/sair', (req, res) => {
    const token = lerToken(req);
    if (token) sair(ctx, token);
    res.json({ ok: true });
  });

  // ---- Transporte HUB ↔ Street ----
  r.get('/perfis', exigirLogin(ctx), (_req, res) => {
    res.json(perfisParaStreet(ctx));
  });

  r.get('/perfis/:id/cargas', exigirAjudanteDoPerfil(ctx, (req) => req.params.id as string), (req, res) => {
    // O Street pergunta a cada 15 s. Se ele já tem a carga como ela está agora, a resposta é vazia (e não gasta internet dele).
    const id = req.params.id as string;
    const marca = ctx.armazem.cargas.marcaDaAtiva(id);
    if (req.query.tenho === marca) {
      registrarVisto(ctx, id);
      return res.sendStatus(204);
    }
    res.setHeader('Access-Control-Expose-Headers', 'X-Marca');
    res.setHeader('X-Marca', marca);
    res.json(cargasDoPerfil(ctx, id));
  });

  const Recebida = z.object({ ajudanteId: z.string().min(1), quantidade: z.number().int().nonnegative() });
  r.post(
    '/cargas/:id/recebida',
    exigirAjudanteDoPerfil(ctx, (req) => (typeof req.body?.ajudanteId === 'string' ? req.body.ajudanteId : undefined)),
    (req, res) => {
      const b = Recebida.parse(req.body);
      res.json(confirmarRecebimento(ctx, { cargaId: req.params.id as string, ...b }));
    },
  );

  r.post(
    '/eventos',
    exigirAjudanteDoPerfil(ctx, (req) => (typeof req.body?.ajudante?.id === 'string' ? req.body.ajudante.id : undefined)),
    (req, res) => {
      const resultado = receberEventosStreet(ctx, req.body);
      res.status(resultado.ok ? 200 : 422).json(resultado);
    },
  );

  /** ETIQUETA fotografada: primeiro pergunta se o HUB já conhece o código; depois põe o pacote na rota de quem fotografou. */
  const Codigo = z.object({ ajudanteId: z.string().min(1), transportadora: z.enum(TRANSPORTADORAS), codigo: z.string().min(1).max(60) });
  const texto = z.string().max(200).optional();
  const Etiqueta = Codigo.extend({ dados: z.object({ destinatario: texto, rua: texto, numero: texto, complemento: texto, bairro: texto, cep: texto }).default({}) });
  const doPerfil = exigirAjudanteDoPerfil(ctx, (req) => (typeof req.body?.ajudanteId === 'string' ? req.body.ajudanteId : undefined));
  r.post('/etiquetas/consulta', doPerfil, (req, res) => {
    res.json(consultarEtiqueta(ctx, Codigo.parse(req.body)));
  });
  r.post('/etiquetas', doPerfil, (req, res) => {
    res.json(registrarEtiqueta(ctx, Etiqueta.parse(req.body)));
  });

  /**
   * FOTO da entrega: o corpo do pedido é a imagem em si (sem JSON nem base64, que é ~33% maior). O resto vai na URL:
   * `?ajudante=<id>&pacotes=<id,id…>&tipos=<pacote|local|entrada, …>[&tirada_em=<ISO>]`. Uma foto pode valer para o lote
   * inteiro e para dois papéis. A resposta diz, pacote por pacote, o que foi aceito, o que ainda espera e o que não serve.
   */
  r.post(
    '/fotos',
    exigirAjudanteDoPerfil(ctx, (req) => lista(req.query.ajudante)[0]),
    express.raw({ type: [...TIPOS_DE_FOTO], limit: TAMANHO_MAXIMO_DA_FOTO }),
    async (req, res) => {
      const ajudanteId = lista(req.query.ajudante)[0] ?? '';
      const resultado = await receberProva(ctx, {
        pacoteIds: lista(req.query.pacotes),
        ajudanteId,
        tipos: lista(req.query.tipos).map((t) => TIPO_DA_FOTO[t] ?? (t as TipoDeProva)),
        conteudo: Buffer.isBuffer(req.body) ? new Uint8Array(req.body) : new Uint8Array(0),
        mime: String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase(),
        tiradaEm: lista(req.query.tirada_em)[0],
      }).catch((e: Error) => {
        anotarFotoPresa(ctx, ajudanteId, `HUB: ${e.message}`);
        throw e;
      });
      // Aproveita a visita para mandar algo ao arquivo. Falhar aqui não é problema do ajudante: a foto já está no HUB.
      await passoDoArquivo(ctx).catch(() => undefined);
      res.json({ ok: true, ...resultado });
    },
  );

  /** O Street conta por que as fotos não estão indo: o defeito aparece aqui, e não só na tela do ajudante. */
  const Presa = z.object({ ajudanteId: z.string().min(1), motivo: z.string().max(400), quantas: z.number().int().nonnegative() });
  r.post('/fotos/presa', doPerfil, (req, res) => {
    const b = Presa.parse(req.body);
    anotarFotoPresa(ctx, b.ajudanteId, `${b.quantas} no celular: ${b.motivo}`);
    res.json({ ok: true });
  });

  /** Confere só o caminho da imagem até o HUB: devolve quantos bytes chegaram e não guarda nada. */
  r.post('/fotos/teste', express.raw({ type: [...TIPOS_DE_FOTO], limit: TAMANHO_MAXIMO_DA_FOTO }), (req, res) => {
    res.json({ bytes: Buffer.isBuffer(req.body) ? req.body.byteLength : 0 });
  });

  return r;
}

/** Só o último motivo de cada ajudante, com a hora. */
function anotarFotoPresa(ctx: Contexto, ajudanteId: string, motivo: string): void {
  const em = ctx.relogio.agora();
  ctx.armazem.configuracoes.gravar(`fotos.presa.${ajudanteId}`, JSON.stringify({ em, motivo: motivo.slice(0, 500) }), em, ajudanteId);
}
