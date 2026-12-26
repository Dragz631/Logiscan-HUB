/**
 * O QUADRO do mapa: desenha, arrasta, aproxima e devolve onde a pessoa tocou. Não sabe nada de regra nem de API.
 * Tudo em metros; `mpp` = metros por ponto da tela (menor = mais perto).
 */
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import { type CasaMarcada, type Ponto, type RuaDoMapa, comprimento, distancia } from '../../domain/mapa';
import { Icone } from '../paginas/Icone';

export interface Base { w: number; h: number; ruas: { i: string; t: number; p: number[]; n?: string }[]; casas: number[][]; agua: number[][]; verde: number[][]; bairros: { n: string; p: number[] }[] }
export interface AreaNoMapa { id: string; nome: string; cor: string; pontos: Ponto[]; apagada: boolean }
export interface RuaPintada { rua: RuaDoMapa; cor: string | null; forte: boolean; apagada: boolean; acende: boolean }
export interface ControleDoQuadro { irPara: (pontos: readonly Ponto[]) => void }
export type Modo = 'ver' | 'area' | 'rua' | 'casa';

const d = (p: readonly number[], fecha = false) => {
  let s = '';
  for (let i = 0; i < p.length; i += 2) s += `${i ? 'L' : 'M'}${p[i]} ${p[i + 1]}`;
  return fecha ? `${s}Z` : s;
};
const dPontos = (p: readonly Ponto[], fecha = false) => d(p.flat(), fecha);
const LARGURA = [9, 9, 6.5, 2.5];

/** Meio da rua e a inclinação ali, para o nome acompanhar o traçado sem ficar de cabeça para baixo. */
function meio(r: RuaDoMapa, letra: number): { x: number; y: number; giro: number } {
  const l = r.linhas.reduce((a, b) => (comprimento(b) > comprimento(a) ? b : a));
  const alvo = comprimento(l) / 2;
  const em = (m: number): Ponto => {
    let resto = Math.max(0, m);
    for (let i = 1; i < l.length; i++) {
      const c = distancia(l[i - 1], l[i]);
      if (resto <= c && c > 0) return [l[i - 1][0] + ((l[i][0] - l[i - 1][0]) * resto) / c, l[i - 1][1] + ((l[i][1] - l[i - 1][1]) * resto) / c];
      resto -= c;
    }
    return l[l.length - 1];
  };
  const [a, b] = [em(alvo - letra), em(alvo + letra)];
  let giro = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
  if (giro > 90) giro -= 180;
  if (giro < -90) giro += 180;
  return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, giro };
}

