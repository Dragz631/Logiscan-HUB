/**
 * API HTTP do HUB. Camada fina: valida a entrada, chama o caso de uso, devolve JSON.
 * Nenhuma regra de negócio aqui.
 */
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  criarCarga,
  detalharCarga,
  exportarCarga,
  iniciarRota,
  listarCargas,
  pacotesParaCarga,
  receberRetornoStreet,
} from '../application/cargas';
import { detalharPacote, listarPacotes, resumoInventario } from '../application/consultas';
import { ErroAplicacao } from '../application/erros';
import {
  confirmarImportacao,
  decidirConflito,
  descartarLote,
  listarLotes,
  prepararImportacao,
  verLote,
} from '../application/importacao';
import { confirmarDestino, entregarAoAjudante, listarAjudantes } from '../application/operacao';
import {
  atribuirRuas,
  baixasDaOperacao,
  confirmarRepasses,
  criarPerfil,
  detalharPerfil,
  editarPerfil,
  finalizarRota,
  listarPerfis,
  listarRuas,
  listarUnidades,
  marcaDaOperacao,
  removerRuaDaCarga,
} from '../application/orquestracao';
import { criarRegiao, definirRegiao, listarRegioes, mapaDeRegioes } from '../application/regioes';
import { apagarDesenho, batizarVia, desenharRua, desmarcarCasa, guardarArea, marcarCasa, responderCep, tirarLugar, tirarTrecho, visaoDoMapa } from '../application/mapa';
import { definirResponsavelDaAssociacao, listasDasAssociacoes } from '../application/associacoes';
import { fechamentoDaCarga, relatorioDoDia } from '../application/fechamento';
import { ErroDoArquivo, escolherGrupo, gruposDoBot, lerFoto, ligarBot, passoDoArquivo, situacaoDoArquivo } from '../application/arquivo';
import { baixarPacote, desfazerBaixa, esteira, separarDaEsteira } from '../application/esteira';
import { conferirDeposito, provasDoPacote } from '../application/provas';
import { classificarPacote, classificarRua, pacotesDaCaixa, visaoTriagem } from '../application/triagem';
import { detalharDia, encerrarDia, listarDias, previaNovoDia } from '../application/novoDia';
import { pendenciasDaRota, repassarRota } from '../application/repasseRota';
import { aprovarConta, autenticar, listarContas, novoPin, recusarConta } from '../application/contas';
import { loginObrigatorio, exigirAdmin, exigirMaster, lerToken, soMaster } from './autenticacao';
import { criarRotasStreet } from './street';
import type { Contexto } from '../application/portas';
import { ErroDominio } from '../domain/eventos';
import { ESTADOS } from '../domain/pacote';

const ator = z.string().trim().min(1, 'informe quem está operando');

