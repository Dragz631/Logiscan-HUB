/**
 * O PÁTIO — a tela da operação. As caixas esperam na prateleira; cada ajudante é uma pista; a pilha dele anda conforme entrega
 * e diminui; no alto, a esteira do dia mostra todos os pacotes, do galpão até a baixa.
 *
 * Fluxo: tocar nas caixas → "Entregar" na pista do ajudante → carga montada → INICIAR ROTA → o Street dele recebe sozinho.
 * A rua vai sempre INTEIRA. Sem capacidade/"lotado". Nenhuma regra de negócio aqui: a tela mostra e chama a API.
 */
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ResumoPerfil, UnidadeRepasse } from '../../application/orquestracao';
import { api } from '../api';
import { useOperador } from '../contexto';
import { dataHora, diaCurto, streetVisto } from '../formato';
import { RepassarRota } from './RepassarRota';
import { Icone } from './Icone';
import { Aviso } from './comum';
import './patio.css';

export const ROTULO_ESTADO_RUA = { DISPONIVEL: 'Disponível', ATRIBUIDA: 'Atribuída', EM_ROTA: 'Em rota', CONCLUIDA: 'Concluída' } as const;
export const ROTULO_SITUACAO_PERFIL = { MONTADA: 'Carga montada', EM_ROTA: 'Em rota', CONCLUIDA: 'Rota concluída' } as const;

/** Barra de PROGRESSO (feitos / total). Não é capacidade. */
export function BarraProgresso({ feitos, total }: { feitos: number; total: number }) {
  const pct = total > 0 ? Math.min(100, (feitos / total) * 100) : 0;
  return (
    <div className="barra" role="img" aria-label={`${feitos} de ${total} com desfecho`}>
      <span className="cheia" style={{ width: `${pct}%` }} />
    </div>
  );
}

export const rotuloCaixa = (u: { numero: string | null; nome: string }) => (u.numero ? `${u.numero} · ${u.nome}` : u.nome);
const plural = (n: number, um: string, varios = `${um}s`) => `${n} ${n === 1 ? um : varios}`;
type Operacao = NonNullable<Awaited<ReturnType<typeof api.orquestrador>>>;

// ---------------------------------------------------------------------------
// A esteira do dia: uma caixinha por pacote
// ---------------------------------------------------------------------------

interface Trecho { chave: string; nome: string; n: number; href?: string; ir?: string }

/** Muito pacote: cada caixinha passa a valer mais de um, e a tela diz quanto. */
const CAIXINHAS = 260;

