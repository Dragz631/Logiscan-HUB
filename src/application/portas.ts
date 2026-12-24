/**
 * PORTAS — o que a aplicação precisa do mundo externo, sem saber COMO é feito.
 * A infraestrutura (SQLite, pasta de provas…) implementa; os testes usam SQLite em memória.
 */
import type { Carga, EventoCarga } from '../domain/carga';
import type { Destino } from '../domain/destinoPacote';
import type { Associacao, EventoRegiao, Regiao } from '../domain/regioes';
import type { EventoPessoa, MemoriaPessoa } from '../domain/caixas';
import type { Conta, EventoConta, Sessao } from '../domain/contas';
import type { Dia } from '../domain/dias';
import type { Evento, TipoEvento } from '../domain/eventos';
import type { DecisaoConflito, ItemPrevia } from '../domain/importacao';
import type { EstadoPacote, Pacote } from '../domain/pacote';

/** Perfil operacional do ajudante. É o perfil — não o aparelho — que recebe cargas. */
export interface Ajudante {
  id: string;
  nome: string;
  ativo: boolean;
  criadoEm: string;
  /** Ex.: "Moto", "Bicicleta", "A pé". Livre, informativo. */
  veiculo: string | null;
  /** Último contato do Street deste perfil com o HUB. null = nunca conectou. */
  streetVistoEm: string | null;
}

export type StatusLote = 'PREVIA' | 'CONFIRMADO' | 'DESCARTADO';

export interface Lote {
  id: string;
  arquivo: string;
  sha256: string;
  schema: string;
  transportadora: string;
  extractor: { nome: string; versao: string };
  geradoEm: string;
  recebidoEm: string;
  status: StatusLote;
  confirmadoEm: string | null;
  confirmadoPor: string | null;
  /** Documento original, íntegro (nada é descartado). */
  documento: unknown;
}

export interface ItemLote extends ItemPrevia {
  loteId: string;
  decisao: DecisaoConflito | null;
  /** Pacote criado/afetado na confirmação. */
  pacoteId: string | null;
}

export interface FiltroPacotes {
  estado?: EstadoPacote;
  responsavelId?: string;
  semResponsavel?: boolean;
  revisaoPendente?: boolean;
  destinoId?: string;
  busca?: string;
  /** Só o que ainda está na operação de hoje (mesma regra de `naOperacao`): o histórico cresce todo dia, isto não. */
  naOperacao?: boolean;
}

export interface RepositorioPacotes {
  porId(id: string): Pacote | undefined;
  porChave(transportadora: string, codigo: string): Pacote | undefined;
  /** Vários de uma vez, na ordem pedida (uma consulta, não uma por pacote). */
  porIds(ids: string[]): Pacote[];
  listar(filtro?: FiltroPacotes): Pacote[];
  /** Grava a projeção. `versaoEsperada` evita sobrescrever uma mudança concorrente. */
  salvar(p: Pacote, versaoEsperada: number | null): void;
  /** Quantos estão num estado desde um instante (a conta do dia, sem trazer os pacotes). */
  contarNoEstadoDesde(estado: EstadoPacote, desde: string): number;
}

export interface RepositorioEventos {
  /** Anexa; se a chave de idempotência já existe, NÃO grava e devolve o evento original. */
  anexar(e: Evento): { gravado: boolean; evento: Evento };
  porChave(chaveIdempotencia: string): Evento | undefined;
  doPacote(pacoteId: string): Evento[];
  /** Eventos destes tipos dos pacotes que ESTÃO num estado, numa consulta só (a Esteira tem centenas). */
  dosPacotesNoEstado(estado: EstadoPacote, tipos: TipoEvento[]): Evento[];
  dosPacotes(ids: string[], tipos: TipoEvento[]): Evento[];
  /** Número do último acontecimento gravado: se não mudou, nada mudou. */
  ultimaSeq(): number;
  pacotesMexidosDesde(seq: number): string[];
}

export interface RepositorioDestinos {
  porId(id: string): Destino | undefined;
  noNumero(ruaChave: string, numeroChave: string): Destino[];
  criar(d: Destino, criadoEm: string): void;
}

export interface RepositorioLotes {
  porId(id: string): Lote | undefined;
  porSha256(sha: string): Lote | undefined;
  listar(): Lote[];
  criar(l: Lote, itens: ItemLote[]): void;
  itens(loteId: string): ItemLote[];
  atualizarItem(item: ItemLote): void;
  atualizarStatus(id: string, status: StatusLote, confirmadoEm: string | null, confirmadoPor: string | null): void;
}