const Esquemas = {
  papelDaConta: z.object({
    como: z.enum(['AJUDANTE', 'ADMIN', 'ADMIN_AJUDANTE']),
    ajudanteId: z.string().nullish().transform((v) => v ?? undefined),
    criarPerfilNovo: z.boolean().optional(),
  }),
  importar: z.object({ arquivo: z.string().min(1), conteudo: z.string().min(1) }),
  decisao: z.object({ decisao: z.enum(['manter_atual', 'aceitar_novo']) }),
  confirmar: z.object({ ator }),
  ajudante: z.object({ nome: z.string() }),
  entregar: z.object({ pacoteIds: z.array(z.string()).min(1), ajudanteId: z.string(), ator, chave: z.string().min(1) }),
  destino: z.object({ destinoId: z.string().nullable(), ator, chave: z.string().min(1) }),
  carga: z.object({ ajudanteId: z.string().min(1), pacoteIds: z.array(z.string()).min(1), ator }),
  perfil: z.object({
    nome: z.string(),
    veiculo: z.string().nullable().optional(),
    ativo: z.boolean().optional(),
  }),
  repasses: z.object({
    repasses: z.array(z.object({ ajudanteId: z.string().min(1), ruas: z.array(z.string()) })).min(1),
    ator,
    chave: z.string().min(1),
  }),
  atribuir: z.object({ ajudanteId: z.string().min(1), ruas: z.array(z.string()).min(1), ator, chave: z.string().min(1) }),
  regiao: z.object({ nome: z.string(), ator, repasseUnico: z.boolean().optional() }),
  definirRegiao: z.object({
    rua: z.string().min(1),
    regiaoId: z.string().nullable(),
    ator,
    substituir: z.boolean().optional(),
    prioridade: z.number().int().positive().nullable().optional(),
  }),
  area: z.object({
    regiaoId: z.string().min(1), ator,
    pontos: z.array(z.tuple([z.number(), z.number()])).max(600).nullable(),
    ruas: z.array(z.object({ nome: z.string().min(1).max(120), de: z.number().int().positive().optional(), ate: z.number().int().positive().optional(), trocar: z.boolean().optional(), tambem: z.boolean().optional() })).max(300),
  }),
  via: z.object({ via: z.string().regex(/^\d{1,15}$/), nome: z.string().max(120), ator }),
  ruaDesenhada: z.object({ nome: z.string().max(120), pontos: z.array(z.tuple([z.number(), z.number()])).min(2).max(200), ator }),
  casa: z.object({ ruaNome: z.string().max(120), numero: z.string().max(20), tipo: z.enum(['dificil', 'reclamou']), nota: z.string().max(300), ponto: z.tuple([z.number(), z.number()]), ator }),
  soAtor: z.object({ ator }),
  novoDia: z.object({
    ator,
    chave: z.string().min(1),
    historico: z.boolean(),
    destinos: z.record(z.string(), z.enum(['amanha', 'galpao'])),
    destinoSemResponsavel: z.enum(['amanha', 'galpao']).optional(),
  }),
  repassarRota: z.object({
    paraAjudanteId: z.string().min(1),
    caixas: z.array(z.string()).optional(),
    ator,
    chave: z.string().min(1),
    motivo: z.string().optional(),
  }),
  baixar: z.object({ ator, semProva: z.boolean().optional() }),
  separar: z.object({ ator, motivo: z.string().trim().min(1).max(200) }),
  bot: z.object({ ator, token: z.string().min(1).max(200) }),
  grupo: z.object({ ator, id: z.string().min(1), titulo: z.string().min(1).max(200) }),
  responsavelAssociacao: z.object({ responsavel: z.string() }),
  triagemRua: z.object({ rua: z.string().min(1), caixaId: z.string().min(1), ator, substituir: z.boolean().optional() }),
  triagemCep: z.object({ rua: z.string().min(1), cep: z.string().min(8), caixaId: z.string().min(1), ator }),
  triagemPacote: z.object({
    pacoteId: z.string().min(1), caixaId: z.string().min(1), ator, substituir: z.boolean().optional(), motivo: z.string().optional(),
  }),
  removerRua: z.object({ rua: z.string().min(1), ator, paraAjudanteId: z.string().optional() }),
  filtro: z.object({
    estado: z.enum(ESTADOS).optional(),
    responsavelId: z.string().optional(),
    semResponsavel: z.literal('1').optional(),
    revisaoPendente: z.literal('1').optional(),
    destinoId: z.string().optional(),
    busca: z.string().optional(),
  }),
};