export function Quadro({ base, ruas, areas, casas, semNomeDestacado, modo, rascunho, onRascunho, onTocar, onCasa, controle }: {
  base: Base;
  ruas: RuaPintada[];
  areas: AreaNoMapa[];
  casas: CasaMarcada[];
  semNomeDestacado: string | null;
  modo: Modo;
  rascunho: Ponto[];
  onRascunho: (p: Ponto[], fechou: boolean) => void;
  onTocar: (alvo: { rua?: string; via?: string; area?: string; ponto: Ponto }) => void;
  onCasa: (id: string) => void;
  controle: Ref<ControleDoQuadro>;
}) {
  const caixa = useRef<HTMLDivElement>(null);
  const [tam, setTam] = useState({ w: 900, h: 640 });
  const [v, setV] = useState({ x: 1500, y: 900, mpp: 2.6 });
  const vista = useRef(v);
  vista.current = v;
  const voo = useRef(0);
  const dedos = useRef(new Map<number, Ponto>());
  const gesto = useRef<{ andou: boolean; traco: Ponto[] }>({ andou: false, traco: [] });
  const [traco, setTraco] = useState<Ponto[]>([]);

  const limitar = useCallback(
    (n: { x: number; y: number; mpp: number }) => ({ x: Math.min(base.w, Math.max(0, n.x)), y: Math.min(base.h, Math.max(0, n.y)), mpp: Math.min(4, Math.max(0.12, n.mpp)) }),
    [base],
  );
  useEffect(() => {
    const el = caixa.current!;
    const o = new ResizeObserver(() => setTam({ w: el.clientWidth, h: el.clientHeight }));
    o.observe(el);
    return () => o.disconnect();
  }, []);

  const noMapa = useCallback((cx: number, cy: number): Ponto => {
    const r = caixa.current!.getBoundingClientRect();
    const n = vista.current;
    return [n.x + (cx - r.left - r.width / 2) * n.mpp, n.y + (cy - r.top - r.height / 2) * n.mpp];
  }, []);
  const aproximar = useCallback((fator: number, em?: Ponto) => {
    cancelAnimationFrame(voo.current);
    setV((n) => {
      const novo = limitar({ ...n, mpp: n.mpp * fator });
      const f = novo.mpp / n.mpp;
      return em ? limitar({ x: em[0] + (n.x - em[0]) * f, y: em[1] + (n.y - em[1]) * f, mpp: novo.mpp }) : novo;
    });
  }, [limitar]);

  useEffect(() => {
    const el = caixa.current!;
    const roda = (e: WheelEvent) => {
      e.preventDefault();
      aproximar(Math.exp(Math.max(-120, Math.min(120, e.deltaY)) * 0.0022), noMapa(e.clientX, e.clientY));
    };
    el.addEventListener('wheel', roda, { passive: false });
    return () => el.removeEventListener('wheel', roda);
  }, [aproximar, noMapa]);

  useImperativeHandle(controle, () => ({
    irPara: (pontos) => {
      if (pontos.length === 0) return;
      const xs = pontos.map((p) => p[0]);
      const ys = pontos.map((p) => p[1]);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      const el = caixa.current!;
      const fim = limitar({ x: (x0 + x1) / 2, y: (y0 + y1) / 2, mpp: Math.max(0.3, (x1 - x0) / (el.clientWidth * 0.78), (y1 - y0) / (el.clientHeight * 0.74)) });
      cancelAnimationFrame(voo.current);
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return setV(fim);
      const ini = vista.current;
      const t0 = performance.now();
      const passo = (t: number) => {
        const k = 1 - (1 - Math.min(1, (t - t0) / 450)) ** 4;
        setV({ x: ini.x + (fim.x - ini.x) * k, y: ini.y + (fim.y - ini.y) * k, mpp: ini.mpp * (fim.mpp / ini.mpp) ** k });
        if (t - t0 < 450) voo.current = requestAnimationFrame(passo);
      };
      voo.current = requestAnimationFrame(passo);
    },
  }), [limitar]);

  const alvoDe = (e: React.PointerEvent) => {
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<SVGElement>('[data-rua],[data-via],[data-area]');
    return { rua: el?.dataset.rua, via: el?.dataset.via, area: el?.dataset.area };
  };
  const desce = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    cancelAnimationFrame(voo.current);
    e.currentTarget.setPointerCapture(e.pointerId);
    dedos.current.set(e.pointerId, [e.clientX, e.clientY]);
    gesto.current = { andou: dedos.current.size > 1, traco: dedos.current.size > 1 ? [] : [noMapa(e.clientX, e.clientY)] };
    if (dedos.current.size > 1) setTraco([]);
  };
  const move = (e: React.PointerEvent) => {
    const antes = dedos.current.get(e.pointerId);
    if (!antes) return;
    const agora: Ponto = [e.clientX, e.clientY];
    if (dedos.current.size === 1 && !gesto.current.andou && distancia(antes, agora) < 6) return;
    gesto.current.andou = true;
    if (dedos.current.size === 2) {
      const outro = [...dedos.current].find(([id]) => id !== e.pointerId)![1];
      const centro = noMapa((agora[0] + outro[0]) / 2, (agora[1] + outro[1]) / 2);
      dedos.current.set(e.pointerId, agora);
      return aproximar(distancia(antes, outro) / Math.max(1, distancia(agora, outro)), centro);
    }
    dedos.current.set(e.pointerId, agora);
    if (modo === 'area' && rascunho.length === 0) {
      const p = noMapa(...agora);
      const t = gesto.current.traco;
      if (distancia(t[t.length - 1], p) > vista.current.mpp * 5) {
        t.push(p);
        setTraco([...t]);
      }
      return;
    }
    setV((n) => limitar({ ...n, x: n.x - (agora[0] - antes[0]) * n.mpp, y: n.y - (agora[1] - antes[1]) * n.mpp }));
  };
  const sobe = (e: React.PointerEvent) => {
    if (!dedos.current.delete(e.pointerId)) return;
    const { andou, traco: t } = gesto.current;
    setTraco([]);
    if (andou) {
      if (modo === 'area' && rascunho.length === 0 && t.length > 5) onRascunho(t, true);
      return;
    }
    const p = noMapa(e.clientX, e.clientY);
    if (modo === 'ver' || modo === 'casa') return onTocar({ ...alvoDe(e), ponto: p });
    if (modo === 'area' && rascunho.length >= 3 && distancia(p, rascunho[0]) < v.mpp * 14) return onRascunho(rascunho, true);
    onRascunho([...rascunho, p], false);
  };

  const fundo = useMemo(() => ({
    casas: base.casas.map((c) => d(c, true)).join(''),
    agua: base.agua.map((c) => d(c)).join(''),
    verde: base.verde.map((c) => d(c, true)).join(''),
    vias: [0, 1, 2, 3].map((t) => base.ruas.filter((r) => r.t === t).map((r) => d(r.p)).join('')),
  }), [base]);
  const semNome = useMemo(() => base.ruas.filter((r) => !r.n && r.t >= 2), [base]);

  // Nomes: os mais importantes primeiro; quem bateria em outro nome espera a pessoa chegar mais perto.
  const nomes = useMemo(() => {
    const letra = 11.5 * v.mpp;
    const postos: { x: number; y: number; r: number }[] = [];
    const saida: { id: string; nome: string; x: number; y: number; giro: number; forte: boolean }[] = [];
    const ordem = [...ruas].sort((a, b) => Number(b.forte) - Number(a.forte) || Number(!!b.cor) - Number(!!a.cor) || b.rua.metros - a.rua.metros);
    for (const { rua, forte, apagada } of ordem) {
      if (apagada && v.mpp > 0.6 && modo !== 'area') continue; // contornando uma área, o nome é o que orienta
      const larg = rua.nome.length * letra * 0.53;
      const m = meio(rua, Math.min(larg / 2, 40));
      if (Math.abs(m.x - v.x) > (tam.w * v.mpp) / 2 || Math.abs(m.y - v.y) > (tam.h * v.mpp) / 2) continue;
      if (!forte && larg > rua.metros * 1.5 && v.mpp > 0.4) continue;
      const g = (m.giro * Math.PI) / 180;
      const bolas = Array.from({ length: Math.max(1, Math.ceil(larg / letra / 1.4)) }, (_, i, a = Math.max(1, Math.ceil(larg / letra / 1.4))) => {
        const o = a === 1 ? 0 : (i / (a - 1) - 0.5) * (larg - letra);
        return { x: m.x + Math.cos(g) * o, y: m.y + Math.sin(g) * o, r: letra * 0.72 };
      });
      if (bolas.some((b) => postos.some((q) => (b.x - q.x) ** 2 + (b.y - q.y) ** 2 < (b.r + q.r) ** 2))) continue;
      postos.push(...bolas);
      saida.push({ id: rua.id, nome: rua.nome, ...m, forte });
    }
    return saida;
  }, [ruas, v, tam, modo]);

  const regua = [20, 50, 100, 200, 500].find((m) => m / v.mpp >= 60) ?? 500;
  const linha = traco.length > 1 ? traco : rascunho;
  return (
    <div className={`quadro modo-${modo}`} ref={caixa}>
      <svg
        viewBox={`${v.x - (tam.w * v.mpp) / 2} ${v.y - (tam.h * v.mpp) / 2} ${tam.w * v.mpp} ${tam.h * v.mpp}`}
        style={{ '--p': v.mpp } as React.CSSProperties}
        onPointerDown={desce} onPointerMove={move} onPointerUp={sobe} onPointerCancel={sobe}
        role="img" aria-label="Mapa das ruas do Caju"
      >
        <path className="m-verde" d={fundo.verde} />
        <path className="m-agua" d={fundo.agua} />
        {v.mpp < 1.8 && <path className="m-casas" d={fundo.casas} />}
        {areas.map((a) => <path key={a.id} data-area={a.id} className={`m-area ${a.apagada ? 'apagada' : ''}`} style={{ '--c': a.cor } as React.CSSProperties} d={dPontos(a.pontos, true)} />)}
        {fundo.vias.map((p, t) => <path key={t} className={`m-via t${t}`} style={{ '--l': LARGURA[t] } as React.CSSProperties} d={p} />)}
        {semNomeDestacado && <path className="m-escolhida" d={d(base.ruas.find((r) => r.i === semNomeDestacado)?.p ?? [0, 0])} />}
        {ruas.map(({ rua, cor, forte, apagada, acende }) => (cor || forte) && (
          <path key={rua.id} className={`m-rua ${forte ? 'forte' : ''} ${apagada ? 'apagada' : ''} ${acende ? 'acende' : ''}`} pathLength={acende ? 1 : undefined} style={{ '--c': cor ?? 'var(--m-nome)' } as React.CSSProperties} d={rua.linhas.map((l) => dPontos(l)).join('')} />
        ))}
        {modo !== 'area' && semNome.map((r) => <path key={r.i} data-via={r.i} className="m-toque" d={d(r.p)} />)}
        {modo !== 'area' && ruas.map(({ rua }) => <path key={rua.id} data-rua={rua.id} className="m-toque" d={rua.linhas.map((l) => dPontos(l)).join('')}><title>{rua.nome}</title></path>)}
        <g className="m-nomes" style={{ fontSize: 11.5 * v.mpp }}>
          {nomes.map((n) => <text key={n.id} className={n.forte ? 'forte' : ''} transform={`translate(${n.x} ${n.y}) rotate(${n.giro})`} dy=".34em">{n.nome}</text>)}
        </g>
        {areas.filter((a) => !a.apagada).map((a) => {
          const topo = a.pontos.reduce((x, p) => (p[1] < x[1] ? p : x));
          return <text key={a.id} className="m-caixa" style={{ '--c': a.cor, fontSize: 14 * v.mpp } as React.CSSProperties} x={topo[0]} y={topo[1] - 7 * v.mpp}>{a.nome}</text>;
        })}
        {casas.map((c) => (
          <g key={c.id} className={`m-casa ${c.tipo}`} transform={`translate(${c.ponto[0]} ${c.ponto[1]}) scale(${v.mpp})`} onPointerDown={(e) => e.stopPropagation()} onClick={() => onCasa(c.id)}>
            <path d="M0 0L-11 -13V-29H11V-13Z" /><text y="-17">{c.numero || '?'}</text><title>{`${c.ruaNome}, ${c.numero}: ${c.nota}`}</title>
          </g>
        ))}
        {linha.length > 0 && <path className={`m-rascunho ${modo === 'rua' ? 'aberto' : ''}`} d={dPontos(linha, modo === 'area' && linha.length > 2)} />}
        {traco.length === 0 && rascunho.length < 40 && rascunho.map((p, i) => <circle key={i} className="m-ponto" cx={p[0]} cy={p[1]} r={(i === 0 ? 7 : 4.5) * v.mpp} />)}
      </svg>
      <div className="quadro-zoom">
        <button type="button" aria-label="Aproximar" onClick={() => aproximar(0.65)}><Icone d="mais" /></button>
        <button type="button" aria-label="Afastar" onClick={() => aproximar(1.55)}><Icone d="menos" /></button>
      </div>
      <span className="quadro-escala" style={{ width: regua / v.mpp }}>{regua} m</span>
      <a className="quadro-credito" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© colaboradores do OpenStreetMap</a>
    </div>
  );
}