export interface RepositorioAjudantes {
  porId(id: string): Ajudante | undefined;
  listar(): Ajudante[];
  criar(a: Ajudante): void;
  atualizar(a: Ajudante): void;
  marcarStreetVisto(id: string, em: string): void;
}

/** Dias encerrados (histórico, append-only). */
export interface RepositorioDias {
  criar(d: Dia): void;
  listar(): Dia[];
  porId(id: string): Dia | undefined;
  porChave(chave: string): Dia | undefined;
}

/** Onde o ARQUIVO de cada foto está agora (o fato "a foto chegou" vive nos eventos). */
export interface Foto {
  sha256: string;
  mime: string;
  tamanho: number;
  recebidaEm: string;
  noHub: boolean;
  tentativas: number;
  ultimoErro: string | null;
  arquivadaEm: string | null;
  arquivoChat: string | null;
  arquivoMsg: string | null;
  arquivoRef: string | null;
  expiradaEm: string | null;
}
export interface VinculoFoto {
  sha256: string;
  pacoteId: string;
  tipo: string;
}

export interface RepositorioFotos {
  /** Registra o arquivo (ou diz que ele voltou para o HUB) e a que pacote/papel ele serve. */
  registrar(f: { sha256: string; mime: string; tamanho: number; recebidaEm: string }): void;
  vincular(v: VinculoFoto): void;
  porSha(sha256: string): Foto | undefined;
  vinculosDasFotos(shas: string[]): VinculoFoto[];
  fotosDosPacotes(pacoteIds: string[]): (VinculoFoto & { foto: Foto })[];
  /** Esperando ir para o arquivo e que ninguém está mandando agora, da mais antiga para a mais nova. */
  aArquivar(tentandoAntesDe: string, limite: number): Foto[];
  /** Marca que ESTA instância vai mandar. Devolve só as que conseguiu reservar. */
  reservar(shas: string[], em: string, tentandoAntesDe: string): string[];
  arquivada(sha256: string, em: string, onde: { chat: string; msg: string; ref: string }): void;
  falhou(shas: string[], erro: string): void;
  contarArquivadasDesde(em: string): number;
  /** No HUB, já arquivadas, e com TODOS os pacotes baixados antes de `baixadosAntesDe`: podem sair do HUB. */
  podemSairDoHub(baixadosAntesDe: string, limite: number): Foto[];
  saiuDoHub(sha256: string): void;
  arquivadasAntesDe(em: string, limite: number): Foto[];
  expirou(shas: string[], em: string): void;
  resumo(): { noHub: number; bytesNoHub: number; esperandoArquivo: number; comErro: number };
}

export interface RepositorioConfiguracoes {
  ler(chave: string): string | undefined;
  gravar(chave: string, valor: string, em: string, por: string): void;
  apagar(chave: string): void;
}

/** Contas (login), sessões e o histórico das decisões sobre contas (append-only). */
export interface RepositorioContas {
  porId(id: string): Conta | undefined;
  porUsuario(usuario: string): Conta | undefined;
  porAjudante(ajudanteId: string): Conta | undefined;
  listar(): Conta[];
  criar(c: Conta): void;
  atualizar(c: Conta): void;
  criarSessao(s: Sessao): void;
  sessaoPorToken(tokenHash: string): Sessao | undefined;
  sessaoPorRenovar(renovarHash: string): Sessao | undefined;
  revogarSessao(tokenHash: string, em: string): void;
  revogarSessoesDaConta(contaId: string, em: string): void;
  anexarHistorico(e: EventoConta): void;
  historico(contaId: string): EventoConta[];
}

export interface RepositorioCargas {
  porId(id: string): Carga | undefined;
  listar(): Carga[];
  /** Quantas cargas já têm código começando com este prefixo (sequência do dia). */
  contarPorPrefixo(prefixo: string): number;
  criar(c: Carga): void;
  marcarRotaIniciada(id: string, em: string, por: string): void;
  marcarFinalizada(id: string, em: string, por: string): void;
  /** Carga ainda não finalizada do ajudante (no máximo uma). */
  ativaDoAjudante(ajudanteId: string): Carga | undefined;
  /** Muda sempre que a carga ativa do ajudante muda (outra carga, pacote que entrou ou saiu, repasse). Barata de calcular. */
  marcaDaAtiva(ajudanteId: string): string;
  /** Ids das cargas não finalizadas. */
  idsAtivas(): Set<string>;
  adicionarPacotes(cargaId: string, pacoteIds: string[]): void;
  removerPacotes(cargaId: string, pacoteIds: string[]): void;
  anexarEvento(e: EventoCarga): void;
  eventos(cargaId: string): EventoCarga[];
}

