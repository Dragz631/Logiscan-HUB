/**
 * ESTEIRA DE BAIXAS — tela cheia para quem dá baixa com o celular apontado para o monitor. Um pacote por vez, com tudo
 * à vista ao mesmo tempo: o código limpo para bipar, a foto do pacote, a foto do local e o nome de quem recebeu.
 * Uma tecla por pacote. Embaixo, a esteira de verdade: o que falta vem vindo, o que foi baixado empilha no palete.
 */
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SituacaoDoArquivo } from '../../application/arquivo';
import type { FotoNaEsteira, ItemDaEsteira as Item } from '../../application/esteira';
import { type Lote, arrumarEsteira } from '../../domain/baixa';
import type { TipoDeProva } from '../../domain/eventos';
import { nomeDaTransportadora } from '../../domain/transportadora';
import { api } from '../api';
import { barras } from '../codigoDeBarras';
import { useOperador } from '../contexto';
import { copiarTexto } from '../copiar';
import { dataHora } from '../formato';
import { pegarFoto, useFoto } from '../fotos';
import './esteira.css';

type ItemDaEsteira = Item & { lote: Lote | null };
interface Dados {
  marca: number;
  itens: Item[];
  baixadosHoje: number;
  arquivo: SituacaoDoArquivo;
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
const TEMPO_DO_CARIMBO = 520;
const NOME_DA_FOTO: Record<TipoDeProva, string> = { FOTO_PACOTE: 'Pacote', FOTO_LOCAL: 'Local', FOTO_ENTRADA: 'Entrada' };
const nomeDaFoto = (f: FotoNaEsteira) => f.tipos.map((t) => NOME_DA_FOTO[t]).join(' e ').replace(' e Local', ' e local');

const TRACOS = {
  volta: 'M15 5l-7 7 7 7',
  certo: 'M5 12.5l4.5 4.5L19 7.5',
  alerta: 'M12 8v5m0 3.2v.1M12 3.5l9 16H3z',
  pula: 'M6 5l7 7-7 7M17 5v14',
  lupa: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zm5.2 12.2L21 21',
  fecha: 'M6 6l12 12M18 6L6 18',
  copia: 'M9 9h10v11H9zM5 15V4h10',
  aviao: 'M21 4L3 11.5l6 2.2M21 4l-3 15-9-5.3M21 4L9 13.7V20l3.2-3.8',
  camera: 'M4 8h3.5L9 5.5h6L16.5 8H20v11H4zM12 10.5a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
};
function Icone({ d }: { d: keyof typeof TRACOS }) {
  return (
    <svg className="est-icone" viewBox="0 0 24 24" aria-hidden="true">
      <path d={TRACOS[d]} />
    </svg>
  );
}

export function EsteiraPagina() {
  const { operador } = useOperador();
  const ator = operador.trim() || 'Esteira';
  const [dados, setDados] = useState<Dados | null>(null);
  const marca = useRef<number | undefined>(undefined);
  const [falha, setFalha] = useState<string | null>(null);
  /** Já saíram da tela mas o servidor pode ainda não ter contado. */
  const [saidos, setSaidos] = useState<ReadonlySet<string>>(new Set());
  const [pulados, setPulados] = useState<readonly string[]>([]);
  const [aberto, setAberto] = useState<string | null>(null);
  const [carimbando, setCarimbando] = useState<string | null>(null);
  const [ultimos, setUltimos] = useState<readonly ItemDaEsteira[]>([]);
  const [recado, setRecado] = useState<{ tipo: 'ok' | 'ruim'; texto: string } | null>(null);
  const [janela, setJanela] = useState<'semFoto' | 'separados' | 'problema' | null>(null);
  const [ampliada, setAmpliada] = useState<number | null>(null);
  const busca = useRef<HTMLInputElement>(null);

  const carregar = useCallback(
    () =>
      api
        .esteira(marca.current)
        .then((d) => {
          marca.current = d.marca;
          const mexidos = d.mexidos && new Set(d.mexidos);
          // Só veio o que mudou: junta com o que a tela já tinha.
          setDados((antes) => ({ ...d, itens: mexidos && antes ? [...antes.itens.filter((i) => !mexidos.has(i.pacoteId)), ...d.itens] : d.itens }));
          setSaidos((s) => new Set([...s].filter((id) => (mexidos ? !mexidos.has(id) || d.itens.some((i) => i.pacoteId === id) : d.itens.some((i) => i.pacoteId === id)))));
          setFalha(null);
        })
        .catch((e: Error) => setFalha(e.message)),
    [],
  );
  useEffect(() => {
    void carregar();
    const t = window.setInterval(() => document.visibilityState === 'visible' && void carregar(), 15_000);
    // Com a Esteira aberta, o HUB vai mandando as fotos para o arquivo (não há programa ligado o tempo todo).
    const a = window.setInterval(() => void api.passoDoArquivo().catch(() => undefined), 20_000);
    return () => {
      window.clearInterval(t);
      window.clearInterval(a);
    };
  }, [carregar]);

  const itens = dados?.itens;
  const { fila, semFoto, separados } = useMemo(() => {
    const e = arrumarEsteira(itens ?? []); // o lote é contado com todos, até os que acabaram de sair
    const vivos = (l: ItemDaEsteira[]) => l.filter((i) => !saidos.has(i.pacoteId));
    const depois = new Set(pulados);
    const f = vivos(e.fila);
    return { fila: [...f.filter((i) => !depois.has(i.pacoteId)), ...pulados.flatMap((id) => f.filter((i) => i.pacoteId === id))], semFoto: vivos(e.semFoto), separados: vivos(e.separados) };
  }, [itens, saidos, pulados]);
  const atual = [...fila, ...separados, ...semFoto].find((i) => i.pacoteId === aberto) ?? fila[0] ?? null;
  const baixados = (dados?.baixadosHoje ?? 0) + saidos.size;

  // As próximas fotos chegam antes da pessoa.
  useEffect(() => {
    const i = Math.max(0, fila.findIndex((x) => x.pacoteId === atual?.pacoteId));
    for (const x of fila.slice(i, i + 4)) for (const f of x.fotos) pegarFoto(x.pacoteId, f.sha256).catch(() => undefined);
  }, [fila, atual?.pacoteId]);

  useEffect(() => {
    if (recado?.tipo !== 'ok') return;
    const t = window.setTimeout(() => setRecado(null), 3500);
    return () => window.clearTimeout(t);
  }, [recado]);

  const ruim = (e: unknown) => setRecado({ tipo: 'ruim', texto: (e as Error).message.replace(/^HTTP \d+: /, '') });

  const baixar = useCallback(
    (item: ItemDaEsteira | null) => {
      if (!item || carimbando) return;
      setRecado(null);
      setAmpliada(null);
      setCarimbando(item.pacoteId);
      window.setTimeout(() => {
        setSaidos((s) => new Set(s).add(item.pacoteId));
        setUltimos((u) => [item, ...u].slice(0, 20));
        setAberto(null);
        setCarimbando(null);
      }, TEMPO_DO_CARIMBO);
      api.baixar(item.pacoteId, ator, item.situacao === 'SEM_FOTO').catch((e) => {
        // Não ficou gravado: o pacote volta para a esteira, à vista, e a tela diz por quê.
        window.setTimeout(() => {
          setSaidos((s) => new Set([...s].filter((id) => id !== item.pacoteId)));
          setUltimos((u) => u.filter((x) => x.pacoteId !== item.pacoteId));
          setAberto(item.pacoteId);
          ruim(e);
        }, TEMPO_DO_CARIMBO + 20);
      });
    },
    [ator, carimbando],
  );

  const voltar = useCallback(() => {
    const [item, ...resto] = ultimos;
    if (!item || carimbando) return;
    api
      .desfazerBaixa(item.pacoteId, ator)
      .then(() => {
        setUltimos(resto);
        setSaidos((s) => new Set([...s].filter((id) => id !== item.pacoteId)));
        setDados((d) => (d && !d.itens.some((i) => i.pacoteId === item.pacoteId) ? { ...d, itens: [item, ...d.itens], baixadosHoje: Math.max(0, d.baixadosHoje - 1) } : d));
        setAberto(item.pacoteId);
        setRecado({ tipo: 'ok', texto: `${item.destinatario} voltou para a esteira` });
      })
      .catch(ruim);
  }, [ator, carimbando, ultimos]);

  const pular = useCallback(() => {
    if (!atual || fila.length < 2) return;
    setPulados((p) => [...p.filter((id) => id !== atual.pacoteId), atual.pacoteId]);
    setAberto(null);
  }, [atual, fila.length]);

  const separar = (motivo: string) => {
    if (!atual) return;
    setJanela(null);
    api
      .separar(atual.pacoteId, ator, motivo)
      .then(() => {
        setAberto(null);
        setRecado({ tipo: 'ok', texto: `${atual.destinatario} foi para os separados` });
        return carregar();
      })
      .catch(ruim);
  };

  // Depois de um clique (numa caixa, em Pular…) o Enter volta a ser "Baixei", e não o botão clicado.
  const palco = useRef<HTMLElement>(null);
  const soltarFoco = useCallback(() => {
    if (document.activeElement instanceof HTMLButtonElement) palco.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => { if (!janela) soltarFoco(); }, [atual?.pacoteId, janela, soltarFoco]);

  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      const alvo = e.target as HTMLElement;
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'Escape') return setAmpliada(null);
      if (janela || ['INPUT', 'TEXTAREA', 'SELECT'].includes(alvo.tagName)) return;
      if (e.key === 'Enter' && alvo.tagName !== 'BUTTON' && alvo.tagName !== 'A') baixar(atual);
      else if (e.key === 'ArrowLeft') voltar();
      else if (e.key === 'ArrowRight') pular();
      else if (e.key.toLowerCase() === 'p' && atual) setJanela('problema');
      else if (/^[1-9]$/.test(e.key) && atual && Number(e.key) <= atual.fotos.length) setAmpliada((a) => (a === Number(e.key) - 1 ? null : Number(e.key) - 1));
      else if (e.key === '/') busca.current?.focus();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [atual, baixar, janela, pular, voltar]);

