/**
 * Entrada do HUB na VERCEL: uma função que recebe todo pedido de /api/* e entrega ao mesmo Express do HUB do PC.
 * O banco é o Postgres do Supabase (POSTGRES_URL). Na Vercel o login é sempre obrigatório (variável VERCEL).
 * A primeira chamada de cada instância abre a conexão, aplica as migrações que faltam e garante a conta master.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import express from 'express';
import { criarArquivoTelegram } from '../infrastructure/arquivoTelegram';
import { criarContextoPg, urlDoPostgres } from '../infrastructure/contexto';
import { criarArmazemDeProvasSupabase } from '../infrastructure/provasSupabase';
import { criarApi } from './app';

let app: express.Express | undefined;

function montar(): express.Express {
  const url = urlDoPostgres();
  if (!url) throw new Error('POSTGRES_URL não está configurada nesta instalação');
  const ctx = criarContextoPg(url);
  // Fotos: esperam a baixa no depósito privado do Supabase (variáveis que a integração já põe na Vercel).
  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
  if (SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY) ctx.provas = criarArmazemDeProvasSupabase(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  ctx.arquivo = criarArquivoTelegram();
  const a = express();
  a.disable('x-powered-by');
  a.use('/api', criarApi(ctx));
  return a;
}

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  try {
    app ??= montar();
  } catch (e) {
    console.error('HUB: falha ao iniciar', e);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ erro: 'INICIALIZACAO', codigo: 'INICIALIZACAO', mensagem: 'o HUB não conseguiu iniciar (veja os logs da Vercel)' }));
    return;
  }
  app(req, res);
}