/** Memória operacional do HUB: regiões e o mapa rua → região. */
export interface RepositorioRegioes {
  listar(): Regiao[];
  porId(id: string): Regiao | undefined;
  porNome(nome: string): Regiao | undefined;
  criar(r: Regiao): void;
  associacoes(): Map<string, Associacao>;
  associacao(ruaChave: string): Associacao | undefined;
  definir(a: Associacao): void;
  anexarEvento(e: EventoRegiao): void;
  eventos(ruaChave: string): EventoRegiao[];
  /** Nome/número/agrupamento da caixa (catálogo). */
  configurarCaixa(id: string, c: { nome: string; numero: string | null; ordem: number | null; paiId: string | null; repasseUnico: boolean }): void;
  /** Responsável ("A/C") da associação; null apaga. */
  definirResponsavel(id: string, responsavel: string | null): void;
}

/** Memória por PESSOA (nome + rua → caixa). */
export interface RepositorioPessoas {
  todas(): Map<string, MemoriaPessoa>;
  porChave(chave: string): MemoriaPessoa | undefined;
  definir(m: MemoriaPessoa): void;
  anexarEvento(e: EventoPessoa): void;
  eventos(chave: string): EventoPessoa[];
}

/** Tudo que precisa ser gravado junto, numa transação. */
export interface Armazem {
  pacotes: RepositorioPacotes;
  eventos: RepositorioEventos;
  destinos: RepositorioDestinos;
  lotes: RepositorioLotes;
  ajudantes: RepositorioAjudantes;
  cargas: RepositorioCargas;
  regioes: RepositorioRegioes;
  pessoas: RepositorioPessoas;
  dias: RepositorioDias;
  contas: RepositorioContas;
  fotos: RepositorioFotos;
  configuracoes: RepositorioConfiguracoes;
  transacao<T>(fn: () => T): T;
}

/**
 * Onde os arquivos das fotos passam enquanto esperam a baixa: depósito privado do Supabase na nuvem, pasta no PC.
 * Separado do banco. Depois da baixa (e de o arquivo do Telegram confirmar) o HUB apaga daqui.
 */
export interface ArmazemDeProvas {
  guardar(conteudo: Uint8Array, mime: string): Promise<{ sha256: string; tamanho: number }>;
  ler(sha256: string): Promise<Uint8Array | undefined>;
  apagar(sha256: string): Promise<void>;
}

/** O ARQUIVO definitivo das fotos (um grupo do Telegram, por um bot oficial). */
export interface ArquivoDeFotos {
  /** Quem é o bot deste código de acesso (confere o código). */
  identidade(token: string): Promise<{ usuario: string; nome: string }>;
  /** Grupos em que o bot foi visto há pouco (para a pessoa escolher sem digitar número nenhum). */
  gruposRecentes(token: string): Promise<{ id: string; titulo: string }[]>;
  avisar(acesso: AcessoAoArquivo, texto: string): Promise<{ msg: string }>;
  /** Manda de 1 a 10 fotos juntas. Devolve a referência de cada uma, na mesma ordem. */
  mandar(acesso: AcessoAoArquivo, fotos: { bytes: Uint8Array; mime: string; legenda?: string }[]): Promise<{ msg: string; ref: string }[]>;
  buscar(acesso: AcessoAoArquivo, ref: string): Promise<Uint8Array | undefined>;
  apagar(acesso: AcessoAoArquivo, msgs: string[]): Promise<void>;
}
export interface AcessoAoArquivo {
  token: string;
  chat: string;
}

export interface Relogio {
  agora(): string;
}

export interface GeradorId {
  novo(): string;
}

export interface Contexto {
  armazem: Armazem;
  relogio: Relogio;
  ids: GeradorId;
  /** Onde ficam as fotos (pasta do PC). Ausente = este HUB não guarda fotos (ex.: a Vercel, que não tem disco). */
  provas?: ArmazemDeProvas;
  /** Ausente = sem arquivo definitivo (nenhuma foto é apagada). */
  arquivo?: ArquivoDeFotos;
}