  const procurar = (texto: string) => {
    const alvo = texto.replace(/[#\s]/g, '').toUpperCase();
    if (!alvo) return;
    const achados = [...fila, ...separados, ...semFoto].filter((i) => i.codigo.toUpperCase().endsWith(alvo) || i.destinatario.toUpperCase().includes(texto.trim().toUpperCase()));
    if (achados.length === 0) return setRecado({ tipo: 'ruim', texto: `"${texto.trim()}" não está esperando baixa. Procure no Inventário.` });
    setAberto(achados[0].pacoteId);
    setRecado(achados.length > 1 ? { tipo: 'ok', texto: `${achados.length} batem com "${texto.trim()}": abri o mais antigo` } : null);
    if (busca.current) {
      busca.current.value = '';
      busca.current.blur();
    }
  };

  return (
    <div className="est">
      <header className="est-topo">
        <a className="est-sair" href="#/" aria-label="Voltar para o HUB"><Icone d="volta" />HUB</a>
        <p className="est-faltam" aria-live="polite">
          {dados ? <><Contador valor={fila.length} /> {fila.length === 1 ? 'falta' : 'faltam'}</> : 'Abrindo a esteira'}
        </p>
        <form className="est-busca" role="search" onSubmit={(e) => { e.preventDefault(); procurar(busca.current?.value ?? ''); }}>
          <Icone d="lupa" />
          <input ref={busca} type="search" placeholder="Número ou nome" aria-label="Achar um pacote na esteira pelo número ou nome" />
        </form>
        {dados && <Arquivo a={dados.arquivo} />}
      </header>

      {falha && (
        <div className="est-aviso ruim" role="alert">
          <span>{falha}</span>
          <button type="button" onClick={() => void carregar()}>Tentar de novo</button>
        </div>
      )}
      {recado && (
        <div className={`est-aviso ${recado.tipo}`} role={recado.tipo === 'ruim' ? 'alert' : 'status'}>
          <span>{recado.texto}</span>
          <button type="button" aria-label="Fechar aviso" onClick={() => setRecado(null)}><Icone d="fecha" /></button>
        </div>
      )}

      <main className="est-palco" ref={palco} tabIndex={-1}>
        {!dados ? (
          <div className="est-esqueleto" aria-hidden="true"><i /><i /><i /></div>
        ) : atual ? (
          <Bancada
            key={atual.pacoteId}
            item={atual}
            carimbando={carimbando === atual.pacoteId}
            podePular={fila.length > 1}
            podeVoltar={ultimos.length > 0}
            onBaixar={() => baixar(atual)}
            onPular={pular}
            onVoltar={voltar}
            onProblema={() => setJanela('problema')}
            onAmpliar={setAmpliada}
          />
        ) : (
          <Fim baixados={baixados} semFoto={semFoto.length} separados={separados.length} podeVoltar={ultimos.length > 0} onVoltar={voltar} onSemFoto={() => setJanela('semFoto')} />
        )}
      </main>

      {dados && (
        <Trilho
          fila={fila}
          atualId={atual?.pacoteId ?? null}
          carimbando={carimbando}
          baixados={baixados}
          semFoto={semFoto}
          separados={separados}
          onAbrir={(id) => { setAberto(id); soltarFoco(); }}
          onSemFoto={() => setJanela('semFoto')}
          onSeparados={() => setJanela('separados')}
        />
      )}

      {atual && ampliada !== null && atual.fotos[ampliada] && (
        <Ampliada item={atual} foto={atual.fotos[ampliada]} onFechar={() => setAmpliada(null)} />
      )}
      {janela === 'problema' && atual && (
        <Janela titulo="O que deu errado?" onFechar={() => setJanela(null)}>
          <Problema onEscolher={separar} />
        </Janela>
      )}
      {janela === 'semFoto' && (
        <Janela titulo={`${plural(semFoto.length, 'entregue', 'entregues')} sem foto`} onFechar={() => setJanela(null)}>
          <SemFoto
            itens={semFoto}
            onAbrir={(id) => { setAberto(id); setJanela(null); }}
            onBaixados={async (ids) => {
              for (const id of ids) await api.baixar(id, ator, true);
              await carregar();
              setRecado({ tipo: 'ok', texto: `${plural(ids.length, 'pacote marcado', 'pacotes marcados')} como já baixado${ids.length === 1 ? '' : 's'}` });
            }}
            onErro={ruim}
          />
        </Janela>
      )}
      {janela === 'separados' && (
        <Janela titulo={`${plural(separados.length, 'separado', 'separados')} com problema`} onFechar={() => setJanela(null)}>
          <ul className="est-lista">
            {separados.map((i) => (
              <li key={i.pacoteId}>
                <button type="button" className="est-linha" onClick={() => { setAberto(i.pacoteId); setJanela(null); }}>
                  <b>{i.destinatario}</b><span>{i.endereco}</span><em>{i.problema}</em>
                </button>
              </li>
            ))}
          </ul>
        </Janela>
      )}
    </div>
  );
}

/** O número troca rolando, na direção em que mudou: a conta anda junto com a esteira. */
function Contador({ valor }: { valor: number }) {
  const antes = useRef(valor);
  const desce = valor < antes.current;
  useEffect(() => {
    antes.current = valor;
  }, [valor]);
  return <strong key={valor} className={`est-numero ${desce ? 'desce' : 'sobe'}`}>{valor}</strong>;
}

/** Como vai o arquivo do Telegram: quantas fotos ainda estão indo, e o que fazer se ele parou. */
function Arquivo({ a }: { a: SituacaoDoArquivo }) {
  if (a.situacao !== 'LIGADO') {
    return <a className="est-arquivo ruim" href="#/arquivo"><Icone d="alerta" />Ligar o Telegram</a>;
  }
  const cheio = a.ocupacao > 0.8;
  return (
    <a className={`est-arquivo ${a.comErro || cheio ? 'ruim' : ''} ${a.esperando ? 'indo' : ''}`} href="#/arquivo" title={cheio ? `O espaço das fotos está ${Math.round(a.ocupacao * 100)}% cheio` : undefined}>
      <Icone d="aviao" />
      {a.comErro ? `${plural(a.comErro, 'foto presa', 'fotos presas')}` : cheio ? 'Espaço quase cheio' : a.esperando ? `${plural(a.esperando, 'foto indo', 'fotos indo')}` : 'Fotos guardadas'}
    </a>
  );
}

function CodigoDeBarras({ codigo }: { codigo: string }) {
  const { barras: lista, largura } = useMemo(() => barras(codigo), [codigo]);
  const caixa = useRef<HTMLDivElement>(null);
  const [modulo, setModulo] = useState(2);
  const margem = 12; // a margem branca faz parte do código: sem ela o leitor não acha o começo
  const total = largura + margem * 2;
  // Cada barra ocupa um número INTEIRO de pontos da tela. Barra quebrada no meio de um ponto sai torta e não bipa.
  useEffect(() => {
    const el = caixa.current;
    if (!el || largura === 0) return;
    const medir = () => {
      const pontos = window.devicePixelRatio || 1;
      setModulo(Math.max(1, Math.floor((Math.min(el.clientWidth, 900) * pontos) / total)) / pontos);
    };
    medir();
    const o = new ResizeObserver(medir);
    o.observe(el);
    return () => o.disconnect();
  }, [largura, total]);
  if (largura === 0) return null;
  return (
    <div ref={caixa} className="est-desenho">
    <svg style={{ width: total * modulo }} viewBox={`0 0 ${largura + margem * 2} 100`} preserveAspectRatio="none" shapeRendering="crispEdges" role="img" aria-label={`Código de barras do pacote ${codigo}`}>
      <rect width="100%" height="100%" fill="#fff" />
      {lista.map(([x, w]) => <rect key={x} x={x + margem} width={w} height={100} fill="#000" />)}
    </svg>
    </div>
  );
}

/** 999882937377162 → "99988 29373 77162": dá para conferir de olho. */
const emGrupos = (c: string) => (/^\d{9,}$/.test(c) ? c.replace(/(\d{5})(?=\d)/g, '$1 ') : c);

function Bancada({ item, carimbando, podePular, podeVoltar, onBaixar, onPular, onVoltar, onProblema, onAmpliar }: {
  item: ItemDaEsteira;
  carimbando: boolean;
  podePular: boolean;
  podeVoltar: boolean;
  onBaixar: () => void;
  onPular: () => void;
  onVoltar: () => void;
  onProblema: () => void;
  onAmpliar: (n: number) => void;
}) {
  const principais = item.fotos.map((f, n) => ({ f, n })).filter(({ f }) => f.tipos.some((t) => t !== 'FOTO_ENTRADA'));
  const extras = item.fotos.map((f, n) => ({ f, n })).filter(({ f }) => f.tipos.every((t) => t === 'FOTO_ENTRADA'));
  return (
    <article className={`est-bancada ${carimbando ? 'carimbando' : ''}`} aria-label={`Pacote de ${item.destinatario}`}>
      <section className="est-ficha">
        <div className="est-barras">
          <CodigoDeBarras codigo={item.codigo} />
          <span className="est-codigo"><b>{nomeDaTransportadora(item.transportadora)}</b>{emGrupos(item.codigo)}</span>
        </div>
        <div className="est-quem">
          <span>Quem recebeu</span>
          <strong>{item.recebeu}</strong>
          <p>{item.recebedor}</p>
        </div>
        <dl className="est-dados">
          <div><dt>Destinatário</dt><dd>{item.destinatario}</dd></div>
          <div><dt>Endereço</dt><dd>{item.endereco}</dd></div>
          <div><dt>Entregou</dt><dd>{item.ajudante || 'Sem nome'}, {dataHora(item.quando)}</dd></div>
        </dl>
        {item.lote && (
          <p className="est-lote">
            <span className="est-pinos" aria-hidden="true">{Array.from({ length: Math.min(item.lote.tamanho, 24) }, (_, i) => <i key={i} className={i + 1 === item.lote!.posicao ? 'este' : i + 1 < item.lote!.posicao ? 'feito' : ''} />)}</span>
            {item.lote.posicao} de {item.lote.tamanho} deixados no mesmo lugar
          </p>
        )}
        {item.problema && <p className="est-problema"><Icone d="alerta" />{item.problema}</p>}
        <div className="est-acoes">
          <button type="button" className="est-baixei" onClick={onBaixar} disabled={carimbando}>
            <Icone d="certo" />{item.situacao === 'SEM_FOTO' ? 'Baixei sem foto' : 'Baixei'}<kbd>Enter</kbd>
          </button>
          <button type="button" onClick={onVoltar} disabled={!podeVoltar}><Icone d="volta" />Voltar<kbd>←</kbd></button>
          <button type="button" onClick={onPular} disabled={!podePular}><Icone d="pula" />Pular<kbd>→</kbd></button>
          <button type="button" onClick={onProblema}><Icone d="alerta" />Problema<kbd>P</kbd></button>
        </div>
      </section>
      <section className={`est-fotos n${principais.length}`} aria-label="Fotos da entrega">
        {principais.length === 0 && <div className="est-foto vazia"><Icone d="camera" /><p>{item.ajudante || 'O ajudante'} ainda não mandou as fotos.</p></div>}
        {principais.map(({ f, n }) => <Foto key={f.sha256} item={item} foto={f} tecla={n + 1} onAmpliar={() => onAmpliar(n)} />)}
        {extras.length > 0 && (
          <div className="est-extras">
            {extras.map(({ f, n }) => <Foto key={f.sha256} item={item} foto={f} tecla={n + 1} onAmpliar={() => onAmpliar(n)} />)}
          </div>
        )}
      </section>
      {carimbando && <div className="est-carimbo" aria-hidden="true">Baixado</div>}
    </article>
  );
}

function Foto({ item, foto, tecla, onAmpliar }: { item: ItemDaEsteira; foto: FotoNaEsteira; tecla: number; onAmpliar: () => void }) {
  const { url, erro, tentarDeNovo } = useFoto(item.pacoteId, foto.sha256);
  const nome = nomeDaFoto(foto);
  return (
    <figure className="est-foto">
      {url ? (
        <button type="button" className="est-abrir" onClick={onAmpliar} aria-label={`Ampliar a foto: ${nome}`}>
          <img src={url} alt={`${nome}: entrega de ${item.destinatario}`} />
        </button>
      ) : erro ? (
        <div className="est-foto-erro"><p>{erro}</p><button type="button" onClick={tentarDeNovo}>Tentar de novo</button></div>
      ) : (
        <div className="est-foto-vindo" aria-label="Foto chegando" />
      )}
      <figcaption>{nome}<kbd>{tecla}</kbd></figcaption>
    </figure>
  );
}

function Ampliada({ item, foto, onFechar }: { item: ItemDaEsteira; foto: FotoNaEsteira; onFechar: () => void }) {
  const { url } = useFoto(item.pacoteId, foto.sha256);
  return (
    <button type="button" className="est-ampliada" onClick={onFechar} aria-label="Fechar a foto ampliada" autoFocus>
      {url && <img src={url} alt={nomeDaFoto(foto)} />}
    </button>
  );
}

const PASSO = 104;

/** O trilho: palete dos baixados, o portal com o pacote da vez e os próximos vindo da direita. */
function Trilho({ fila, atualId, carimbando, baixados, semFoto, separados, onAbrir, onSemFoto, onSeparados }: {
  fila: ItemDaEsteira[];
  atualId: string | null;
  carimbando: string | null;
  baixados: number;
  semFoto: ItemDaEsteira[];
  separados: ItemDaEsteira[];
  onAbrir: (id: string) => void;
  onSemFoto: () => void;
  onSeparados: () => void;
}) {
  const inicio = Math.max(0, fila.findIndex((i) => i.pacoteId === atualId));
  const vindo = [...fila.slice(inicio), ...fila.slice(0, inicio)].slice(0, 16);
  const devendo = new Map<string, number>();
  for (const i of semFoto) devendo.set(i.ajudante || 'Sem nome', (devendo.get(i.ajudante || 'Sem nome') ?? 0) + 1);
  return (
    <section className="est-trilho" aria-label="Esteira">
      <Palete total={baixados} />
      <div className="est-correia" data-parado={fila.length === 0}>
        <div className="est-lona" key={fila.length} aria-hidden="true" />
        <div className="est-portal" aria-hidden="true" />
        {vindo.map((i, n) => (
          <button
            key={i.pacoteId}
            type="button"
            className={`est-caixa ${n === 0 ? 'vez' : ''} ${carimbando === i.pacoteId ? 'indo' : ''} ${i.lote ? 'lote' : ''} ${i.lote && i.lote.posicao < i.lote.tamanho ? 'amarra' : ''}`}
            style={{ transform: `translateX(${n * PASSO}px)` }}
            onClick={() => onAbrir(i.pacoteId)}
            aria-label={`${n === 0 ? 'Agora' : `Daqui a ${n}`}: ${i.destinatario}, ${i.endereco}`}
            tabIndex={n < 6 ? 0 : -1}
          >
            <b>{/, (\S+)/.exec(i.endereco)?.[1] ?? 'S/N'}</b>
            <span>{i.destinatario.split(' ')[0]}</span>
          </button>
        ))}
      </div>
      {(semFoto.length > 0 || separados.length > 0) && (
        <div className="est-fora">
          {semFoto.length > 0 && (
            <button type="button" className="est-devendo" onClick={onSemFoto}>
              <Icone d="camera" />
              <span><b>{semFoto.length} sem foto</b>{[...devendo].slice(0, 3).map(([nome, n]) => <em key={nome}>{nome} {n}</em>)}</span>
            </button>
          )}
          {separados.length > 0 && <button type="button" className="est-devendo" onClick={onSeparados}><Icone d="alerta" /><span><b>{plural(separados.length, 'separado', 'separados')}</b></span></button>}
        </div>
      )}
    </section>
  );
}

/** Cada caixinha do palete vale um pacote até 60; depois, cada uma passa a valer mais, e o número diz o total. */
function Palete({ total }: { total: number }) {
  const vale = Math.max(1, Math.ceil(total / 60));
  const cheias = Math.ceil(total / vale);
  return (
    <div className="est-palete" title={vale > 1 ? `Cada caixinha vale ${vale} pacotes` : undefined}>
      <div className="est-pilha" aria-hidden="true">{Array.from({ length: cheias }, (_, i) => <i key={i} />)}</div>
      <p><Contador valor={total} /> {total === 1 ? 'baixado hoje' : 'baixados hoje'}</p>
    </div>
  );
}

const MOTIVOS = ['O app não aceitou o código', 'A foto não serve', 'Não aparece no app da transportadora', 'Já estava baixado'];

function Problema({ onEscolher }: { onEscolher: (motivo: string) => void }) {
  const [outro, setOutro] = useState('');
  return (
    <div className="est-problemas">
      {MOTIVOS.map((m) => <button key={m} type="button" onClick={() => onEscolher(m)}>{m}</button>)}
      <form onSubmit={(e) => { e.preventDefault(); if (outro.trim()) onEscolher(outro.trim()); }}>
        <input value={outro} maxLength={200} onChange={(e) => setOutro(e.target.value)} placeholder="Outro motivo" aria-label="Outro motivo" />
        <button type="submit" disabled={!outro.trim()}>Separar</button>
      </form>
      <p>O pacote sai da esteira e fica nos separados. Se o ajudante mandar outra foto, ele volta sozinho.</p>
    </div>
  );
}

function SemFoto({ itens, onAbrir, onBaixados, onErro }: { itens: ItemDaEsteira[]; onAbrir: (id: string) => void; onBaixados: (ids: string[]) => Promise<void>; onErro: (e: unknown) => void }) {
  const [copiado, setCopiado] = useState<string | null>(null);
  const [confirmar, setConfirmar] = useState<string | null>(null);
  const [indo, setIndo] = useState(false);
  const grupos = new Map<string, ItemDaEsteira[]>();
  for (const i of itens) grupos.set(i.ajudante || 'Sem nome', [...(grupos.get(i.ajudante || 'Sem nome') ?? []), i]);
  if (itens.length === 0) return <p>Todo mundo mandou as fotos.</p>;
  return (
    <>
      {[...grupos].map(([nome, lista]) => (
        <section key={nome} className="est-grupo">
          <header>
            <h3>{nome}, {lista.length}</h3>
            <button
              type="button"
              onClick={async () => {
                const ok = await copiarTexto(`${nome}, faltam as fotos destas entregas:\n${lista.map((i) => `- ${i.destinatario}, ${i.endereco}`).join('\n')}\nAbre o Street, toca no pacote e tira a foto.`);
                setCopiado(ok ? nome : null);
              }}
            >
              <Icone d={copiado === nome ? 'certo' : 'copia'} />{copiado === nome ? 'Copiado' : 'Copiar cobrança'}
            </button>
            {confirmar === nome ? (
              <button
                type="button"
                className="est-certeza"
                disabled={indo}
                onClick={() => {
                  setIndo(true);
                  onBaixados(lista.map((i) => i.pacoteId)).catch(onErro).finally(() => { setIndo(false); setConfirmar(null); });
                }}
              >
                {indo ? 'Marcando' : `Sim, ${lista.length === 1 ? 'já foi baixado' : `os ${lista.length} já foram baixados`}`}
              </button>
            ) : (
              <button type="button" onClick={() => setConfirmar(nome)}>Já foram baixados</button>
            )}
          </header>
          <ul className="est-lista">
            {lista.map((i) => (
              <li key={i.pacoteId}>
                <button type="button" className="est-linha" onClick={() => onAbrir(i.pacoteId)}>
                  <b>{i.destinatario}</b><span>{i.endereco}</span><em>{dataHora(i.quando)}</em>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

function Janela({ titulo, onFechar, children }: { titulo: string; onFechar: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog ref={ref} className="est-janela" onClose={onFechar} onClick={(e) => e.target === ref.current && ref.current?.close()}>
      <header><h2>{titulo}</h2><button type="button" aria-label="Fechar" onClick={() => ref.current?.close()}><Icone d="fecha" /></button></header>
      <div>{children}</div>
    </dialog>
  );
}

/** Acabou: o palete recebe a cinta e a esteira para. É a hora boa do dia. */
function Fim({ baixados, semFoto, separados, podeVoltar, onVoltar, onSemFoto }: { baixados: number; semFoto: number; separados: number; podeVoltar: boolean; onVoltar: () => void; onSemFoto: () => void }) {
  const limpo = semFoto === 0 && separados === 0;
  const colunas = Math.min(9, Math.max(1, Math.ceil(baixados / 4)));
  return (
    <div className="est-fim">
      {baixados > 0 && (
        <div className="est-carga" aria-hidden="true">
          {Array.from({ length: Math.min(36, baixados) }, (_, i) => <i key={i} style={{ gridColumn: (i % colunas) + 1, animationDelay: `${(i % colunas) * 25 + Math.floor(i / colunas) * 60}ms` }} />)}
          <b />
        </div>
      )}
      <h1>{baixados > 0 ? 'Acabou. Pode descansar.' : 'Nada esperando baixa'}</h1>
      <p>
        {baixados > 0
          ? `${plural(baixados, 'pacote baixado', 'pacotes baixados')} hoje${limpo ? ', nenhum para trás.' : '.'}`
          : 'Quando um ajudante entregar e mandar as fotos, o pacote aparece aqui sozinho.'}
        {semFoto > 0 && ` ${semFoto === 1 ? 'Falta 1 foto' : `Faltam as fotos de ${semFoto}`}.`}
      </p>
      <div className="est-acoes">
        {semFoto > 0 && <button type="button" onClick={onSemFoto}><Icone d="camera" />Ver quem falta</button>}
        {podeVoltar && <button type="button" onClick={onVoltar}><Icone d="volta" />Desfazer a última<kbd>←</kbd></button>}
      </div>
    </div>
  );
}