function corpo<T>(esquema: z.ZodType<T>, valor: unknown): T {
  const r = esquema.safeParse(valor);
  if (!r.success) throw new ErroAplicacao('ENTRADA_INVALIDA', r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
  return r.data;
}

export function criarApi(ctx: Contexto): express.Router {
  const api = express.Router();
  api.use(express.json({ limit: '25mb' }));

  // Transporte direto HUB ↔ Street (o arquivo continua como fallback)
  api.use('/street', criarRotasStreet(ctx));

  /** Quem está logado (a tela do HUB pergunta ao abrir). Sem login obrigatório (HUB local): semLogin. */
  api.get('/eu', (req, res) => {
    if (!loginObrigatorio()) return res.json({ semLogin: true });
    const conta = autenticar(ctx, lerToken(req));
    res.json({ semLogin: false, perfil: { id: conta.ajudanteId, nome: conta.nome, papel: conta.papel, master: conta.master } });
  });

  /**
   * Visita diária (cron da Vercel): mantém o banco grátis acordado, termina de mandar as fotos e apaga as que passaram
   * do prazo. Aberta de propósito: não devolve dado nenhum e repetir não faz mal.
   */
  api.get('/visita-diaria', async (_req, res) => {
    ctx.armazem.fotos.resumo();
    await passoDoArquivo(ctx, { albuns: 2, faxina: true }).catch(() => undefined);
    // Guarda e apaga uma imagem mínima: assim se sabe que o depósito das fotos funciona sem esperar um ajudante reclamar.
    const fotos = await conferirDeposito(ctx).then(() => 'ok', (e: Error) => e.message);
    res.json({ ok: true, fotos });
  });

  // Daqui para baixo, com login obrigatório: só conta APROVADA com papel ADMIN. Sem isso, nada responde.
  api.use(exigirAdmin(ctx));

  // ---- Contas (só a master) ----
  api.get('/contas', exigirMaster(ctx), (_req, res) => {
    res.json(listarContas(ctx, res.locals.conta));
  });
  api.post('/contas/:id/aprovar', exigirMaster(ctx), (req, res) => {
    const b = corpo(Esquemas.papelDaConta, req.body);
    res.json(aprovarConta(ctx, res.locals.conta, { contaId: req.params.id as string, como: b.como, ajudanteId: b.ajudanteId, criarPerfilNovo: b.criarPerfilNovo }));
  });
  api.post('/contas/:id/recusar', exigirMaster(ctx), (req, res) => {
    res.json(recusarConta(ctx, res.locals.conta, req.params.id as string));
  });

  /** PIN novo para quem esqueceu: aparece uma vez, para a master mandar à pessoa. */
  api.post('/contas/:id/novo-pin', exigirMaster(ctx), (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(novoPin(ctx, res.locals.conta, req.params.id as string));
  });

  // ---- Orquestrador ----
  /** A tela da operação fica aberta o dia todo: com a marca que ela já tem, "nada mudou" custa quase nada (204). */
  api.get('/orquestrador', (req, res) => {
    const marca = marcaDaOperacao(ctx);
    if (req.query.tenho === marca) return void res.status(204).end();
    const ruas = listarRuas(ctx);
    // pacotes ainda SEM CAIXA: esperam a revisão do Hugo na triagem (não vão para ajudante)
    const semCaixa = ruas.filter((r) => r.chave.startsWith('sem:'));
    res.json({
      marca,
      baixas: baixasDaOperacao(ctx),
      ruas,
      unidades: listarUnidades(ctx),
      perfis: listarPerfis(ctx),
      regioes: listarRegioes(ctx),
      aguardandoRevisao: { pacotes: semCaixa.reduce((n, r) => n + r.disponiveis, 0), ruas: semCaixa.filter((r) => r.disponiveis > 0).length },
    });
  });

  api.post('/regioes', (req, res) => {
    const b = corpo(Esquemas.regiao, req.body);
    res.status(201).json(criarRegiao(ctx, b.nome, b.ator, !!b.repasseUnico));
  });

  /** Mapa operacional: regiões e os logradouros ensinados a cada uma. */
  api.get('/regioes', (_req, res) => {
    res.json(mapaDeRegioes(ctx));
  });

  /** MAPA: áreas, ruas desenhadas e o que os pacotes já contaram de cada rua. */
  api.get('/mapa', (_req, res) => {
    res.json(visaoDoMapa(ctx));
  });
  api.post('/mapa/area', (req, res) => {
    res.json(guardarArea(ctx, corpo(Esquemas.area, req.body)));
  });
  api.post('/mapa/via', (req, res) => {
    const b = corpo(Esquemas.via, req.body);
    batizarVia(ctx, b.via, b.nome, b.ator);
    res.json({ ok: true });
  });
  api.post('/mapa/rua', (req, res) => {
    const b = corpo(Esquemas.ruaDesenhada, req.body);
    res.status(201).json({ id: desenharRua(ctx, b.nome, b.pontos, b.ator) });
  });
  api.post('/mapa/rua/:id/apagar', (req, res) => {
    apagarDesenho(ctx, req.params.id as string, corpo(Esquemas.soAtor, req.body).ator);
    res.json({ ok: true });
  });
  api.post('/mapa/casa', (req, res) => {
    const { ator: quem, ...casa } = corpo(Esquemas.casa, req.body);
    res.status(201).json({ id: marcarCasa(ctx, casa, quem) });
  });
  api.post('/mapa/casa/:id/apagar', (req, res) => {
    desmarcarCasa(ctx, req.params.id as string, corpo(Esquemas.soAtor, req.body).ator);
    res.json({ ok: true });
  });
  api.post('/mapa/trecho/:id/apagar', (req, res) => {
    tirarTrecho(ctx, req.params.id as string, corpo(Esquemas.soAtor, req.body).ator);
    res.json({ ok: true });
  });

  api.post('/mapa/lugar/:id/apagar', (req, res) => {
    tirarLugar(ctx, req.params.id as string, corpo(Esquemas.soAtor, req.body).ator);
    res.json({ ok: true });
  });

  /** Decide a região de uma rua. Conflito com decisão anterior volta { ok: false, conflito } para revisão. */
  api.post('/regioes/definir', (req, res) => {
    res.json(definirRegiao(ctx, corpo(Esquemas.definirRegiao, req.body)));
  });

  /** Confirma o plano de repasses da tela (várias ruas → vários ajudantes), tudo ou nada. */
  api.post('/orquestrador/repasses', (req, res) => {
    res.json(confirmarRepasses(ctx, corpo(Esquemas.repasses, req.body)));
  });

  /** TRIAGEM: a mesa das caixas — o que já está em caixa e o que espera a revisão do Hugo. */
  /** ASSOCIAÇÕES: a lista de pessoas e pacotes de cada uma (para mandar às mulheres) e o responsável ("A/C"). */
  api.get('/associacoes', (_req, res) => {
    res.json(listasDasAssociacoes(ctx));
  });
  api.put('/associacoes/:caixaId/responsavel', (req, res) => {
    const b = corpo(Esquemas.responsavelAssociacao, req.body);
    res.json({ responsavel: definirResponsavelDaAssociacao(ctx, req.params.caixaId as string, b.responsavel) });
  });

  api.get('/triagem', (_req, res) => {
    res.json(visaoTriagem(ctx));
  });
  api.get('/triagem/caixas/:id', (req, res) => {
    res.json(pacotesDaCaixa(ctx, req.params.id));
  });
  /** "Esta rua vai nesta caixa" (memória da rua). Conflito volta { ok: false, conflito }. */
  api.post('/triagem/rua', (req, res) => {
    res.json(classificarRua(ctx, corpo(Esquemas.triagemRua, req.body)));
  });
  /** "Esta rua com este CEP é nesta caixa": resolve todos os pacotes assim, hoje e nos próximos dias. */
  api.post('/triagem/cep', (req, res) => {
    const b = corpo(Esquemas.triagemCep, req.body);
    responderCep(ctx, { rua: b.rua, cep: b.cep, regiaoId: b.caixaId, ator: b.ator });
    res.json({ ok: true });
  });
  /** "Este pacote/pessoa vai nesta caixa" (exceção da pessoa). Conflito volta { ok: false, conflito }. */
  api.post('/triagem/pacote', (req, res) => {
    res.json(classificarPacote(ctx, corpo(Esquemas.triagemPacote, req.body)));
  });

  api.post('/orquestrador/atribuir', (req, res) => {
    res.json(atribuirRuas(ctx, corpo(Esquemas.atribuir, req.body)));
  });

  api.get('/perfis/:id', (req, res) => {
    res.json(detalharPerfil(ctx, req.params.id));
  });

  api.post('/cargas/:id/remover-rua', (req, res) => {
    res.json(removerRuaDaCarga(ctx, { cargaId: req.params.id, ...corpo(Esquemas.removerRua, req.body) }));
  });

  api.post('/cargas/:id/finalizar', (req, res) => {
    res.json(finalizarRota(ctx, req.params.id, corpo(Esquemas.confirmar, req.body).ator));
  });

  api.get('/resumo', (_req, res) => {
    res.json(resumoInventario(ctx));
  });

  api.get('/pacotes', (req, res) => {
    const f = corpo(Esquemas.filtro, req.query);
    res.json(
      listarPacotes(ctx, {
        estado: f.estado,
        responsavelId: f.responsavelId,
        semResponsavel: f.semResponsavel === '1',
        revisaoPendente: f.revisaoPendente === '1',
        destinoId: f.destinoId,
        busca: f.busca,
      }),
    );
  });

  api.get('/pacotes/:id', (req, res) => {
    res.json(detalharPacote(ctx, req.params.id));
  });

  // Fotos da entrega (só admin; o arquivo só sai se o HUB tem o evento dela).
  api.get('/pacotes/:id/provas', (req, res) => {
    res.json(provasDoPacote(ctx, req.params.id));
  });
  api.get('/pacotes/:id/provas/:sha256', async (req, res) => {
    const foto = await lerFoto(ctx, req.params.id, req.params.sha256);
    if (!foto) return res.status(404).json({ erro: 'PROVA_INEXISTENTE', codigo: 'PROVA_INEXISTENTE', mensagem: 'esta foto não está mais guardada' });
    res.setHeader('Content-Type', foto.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=86400, immutable'); // o nome é o hash do conteúdo: nunca muda
    res.send(Buffer.from(foto.bytes));
  });

  // ---- Esteira de baixas ----
  /** A fila. Cada visita também empurra o arquivo das fotos um pouco (não há programa ligado o tempo todo). */
  api.get('/esteira', (req, res) => {
    const desde = Number(req.query.desde);
    res.json({ ...esteira(ctx, req.query.desde !== undefined && Number.isInteger(desde) ? desde : undefined), arquivo: situacaoDoArquivo(ctx) });
  });
  api.post('/pacotes/:id/baixar', (req, res) => {
    const b = corpo(Esquemas.baixar, req.body);
    res.json(baixarPacote(ctx, { pacoteId: req.params.id as string, ...b }));
  });
  api.post('/pacotes/:id/desfazer-baixa', (req, res) => {
    res.json(desfazerBaixa(ctx, { pacoteId: req.params.id as string, ator: corpo(Esquemas.confirmar, req.body).ator }));
  });
  api.post('/pacotes/:id/separar', (req, res) => {
    separarDaEsteira(ctx, { pacoteId: req.params.id as string, ...corpo(Esquemas.separar, req.body) });
    res.json({ ok: true });
  });

  // ---- Arquivo das fotos (Telegram) ----
  api.get('/arquivo', (_req, res) => {
    res.json(situacaoDoArquivo(ctx));
  });
  api.post('/arquivo/passo', async (_req, res) => {
    res.json({ ...(await passoDoArquivo(ctx, { albuns: 2 })), arquivo: situacaoDoArquivo(ctx) });
  });
  api.post('/arquivo/bot', soMaster(ctx), async (req, res) => {
    res.json(await ligarBot(ctx, corpo(Esquemas.bot, req.body)));
  });
  api.get('/arquivo/grupos', soMaster(ctx), async (_req, res) => {
    res.json(await gruposDoBot(ctx));
  });
  api.post('/arquivo/grupo', soMaster(ctx), async (req, res) => {
    await escolherGrupo(ctx, corpo(Esquemas.grupo, req.body));
    res.json(situacaoDoArquivo(ctx));
  });

  api.post('/pacotes/entregar', (req, res) => {
    res.json(entregarAoAjudante(ctx, corpo(Esquemas.entregar, req.body)));
  });

  api.post('/pacotes/:id/destino', (req, res) => {
    const b = corpo(Esquemas.destino, req.body);
    confirmarDestino(ctx, { pacoteId: req.params.id, ...b });
    res.json(detalharPacote(ctx, req.params.id));
  });

  api.get('/ajudantes', (_req, res) => {
    res.json(listarAjudantes(ctx));
  });

  api.post('/ajudantes', (req, res) => {
    res.status(201).json(criarPerfil(ctx, corpo(Esquemas.perfil, req.body)));
  });

  api.put('/ajudantes/:id', (req, res) => {
    res.json(editarPerfil(ctx, req.params.id, corpo(Esquemas.perfil, req.body)));
  });

  api.get('/importacoes', (_req, res) => {
    res.json(listarLotes(ctx));
  });

  api.post('/importacoes', (req, res) => {
    const r = prepararImportacao(ctx, corpo(Esquemas.importar, req.body));
    res.status(r.ok ? 200 : 422).json(r);
  });

  api.get('/importacoes/:id', (req, res) => {
    res.json(verLote(ctx, req.params.id));
  });

  api.post('/importacoes/:id/itens/:indice/decisao', (req, res) => {
    decidirConflito(ctx, req.params.id, Number(req.params.indice), corpo(Esquemas.decisao, req.body).decisao);
    res.json(verLote(ctx, req.params.id));
  });

  api.post('/importacoes/:id/confirmar', (req, res) => {
    res.json(confirmarImportacao(ctx, req.params.id, corpo(Esquemas.confirmar, req.body).ator));
  });

  api.post('/importacoes/:id/descartar', (req, res) => {
    descartarLote(ctx, req.params.id);
    res.json(verLote(ctx, req.params.id));
  });

  api.get('/ajudantes/:id/prontos-para-carga', (req, res) => {
    res.json(pacotesParaCarga(ctx, req.params.id));
  });

  api.get('/cargas', (_req, res) => {
    res.json(listarCargas(ctx));
  });

  api.post('/cargas', (req, res) => {
    res.status(201).json(criarCarga(ctx, corpo(Esquemas.carga, req.body)));
  });

  api.get('/cargas/:id', (req, res) => {
    res.json(detalharCarga(ctx, req.params.id));
  });

  /** NOVO DIA: o que vai ser fechado (só leitura) e o fechamento (tudo ou nada, idempotente pela chave). */
  api.get('/novo-dia/previa', (_req, res) => {
    res.json(previaNovoDia(ctx));
  });
  api.post('/novo-dia', (req, res) => {
    res.json(encerrarDia(ctx, corpo(Esquemas.novoDia, req.body)));
  });
  api.get('/dias', (_req, res) => {
    res.json(listarDias(ctx));
  });
  /** FECHAMENTO: o resumo de uma rota (entregues, o que ficou, prova de cada entrega) e o relatório do dia. */
  api.get('/cargas/:id/fechamento', (req, res) => {
    res.json(fechamentoDaCarga(ctx, req.params.id as string));
  });
  api.get('/dias/:id/relatorio', (req, res) => {
    res.json(relatorioDoDia(ctx, req.params.id as string));
  });
  api.get('/dias/:id', (req, res) => {
    res.json(detalharDia(ctx, req.params.id));
  });

  /** REPASSE NA HORA: a rota em andamento passa para outro ajudante ativo (carga nova, eventos próprios). */
  api.get('/cargas/:id/pendencias-da-rota', (req, res) => {
    res.json(pendenciasDaRota(ctx, req.params.id));
  });
  api.post('/cargas/:id/repassar-rota', (req, res) => {
    res.json(repassarRota(ctx, { cargaId: req.params.id, ...corpo(Esquemas.repassarRota, req.body) }));
  });

  /** Ação explícita do operador: a carga montada sai para a rua. */
  api.post('/cargas/:id/iniciar-rota', (req, res) => {
    res.json(iniciarRota(ctx, req.params.id, corpo(Esquemas.confirmar, req.body).ator));
  });

  /** Gera o documento logiscan.carga/v0 (e registra a exportação no histórico da carga). */
  api.post('/cargas/:id/exportar', (req, res) => {
    res.json(exportarCarga(ctx, req.params.id, corpo(Esquemas.confirmar, req.body).ator));
  });

  /** Recebe o arquivo logiscan.street-eventos/v0 devolvido pelo Street. */
  api.post('/retornos-street', (req, res) => {
    const r = receberRetornoStreet(ctx, corpo(Esquemas.importar, req.body));
    res.status(r.ok ? 200 : 422).json(r);
  });

  api.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    // Erros do próprio corpo HTTP (antes de qualquer regra): não são erro de contrato nem erro interno.
    const tipoCorpo = (err as { type?: string } | null)?.type;
    if (tipoCorpo === 'entity.too.large') {
      return res.status(413).json({ erro: 'ARQUIVO_GRANDE_DEMAIS', codigo: 'ARQUIVO_GRANDE_DEMAIS', mensagem: 'o arquivo passa do limite de 25 MB aceito pelo HUB' });
    }
    if (tipoCorpo === 'entity.parse.failed') {
      return res.status(400).json({ erro: 'CORPO_INVALIDO', codigo: 'CORPO_INVALIDO', mensagem: 'o pedido chegou corrompido (JSON do corpo inválido)' });
    }
    if (err instanceof ErroAplicacao) return res.status(err.status).json({ erro: err.codigo, codigo: err.codigo, mensagem: err.message, ...err.extra });
    if (err instanceof ErroDoArquivo) return res.status(409).json({ erro: 'ARQUIVO', codigo: 'ARQUIVO', mensagem: err.message });
    if (err instanceof ErroDominio) return res.status(409).json({ erro: err.codigo, codigo: err.codigo, mensagem: err.message });
    if (err instanceof z.ZodError) {
      return res.status(400).json({ erro: 'ENTRADA_INVALIDA', codigo: 'ENTRADA_INVALIDA', mensagem: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
    }
    console.error(err);
    return res.status(500).json({ erro: 'INTERNO', codigo: 'INTERNO', mensagem: 'erro inesperado no HUB (veja o terminal)' });
  });

  return api;
}