function EsteiraDoDia({ trechos }: { trechos: Trecho[] }) {
  const total = trechos.reduce((s, t) => s + t.n, 0);
  const vale = Math.max(1, Math.ceil(total / CAIXINHAS));
  return (
    <div className="dia">
      <ol className="dia-correia" aria-label="Onde estão os pacotes agora">
        {trechos.map((t) => {
          const dentro = (
            <>
              <span className="dia-nome"><b key={t.n}>{t.n}</b> {t.nome}</span>
              <span className="dia-monte" aria-hidden="true">
                {Array.from({ length: Math.ceil(t.n / vale) }, (_, i) => <i key={i} style={{ animationDelay: `${Math.min(i * 6, 500)}ms` }} />)}
              </span>
            </>
          );
          return (
            <li key={t.chave} className={`dia-trecho t-${t.chave} ${t.n ? '' : 'vazio'}`} style={{ flexGrow: Math.max(t.n, total * 0.06, 1) }}>
              {t.href ? <a href={t.href}>{dentro}</a> : <button type="button" onClick={() => document.getElementById(t.ir!)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>{dentro}</button>}
            </li>
          );
        })}
      </ol>
      {vale > 1 && <p className="dia-escala">Cada caixinha vale {vale} pacotes</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Prateleira
// ---------------------------------------------------------------------------

function CaixaNaPrateleira({ u, maior, marcada, parcial = false, comGrupo = false, aberta, nomes, onAlternar, onAbrir }: {
  u: UnidadeRepasse;
  maior: number;
  marcada: boolean;
  parcial?: boolean;
  /** O grupo inteiro (Associações) está marcado: esta caixa já vai junto. */
  comGrupo?: boolean;
  aberta: boolean;
  nomes: Map<string, string>;
  onAlternar: () => void;
  onAbrir: () => void;
}) {
  const livre = u.disponiveis > 0;
  const n = livre ? u.disponiveis : u.total;
  const com = u.responsaveis.map((id) => nomes.get(id) ?? '?').join(', ');
  const dentro = u.tipo === 'grupo' ? plural(u.subcaixas.length, 'caixa') : plural(u.ruas.length, 'rua');
  return (
    <div className={`vaga ${aberta ? 'aberta' : ''}`}>
      <button
        type="button"
        data-caixa={u.chave}
        className={`caixa ${marcada ? 'marcada' : parcial ? 'parcial' : ''} ${u.tipo === 'grupo' ? 'grupo' : ''} ${livre ? '' : 'levada'}`}
        style={{ '--alto': Math.sqrt(n / Math.max(1, maior)) } as React.CSSProperties}
        aria-pressed={marcada}
        aria-label={`${rotuloCaixa(u)}: ${plural(n, 'pacote')}${livre ? '' : `, com ${com}`}`}
        disabled={!livre || comGrupo}
        onClick={onAlternar}
      >
        <span className="caixa-n">{n}</span>
        <span className="caixa-etiqueta">
          {u.numero && <b>{u.numero}</b>}
          <span>{u.nome}</span>
        </span>
      </button>
      <button type="button" className="vaga-dentro" aria-expanded={aberta} onClick={onAbrir}>
        {dentro}
        <Icone d="desce" />
      </button>
      {(u.retornados > 0 || u.revisao > 0 || (u.atribuidos > 0 && u.disponiveis > 0) || !livre) && (
        <span className="vaga-nota">
          {!livre ? `com ${com}` : u.atribuidos > 0 ? `mais ${u.atribuidos} com ${com}` : ''}
          {u.revisao > 0 && <span>{u.revisao} em revisão</span>}
          {u.retornados > 0 && <span title="Voltaram para a caixa ao fim do dia: são de outro dia, não de hoje">{plural(u.retornados, 'voltou', 'voltaram')} de {u.diasRetornados.map(diaCurto).join(', ')}</span>}
        </span>
      )}
    </div>
  );
}

function DentroDaCaixa({ u, nomes, children }: { u: UnidadeRepasse; nomes: Map<string, string>; children?: ReactNode }) {
  return (
    <div className="dentro">
      {children || (
        <ul>
          {u.ruas.map((r) => (
            <li key={r.chave}>
              <b>{r.total}</b> {r.nome}
              {r.atribuidos > 0 && <span className="fraco"> · {r.atribuidos} com {r.responsaveis.map((id) => nomes.get(id) ?? '?').join(', ')}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Pista do ajudante
// ---------------------------------------------------------------------------

/** Por que o ajudante não pode receber repasse agora (null = pode). Motivo sempre explícito na tela. */
function motivoBloqueio(p: ResumoPerfil): string | null {
  if (!p.ajudante.ativo) return 'Inativo: não recebe caixa. Ative em Ajudantes.';
  if (p.carga?.situacao === 'EM_ROTA') return 'Na rua: a carga está fechada.';
  if (p.carga?.situacao === 'CONCLUIDA') return 'Finalize esta carga para ele receber outra.';
  return null;
}

/** A pilha mostra o que ainda falta entregar: encolhe pela rua. */
const naPilha = (n: number) => Math.min(12, Math.ceil(n / Math.max(1, Math.ceil(n / 12))));

function Pista({ p, escolha, enviando, iniciando, onEntregar, onIniciarRota, onRepassar }: {
  p: ResumoPerfil;
  escolha: { caixas: number; pacotes: number };
  enviando: boolean;
  iniciando: boolean;
  onEntregar: () => void;
  onIniciarRota: () => void;
  onRepassar: () => void;
}) {
  const a = p.ajudante;
  const situacao = p.carga?.situacao ?? null;
  const bloqueio = motivoBloqueio(p);
  const feitos = p.entregues + p.insucessos;
  const parte = p.pacotes ? feitos / p.pacotes : 0;
  const escolhendo = escolha.caixas > 0;
  const conta =
    situacao === 'MONTADA' ? `${plural(p.pacotes, 'pacote')} em ${plural(p.caixas, 'caixa')}, pronto para sair`
    : situacao === 'EM_ROTA' ? (p.pendentes === 1 ? 'falta 1' : `faltam ${p.pendentes}`) + ` de ${p.pacotes}`
    : situacao === 'CONCLUIDA' ? (p.insucessos ? `${p.entregues} entregues, ${p.insucessos} não` : `${plural(p.pacotes, 'pacote')}, tudo entregue`)
    : 'livre para receber caixas';
  return (
    <li className={`pista ${situacao ?? 'LIVRE'} ${escolhendo && !bloqueio ? 'chama' : ''} ${escolhendo && bloqueio ? 'fora' : ''}`} data-pista={a.id}>
      <a className="pista-quem" href={`#/ajudantes/${a.id}`}>
        <b>{a.nome}</b>
        <span>{conta}</span>
      </a>
      <div className="pista-rua" role="img" aria-label={p.pacotes ? `${feitos} de ${p.pacotes} resolvidos` : 'sem carga'}>
        <span className="pista-feito" style={{ transform: `scaleX(${parte})` }} />
        <span className="pista-pilha" style={{ left: `${parte * 100}%`, translate: `${-parte * 100}% 0` }}>
          {situacao === 'CONCLUIDA' ? <span className="pista-chegou"><Icone d="certo" /></span> : Array.from({ length: naPilha(p.pendentes) }, (_, i) => <i key={i} />)}
        </span>
        {p.insucessos > 0 && <span className="pista-voltam">{plural(p.insucessos, 'volta', 'voltam')}</span>}
      </div>
      <div className="pista-acao">
        {escolhendo && !bloqueio ? (
          <button type="button" className="primario" disabled={enviando} onClick={onEntregar}>{enviando ? 'Entregando…' : `Entregar ${plural(escolha.caixas, 'caixa')}`}</button>
        ) : situacao === 'MONTADA' ? (
          <button type="button" className="primario" disabled={iniciando} onClick={onIniciarRota}>{iniciando ? 'Saindo…' : 'Iniciar rota'}</button>
        ) : situacao === 'EM_ROTA' ? (
          <button type="button" onClick={onRepassar} title="Aconteceu algo com o ajudante? Passa a rota para outro">Repassar</button>
        ) : situacao === 'CONCLUIDA' ? (
          <a className="botao-sec" href={`#/ajudantes/${a.id}`}>Ver e finalizar</a>
        ) : null}
      </div>
      <p className="pista-nota">
        {escolhendo && bloqueio ? <span>{bloqueio}</span> : p.carga && (p.recebidaNoStreetEm || !feitos) && <span className={p.recebidaNoStreetEm ? 'recebeu' : ''}>{p.recebidaNoStreetEm ? `recebida no Street ${dataHora(p.recebidaNoStreetEm)}` : situacao === 'MONTADA' ? 'aparece no Street quando a rota começar' : 'o Street ainda não abriu esta carga'}</span>}
        {p.repasse && <span>{p.repasse.sentido === 'enviado' ? `passou ${plural(p.repasse.pacotes, 'pacote')} para ${p.repasse.com}` : `recebeu ${plural(p.repasse.pacotes, 'pacote')} de ${p.repasse.com}`} {dataHora(p.repasse.em)}</span>}
        <span className={p.streetVistoEm ? '' : 'nunca'}>{streetVisto(p.streetVistoEm)}</span>
      </p>
    </li>
  );
}

/** As caixas escolhidas voam da prateleira para a pista: dá para ver para onde foram. */
function voar(chaves: string[], ajudanteId: string) {
  const alvo = document.querySelector(`[data-pista="${ajudanteId}"] .pista-rua`)?.getBoundingClientRect();
  if (!alvo || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  chaves.slice(0, 10).forEach((chave, i) => {
    const caixa = document.querySelector<HTMLElement>(`[data-caixa="${CSS.escape(chave)}"]`);
    if (!caixa) return;
    const r = caixa.getBoundingClientRect();
    const c = caixa.cloneNode(true) as HTMLElement;
    c.removeAttribute('data-caixa');
    c.setAttribute('aria-hidden', 'true');
    Object.assign(c.style, { position: 'fixed', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, margin: '0', zIndex: '60', pointerEvents: 'none' });
    document.querySelector('.patio')?.append(c);
    const dx = alvo.left + 24 - r.left;
    const dy = alvo.top + alvo.height / 2 - r.top - r.height / 2;
    c.animate(
      [{ transform: 'none' }, { transform: `translate(${dx * 0.45}px, ${dy * 0.45 - 90}px) rotate(-6deg) scale(0.8)`, offset: 0.45 }, { transform: `translate(${dx}px, ${dy}px) scale(0.16)` }],
      { duration: 620, delay: i * 55, easing: 'cubic-bezier(0.45, 0, 0.2, 1)', fill: 'both' },
    ).finished.finally(() => c.remove());
  });
}

// ---------------------------------------------------------------------------
// Tela
// ---------------------------------------------------------------------------

const casa = (termo: string, u: UnidadeRepasse): boolean =>
  !termo ||
  rotuloCaixa(u).toLowerCase().includes(termo) ||
  u.ruas.some((r) => r.nome.toLowerCase().includes(termo) || r.logradouros.some((l) => l.toLowerCase().includes(termo))) ||
  u.subcaixas.some((c) => casa(termo, c));

/** Com a tela à vista, confere se algo mudou. "Nada mudou" é uma resposta vazia. */
const CONFERIR_MS = 60_000;

function useOperacao() {
  const [dados, setDados] = useState<Operacao | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const marca = useRef<string | undefined>(undefined);
  const recarregar = useCallback(async () => {
    try {
      const d = await api.orquestrador(marca.current);
      if (d) {
        marca.current = d.marca;
        setDados(d);
      }
      setErro(null);
    } catch (e) {
      setErro((e as Error).message);
    }
  }, []);
  useEffect(() => {
    const ver = () => document.visibilityState === 'visible' && void recarregar();
    ver();
    const t = window.setInterval(ver, CONFERIR_MS);
    document.addEventListener('visibilitychange', ver);
    return () => {
      window.clearInterval(t);
      document.removeEventListener('visibilitychange', ver);
    };
  }, [recarregar]);
  return { dados, erro, recarregar };
}

export function Orquestrador() {
  const { exigir } = useOperador();
  const { dados, erro, recarregar } = useOperacao();
  const [marcadas, setMarcadas] = useState<Set<string>>(new Set());
  const [aberta, setAberta] = useState<string | null>(null);
  const [subAberta, setSubAberta] = useState<string | null>(null);
  const [busca, setBusca] = useState('');
  const [soDisponiveis, setSoDisponiveis] = useState(true);
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'erro' | 'info'; texto: string } | null>(null);
  const [enviando, setEnviando] = useState<string | null>(null);
  const [iniciando, setIniciando] = useState<string | null>(null);
  const [repassando, setRepassando] = useState<ResumoPerfil | null>(null);

  const unidades = dados?.unidades ?? [];
  const perfis = dados?.perfis ?? [];
  const ativos = perfis.filter((p) => p.ajudante.ativo || p.carga);
  const nomes = useMemo(() => new Map(perfis.map((p) => [p.ajudante.id, p.ajudante.nome])), [perfis]);
  const termo = busca.trim().toLowerCase();
  const visiveis = unidades.filter((u) => (!soDisponiveis || u.disponiveis > 0) && casa(termo, u));
  const maior = Math.max(1, ...unidades.map((u) => u.disponiveis || u.total));

  // O que está selecionado: caixas inteiras, ou o grupo (Associações) / sub-caixas dele — sem contar pacote duas vezes.
  const selecao = useMemo(() => {
    let pacotes = 0;
    let caixas = 0;
    for (const u of unidades) {
      if (marcadas.has(u.chave)) {
        pacotes += u.disponiveis;
        caixas++;
        continue;
      }
      for (const c of u.subcaixas) if (marcadas.has(c.chave)) { pacotes += c.disponiveis; caixas++; }
    }
    return { pacotes, caixas };
  }, [unidades, marcadas]);

  const soma = (f: (p: ResumoPerfil) => number) => perfis.reduce((s, p) => s + f(p), 0);
  const revisao = dados?.aguardandoRevisao.pacotes ?? 0;
  const naPrateleira = unidades.reduce((s, u) => s + u.disponiveis, 0);
  const montadas = perfis.filter((p) => p.carga?.situacao === 'MONTADA');
  const voltam = soma((p) => p.insucessos);
  const paraBaixar = dados?.baixas.esperando ?? 0;
  const baixados = dados?.baixas.hoje ?? 0;
  const trechos: Trecho[] = [
    ...(revisao ? [{ chave: 'revisao', nome: 'sem caixa', n: revisao, href: '#/triagem' }] : []),
    { chave: 'galpao', nome: 'na prateleira', n: naPrateleira, ir: 'prateleira' },
    { chave: 'rua', nome: 'com ajudante', n: soma((p) => p.pendentes), ir: 'pistas' },
    ...(voltam ? [{ chave: 'voltam', nome: voltam === 1 ? 'volta' : 'voltam', n: voltam, href: '#/inventario' }] : []),
    { chave: 'baixar', nome: 'para baixar', n: paraBaixar, href: '#/esteira' },
    { chave: 'baixados', nome: baixados === 1 ? 'baixado hoje' : 'baixados hoje', n: baixados, href: '#/esteira' },
  ];

  /** Marcar o grupo inteiro tira as sub-caixas avulsas dele (e vice-versa): nada entra duas vezes. */
  const alternar = (chave: string) => {
    const s = new Set(marcadas);
    const grupo = unidades.find((u) => u.chave === chave && u.tipo === 'grupo');
    if (s.has(chave)) s.delete(chave);
    else {
      s.add(chave);
      grupo?.subcaixas.forEach((c) => s.delete(c.chave));
      const dono = unidades.find((u) => u.subcaixas.some((c) => c.chave === chave));
      if (dono) s.delete(dono.chave);
    }
    setMarcadas(s);
  };

  async function entregar(p: ResumoPerfil) {
    const ator = exigir();
    if (!ator || marcadas.size === 0) return;
    setEnviando(p.ajudante.id);
    try {
      const r = await api.atribuirRuas(p.ajudante.id, [...marcadas], ator);
      const fora = r.deFora.length
        ? ` Ficou de fora (uma caixa não fica com dois ajudantes): ${r.deFora.map((d) => `${d.rua}, ${plural(d.pacotes, 'pacote')} na prateleira porque a caixa já está com ${d.com}`).join('; ')}.`
        : '';
      voar([...marcadas], p.ajudante.id);
      setMsg({ tipo: r.deFora.length ? 'info' : 'ok', texto: `${plural(r.ruas.length, 'caixa')} com ${p.ajudante.nome}, ${plural(r.pacotes, 'pacote')}. Agora é só iniciar a rota na pista.${fora}` });
      setMarcadas(new Set());
      setAberta(null);
      await recarregar();
    } catch (e) {
      setMsg({ tipo: 'erro', texto: `Nada foi gravado: ${(e as Error).message}` });
    } finally {
      setEnviando(null);
    }
  }

  async function iniciarRota(p: ResumoPerfil) {
    const ator = exigir();
    if (!ator || !p.carga) return;
    if (!confirm(`Iniciar a rota de ${p.ajudante.nome}?\n\n${plural(p.pacotes, 'pacote')} em ${plural(p.caixas, 'caixa')}. Depois disso a carga fica fechada: não entra nem sai caixa.`)) return;
    setIniciando(p.ajudante.id);
    try {
      const r = await api.iniciarRota(p.carga.id, ator);
      setMsg({ tipo: 'ok', texto: r.jaIniciada ? `A rota de ${p.ajudante.nome} já tinha começado (${dataHora(r.rotaIniciadaEm)}).` : `${p.ajudante.nome} está na rua. O Street dele recebe a carga sozinho.` });
      await recarregar();
    } catch (e) {
      setMsg({ tipo: 'erro', texto: `A rota não começou: ${(e as Error).message}` });
    } finally {
      setIniciando(null);
    }
  }

  // Uma frase com o próximo passo, sempre a coisa que destrava a operação.
  const agora = !dados
    ? null
    : revisao > 0
      ? { frase: `${plural(revisao, 'pacote')} sem caixa`, acao: <a className="botao-cheio" href="#/triagem">Pôr na caixa</a> }
      : naPrateleira > 0
        ? { frase: `${plural(naPrateleira, 'pacote')} para repassar`, acao: null }
        : montadas.length > 0
          ? { frase: montadas.length === 1 ? `${montadas[0].ajudante.nome} pronto para sair` : `${montadas.length} ajudantes prontos para sair`, acao: null }
          : paraBaixar > 0
            ? { frase: `${plural(paraBaixar, 'entrega')} esperando baixa`, acao: <a className="botao-cheio" href="#/esteira">Abrir a esteira</a> }
            : trechos.some((t) => t.n)
              ? { frase: 'Tudo encaminhado', acao: null }
              : { frase: 'Pátio vazio', acao: <a className="botao-cheio" href="#/importar">Importar pacotes</a> };

  return (
    <section className="patio">
      <header className="patio-topo">
        <h1>{agora?.frase ?? 'Abrindo o pátio…'}</h1>
        {agora?.acao}
        <a href="#/novo-dia" className="botao-sec" title="Fecha as cargas abertas e decide o que fazer com o que sobrou">Novo dia</a>
      </header>
      {dados && <EsteiraDoDia trechos={trechos} />}
      {msg && <div role="status"><Aviso tipo={msg.tipo}>{msg.texto}</Aviso></div>}
      {erro && <Aviso>{erro}</Aviso>}

      <div className="patio-chao">
        <section className="prateleira" id="prateleira" aria-label="Caixas na prateleira">
          <div className="zona-topo">
            <h2>Prateleira</h2>
            <input type="search" placeholder="Achar caixa ou rua" aria-label="Achar caixa ou rua" value={busca} onChange={(e) => setBusca(e.target.value)} />
            <label className="check"><input type="checkbox" checked={!soDisponiveis} onChange={(e) => setSoDisponiveis(!e.target.checked)} /> mostrar as que já saíram</label>
          </div>
          <div className="vagas">
            {visiveis.map((u) => {
              const estaAberta = aberta === u.chave;
              return [
                <CaixaNaPrateleira
                  key={u.chave}
                  u={u}
                  maior={maior}
                  nomes={nomes}
                  marcada={marcadas.has(u.chave)}
                  parcial={u.subcaixas.some((c) => marcadas.has(c.chave))}
                  aberta={estaAberta}
                  onAlternar={() => alternar(u.chave)}
                  onAbrir={() => setAberta(estaAberta ? null : u.chave)}
                />,
                estaAberta && (
                  <DentroDaCaixa key={`${u.chave}-dentro`} u={u} nomes={nomes}>
                    {u.tipo === 'grupo' && (
                      <div className="vagas">
                        {u.subcaixas.flatMap((c) => [
                          <CaixaNaPrateleira
                            key={c.chave}
                            u={c}
                            maior={maior}
                            nomes={nomes}
                            marcada={marcadas.has(c.chave) || (marcadas.has(u.chave) && c.disponiveis > 0)}
                            comGrupo={marcadas.has(u.chave)}
                            aberta={subAberta === c.chave}
                            onAlternar={() => alternar(c.chave)}
                            onAbrir={() => setSubAberta(subAberta === c.chave ? null : c.chave)}
                          />,
                          subAberta === c.chave && <DentroDaCaixa key={`${c.chave}-dentro`} u={c} nomes={nomes} />,
                        ])}
                      </div>
                    )}
                  </DentroDaCaixa>
                ),
              ];
            })}
          </div>
          {dados && visiveis.length === 0 && (
            <p className="patio-vazio">{unidades.length === 0 ? <>Nenhum pacote no galpão. <a href="#/importar">Importar um lote</a></> : termo ? 'Nenhuma caixa ou rua com esse nome.' : 'Prateleira vazia: todas as caixas já têm ajudante.'}</p>
          )}
        </section>

        <section className="pistas" id="pistas" aria-label="Ajudantes">
          <div className="zona-topo">
            <h2>Ajudantes</h2>
            <a href="#/ajudantes">Cadastrar ou ativar</a>
          </div>
          <ul>
            {ativos.map((p) => (
              <Pista
                key={p.ajudante.id}
                p={p}
                escolha={selecao}
                enviando={enviando === p.ajudante.id}
                iniciando={iniciando === p.ajudante.id}
                onEntregar={() => entregar(p)}
                onIniciarRota={() => iniciarRota(p)}
                onRepassar={() => setRepassando(p)}
              />
            ))}
          </ul>
          {dados && ativos.length === 0 && <p className="patio-vazio">Nenhum ajudante ativo. <a href="#/ajudantes">Cadastrar um perfil</a></p>}
        </section>
      </div>

      {selecao.caixas > 0 && (
        <div className="patio-escolha" role="status">
          <span><b>{plural(selecao.caixas, 'caixa')}</b>, {plural(selecao.pacotes, 'pacote')}. Escolha quem leva.</span>
          <button type="button" onClick={() => setMarcadas(new Set())}>Soltar</button>
        </div>
      )}
      {repassando?.carga && (
        <RepassarRota
          cargaId={repassando.carga.id}
          de={repassando.ajudante.nome}
          onFechar={() => setRepassando(null)}
          onFeito={(texto) => {
            setRepassando(null);
            setMsg({ tipo: 'ok', texto });
            void recarregar();
          }}
        />
      )}
    </section>
  );
}
