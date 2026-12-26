/**
 * REGIÕES — o mapa. O Hugo desenha a área de cada caixa; as ruas de dentro são ensinadas e os pacotes delas passam a cair
 * na caixa sozinhos. O que o mapa não souber (rua sem nome, rua que falta, nome repetido) é avisado e dá para fazer à mão.
 */
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import type { EntradaArea, RuaVista } from '../../application/mapa';
import type { RegiaoComRuas } from '../../application/regioes';
import { type CasaMarcada, type Ponto, type RuaDoMapa, dentroDaArea, juntarRuas, nomeNosPacotes, numeroDaCasa, parteDentro, pontas, ruaDeLetra, ruaPerto } from '../../domain/mapa';
import { chaveRua } from '../../domain/ruas';
import { api } from '../api';
import { useOperador } from '../contexto';
import '../mapa/mapa.css';
import { type Base, type ControleDoQuadro, type Modo, Quadro } from '../mapa/Quadro';
import { Aviso, useCarregar } from './comum';
import { RegioesLista } from './RegioesLista';

/** Sem azul, vermelho nem laranja. O nome da caixa vai sempre junto: a cor só ajuda. */
const CORES = ['#dcf24a', '#86d39a', '#c9a7e0', '#d8b985', '#9fe0cf', '#f3df9a', '#e3a9c6', '#a9b84a', '#f4efdf', '#6fae62', '#a893c9', '#b8a68c'];
const SEM_ENTREGA = /^(linha|ponte|liga[cç][aã]o|viaduto|passarela|elevado|brt|transbrasil|via local)\b/i;
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

type Escolha = { tipo: 'caixa' | 'rua' | 'via' | 'casa'; id: string } | null;
type Item = { rua: RuaDoMapa; nome: string; dona: string | null; situacao: 'dentro' | 'ja' | 'outra' | 'atravessa' | 'repetida'; pacotes: number };
type Marca = { como: 'nao' | 'inteira' | 'trecho' | 'tambem'; de: string; ate: string };

/** `abrir`: rua que a Triagem não conhece e mandou procurar aqui. */
export function Regioes({ abrir }: { abrir?: string }) {
  const { exigir } = useOperador();
  const [verLista, setVerLista] = useState(false);
  const [base, setBase] = useState<Base | null>(null);
  const [falhaMapa, setFalhaMapa] = useState(false);
  const mapa = useCarregar(() => api.mapa(), []);
  const lista = useCarregar(() => api.mapaRegioes(), []);
  const [escolha, setEscolha] = useState<Escolha>(null);
  const [modo, setModo] = useState<Modo>('ver');
  const [rascunho, setRascunho] = useState<Ponto[]>([]);
  const [fechada, setFechada] = useState(false);
  const [paraCaixa, setParaCaixa] = useState('');
  const [nomeNovo, setNomeNovo] = useState('');
  const [pontoCasa, setPontoCasa] = useState<{ ponto: Ponto; rua: string } | null>(null);
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);
  const [acesas, setAcesas] = useState<ReadonlySet<string>>(new Set());
  const [busca, setBusca] = useState('');
  const quadro = useRef<ControleDoQuadro>(null);

  useEffect(() => {
    import('../mapa/caju.json').then((m) => setBase(m.default as unknown as Base)).catch(() => setFalhaMapa(true));
  }, []);

  const desenho = mapa.dados?.desenho;
  const vistas = useMemo(() => mapa.dados?.ruas ?? [], [mapa.dados]);
  const todas = useMemo(() => lista.dados?.regioes ?? [], [lista.dados]);
  const caixas = useMemo(() => todas.filter((r) => !todas.some((x) => x.paiId === r.id)), [todas]);
  const corDe = useMemo(() => new Map(caixas.map((c, i) => [c.id, CORES[i % CORES.length]])), [caixas]);
  const nomeDa = (id: string | null) => caixas.find((c) => c.id === id)?.nome ?? 'sem caixa';
  const area = (id: string) => desenho?.areas[id];

  const ruas = useMemo(() => {
    if (!base || !desenho) return [];
    const emPares = (p: number[]) => Array.from({ length: p.length / 2 }, (_, i): Ponto => [p[i * 2], p[i * 2 + 1]]);
    return juntarRuas([
      ...base.ruas.map((r) => ({ id: r.i, nome: r.n ?? desenho.nomes[r.i] ?? null, pontos: emPares(r.p) })),
      ...desenho.desenhadas,
    ]).filter((r) => !SEM_ENTREGA.test(r.nome));
  }, [base, desenho]);

  /** Rua do mapa → como os pacotes a chamam, e de que caixa ela é. */
  const ligacao = useMemo(() => {
    const nomes = vistas.map((v) => v.nome);
    const porNome = new Map(vistas.map((v) => [v.nome, v]));
    return new Map(ruas.map((r) => {
      const achado = nomeNosPacotes(r.nome, nomes);
      const vista = achado ? (porNome.get(achado) ?? null) : null;
      // A rua existe em mais de uma caixa: esta, no mapa, é da caixa cuja área está em cima dela.
      const donas = vista?.regiaoId ? [vista.regiaoId, ...vista.lugares.map((l) => l.regiaoId)] : [];
      const daArea = donas.length > 1 ? donas.find((id) => desenho?.areas[id] && parteDentro(r.linhas, desenho.areas[id]) >= 0.15) : undefined;
      if (daArea) return [r.id, { nome: achado ?? r.nome, vista, dona: daArea }];
      const a = vista?.regiaoId ? desenho?.areas[vista.regiaoId] : undefined;
      // Nome repetido, ou só parecido com o do pacote: se a caixa tem área desenhada, só vale a rua que está nela.
      const homonima = (r.repetida || (!!achado && chaveRua(achado) !== chaveRua(r.nome))) && !!a && parteDentro(r.linhas, a) < 0.15;
      return [r.id, { nome: achado ?? r.nome, vista: homonima ? null : vista, dona: homonima ? null : (vista?.regiaoId ?? null) }];
    }));
  }, [ruas, vistas, desenho]);

  const ruasDaCaixa = (id: string) => ruas.filter((r) => ligacao.get(r.id)?.dona === id);
  const foraDoMapa = (id: string) => {
    const noMapa = new Set(ruasDaCaixa(id).map((r) => ligacao.get(r.id)!.nome));
    return vistas.filter((v) => (v.regiaoId === id || v.lugares.some((l) => l.regiaoId === id)) && !noMapa.has(v.nome));
  };
  const pacotesDa = (id: string) => vistas.reduce((n, v) => n + (v.porCaixa[id] ?? 0), 0);

  const parar = () => {
    setModo('ver');
    setRascunho([]);
    setFechada(false);
    setNomeNovo('');
    setPontoCasa(null);
  };
  const abrirCaixa = (id: string) => {
    parar();
    setMsg(null);
    setEscolha({ tipo: 'caixa', id });
    quadro.current?.irPara(area(id) ?? ruasDaCaixa(id).flatMap((r) => r.linhas.flat()));
  };
  const abrirRua = (r: RuaDoMapa, ir = true) => {
    parar();
    setMsg(null);
    setEscolha({ tipo: 'rua', id: r.id });
    if (ir) quadro.current?.irPara(r.linhas.flat());
  };
  const desenharArea = (id: string) => {
    parar();
    setMsg(null);
    setParaCaixa(id);
    setModo('area');
  };
  const desenharRua = (nome: string) => {
    parar();
    setMsg(null);
    setNomeNovo(nome);
    setModo('rua');
  };

  /** Faz, recarrega e conta o que mudou. Se falhar, nada do que a pessoa desenhou se perde. */
  async function fazer(acao: (ator: string) => Promise<string>): Promise<boolean> {
    const ator = exigir();
    if (!ator) return false;
    try {
      setMsg({ tipo: 'ok', texto: await acao(ator) });
      mapa.recarregar();
      lista.recarregar();
      return true;
    } catch (e) {
      setMsg({ tipo: 'erro', texto: `Nada foi gravado: ${(e as Error).message}` });
      return false;
    }
  }

  const itens = useMemo((): Item[] => {
    if (!fechada || modo !== 'area') return [];
    return ruas.flatMap((rua): Item[] => {
      const parte = parteDentro(rua.linhas, rascunho);
      if (parte < 0.08) return [];
      const l = ligacao.get(rua.id)!;
      const ja = l.dona === paraCaixa || !!l.vista?.lugares.some((x) => x.regiaoId === paraCaixa);
      const situacao = parte < 0.85 ? 'atravessa' : ja ? 'ja' : l.vista?.regiaoId && l.vista.regiaoId !== paraCaixa ? 'outra' : rua.repetida ? 'repetida' : 'dentro';
      return [{ rua, nome: l.nome, dona: l.vista?.regiaoId ?? null, situacao, pacotes: l.vista?.pacotes ?? 0 }];
    }).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR', { numeric: true }));
  }, [fechada, modo, ruas, rascunho, ligacao, paraCaixa]);
  const semNomeDentro = useMemo(() => {
    if (!fechada || !base || modo !== 'area') return 0;
    return base.ruas.filter((r) => !r.n && !desenho?.nomes[r.i] && r.t >= 2 && dentroDaArea([r.p[r.p.length >> 2 << 1], r.p[(r.p.length >> 2 << 1) + 1]], rascunho)).length;
  }, [fechada, base, modo, rascunho, desenho]);

  async function guardarArea(marcadas: EntradaArea['ruas'], ids: string[]) {
    const pacotes = itens.filter((i) => ids.includes(i.rua.id) && i.situacao !== 'ja').reduce((n, i) => n + i.pacotes, 0);
    const ok = await fazer(async (ator) => {
      const r = await api.guardarArea({ regiaoId: paraCaixa, pontos: rascunho, ruas: marcadas, ator });
      const partes = [`Área de ${nomeDa(paraCaixa)} guardada.`];
      if (r.ensinadas) partes.push(`${plural(r.ensinadas, 'rua nova entrou', 'ruas novas entraram')}: pacote dessas ruas cai na caixa sozinho${pacotes ? `, e ${plural(pacotes, 'pacote de hoje mudou de caixa ou virou pergunta', 'pacotes de hoje mudaram de caixa ou viraram pergunta')} na Triagem` : ''}.`);
      if (r.repetidas) partes.push(`${plural(r.repetidas, 'rua de nome repetido fica', 'ruas de nome repetido ficam')} nas duas caixas: o CEP separa, e na primeira vez a Triagem pergunta.`);
      if (r.trechos) partes.push(`${plural(r.trechos, 'rua dividida', 'ruas divididas')} pelo número da casa.`);
      if (r.conflitos.length) partes.push(`Ficaram como estavam: ${r.conflitos.map((c) => `${c.rua} (${c.caixa})`).join(', ')}.`);
      return partes.join(' ');
    });
    if (!ok) return;
    const id = paraCaixa;
    parar();
    setEscolha({ tipo: 'caixa', id });
    setAcesas(new Set(ids));
    window.setTimeout(() => setAcesas(new Set()), 1600);
  }

  useEffect(() => {
    if (!abrir || !ruas.length) return;
    const nome = nomeNosPacotes(abrir, ruas.map((r) => r.nome));
    const achada = nome ? ruas.find((r) => r.nome === nome) : undefined;
    if (achada) abrirRua(achada);
    else setMsg({ tipo: 'erro', texto: `O mapa não tem ${abrir}. Use "Marcar rua que falta" se souber onde fica.` });
    // só na chegada: depois quem manda é o toque da pessoa
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abrir, base, !!desenho]);

  if (verLista) {
    return (
      <section>
        <Topo verLista onTrocar={setVerLista} />
        <RegioesLista />
      </section>
    );
  }

  const caixa = escolha?.tipo === 'caixa' ? caixas.find((c) => c.id === escolha.id) : undefined;
  const rua = escolha?.tipo === 'rua' ? ruas.find((r) => r.id === escolha.id) : undefined;
  const casa = escolha?.tipo === 'casa' ? desenho?.casas.find((c) => c.id === escolha.id) : undefined;
  const foco = modo === 'area' ? paraCaixa : (caixa?.id ?? null);
  const pintadas = ruas.map((r) => {
    const dona = ligacao.get(r.id)?.dona ?? null;
    const naArea = fechada && itens.some((i) => i.rua.id === r.id && (i.situacao === 'dentro' || i.situacao === 'ja'));
    return {
      rua: r,
      cor: naArea ? corDe.get(paraCaixa)! : dona ? (corDe.get(dona) ?? null) : null,
      forte: r.id === rua?.id || naArea || (!!foco && dona === foco),
      apagada: !!foco && dona !== foco && !naArea,
      acende: acesas.has(r.id),
    };
  });

  const procurar = (texto: string) => {
    setBusca(texto);
    const achada = ruas.find((r) => r.nome === texto || ligacao.get(r.id)?.nome === texto);
    if (achada) {
      abrirRua(achada);
      setBusca('');
    }
  };
  const buscarParecida = () => {
    const alvo = chaveRua(busca);
    const achada = alvo ? ruas.find((r) => chaveRua(r.nome).includes(alvo)) : undefined;
    if (achada) return procurar(achada.nome);
    if (alvo) setMsg({ tipo: 'erro', texto: `O mapa não tem "${busca}". Dá para marcar à mão: "Marcar rua que falta".` });
  };

  return (
    <section>
      <Topo verLista={false} onTrocar={setVerLista}>
        <form onSubmit={(e) => { e.preventDefault(); buscarParecida(); }} style={{ marginLeft: 'auto' }}>
          <input type="search" list="ruas-do-mapa" aria-label="Achar uma rua" placeholder="Achar uma rua" value={busca} onChange={(e) => procurar(e.target.value)} />
          <datalist id="ruas-do-mapa">{[...new Set(ruas.map((r) => ligacao.get(r.id)!.nome))].map((n) => <option key={n} value={n} />)}</datalist>
        </form>
      </Topo>
      <div className="atalhos" role="group" aria-label="Caixas no mapa">
        {caixas.map((c) => (
          <button key={c.id} type="button" aria-pressed={foco === c.id} onClick={() => abrirCaixa(c.id)} title={area(c.id) ? 'Área desenhada' : 'Ainda sem área desenhada'}>
            <i className={`pingo ${area(c.id) ? '' : 'vazio'}`} style={{ '--c': corDe.get(c.id) } as React.CSSProperties} />
            {c.numero ? `${c.numero}. ` : ''}{c.nome}
            {pacotesDa(c.id) > 0 && <small>{pacotesDa(c.id)}</small>}
          </button>
        ))}
      </div>
      {(mapa.erro || lista.erro) && <Aviso>{mapa.erro ?? lista.erro}</Aviso>}
      {falhaMapa && <Aviso>O desenho do mapa não carregou. Recarregue a página; enquanto isso, "Lista" continua funcionando.</Aviso>}
      <div className="regioes-mesa">
        <div className="quadro-pai">
          {base ? (
            <Quadro
              base={base} ruas={pintadas} controle={quadro} modo={modo} rascunho={rascunho} casas={desenho?.casas ?? []}
              areas={caixas.flatMap((c) => (area(c.id) && !(modo === 'area' && c.id === paraCaixa) ? [{ id: c.id, nome: c.nome, cor: corDe.get(c.id)!, pontos: area(c.id)!, apagada: !!foco && foco !== c.id }] : []))}
              semNomeDestacado={escolha?.tipo === 'via' ? escolha.id : null}
              onRascunho={(p, fechou) => { if (!fechada) { setRascunho(p); setFechada(fechou); } }}
              onCasa={(id) => { parar(); setEscolha({ tipo: 'casa', id }); }}
              onTocar={(alvo) => {
                if (modo === 'casa') {
                  const perto = ruas.find((r) => r.id === alvo.rua) ?? ruaPerto(alvo.ponto, ruas, '');
                  return setPontoCasa({ ponto: alvo.ponto, rua: perto ? ligacao.get(perto.id)!.nome : '' });
                }
                const r = ruas.find((x) => x.id === alvo.rua);
                if (r) abrirRua(r, false);
                else if (alvo.via) setEscolha({ tipo: 'via', id: alvo.via });
                else if (alvo.area) abrirCaixa(alvo.area);
                else setEscolha(null);
              }}
            />
          ) : <div className="quadro" aria-busy="true" />}
          {modo !== 'ver' && (
            <div className="quadro-guia">
              <p>
                {modo === 'area' && (fechada ? 'Confira ao lado e guarde' : rascunho.length === 0 ? `Contorne ${nomeDa(paraCaixa)}: arraste em volta, ou toque ponto a ponto` : 'Toque no primeiro ponto para fechar')}
                {modo === 'rua' && (rascunho.length < 2 ? 'Toque onde a rua começa e vá até o fim' : 'Dê o nome ao lado e guarde')}
                {modo === 'casa' && (pontoCasa ? 'Conte ao lado o que tem nessa casa' : 'Toque onde fica a casa')}
              </p>
              {modo === 'area' && !fechada && rascunho.length >= 3 && <button type="button" className="primario" onClick={() => setFechada(true)}>Fechar área</button>}
              {!fechada && rascunho.length > 0 && <button type="button" onClick={() => setRascunho(rascunho.slice(0, -1))}>Voltar um ponto</button>}
              {fechada && <button type="button" onClick={() => { setRascunho([]); setFechada(false); }}>Contornar de novo</button>}
              <button type="button" onClick={parar}>Cancelar</button>
            </div>
          )}
        </div>
        <aside className="ficha" aria-live="polite">
          {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
          {modo === 'area' && fechada ? (
            <Previa key={rascunho.length} itens={itens} semNome={semNomeDentro} caixa={nomeDa(paraCaixa)} nomeDa={nomeDa} onVer={(r) => quadro.current?.irPara(r.linhas.flat())} onGuardar={guardarArea} />
          ) : modo === 'rua' ? (
            <form onSubmit={async (e) => {
              e.preventDefault();
              if (await fazer(async (ator) => { await api.desenharRua(nomeNovo, rascunho, ator); return `${nomeNovo} está no mapa.`; })) parar();
            }}>
              <h2>Rua que falta no mapa</h2>
              <label>Nome da rua<input value={nomeNovo} onChange={(e) => setNomeNovo(e.target.value)} placeholder="Ex.: Travessa José Pinheiro" /></label>
              <button type="submit" className="primario" disabled={!nomeNovo.trim() || rascunho.length < 2}>Guardar rua</button>
              {rascunho.length < 2 && <p className="fraco">Falta o traçado: toque no mapa do começo ao fim dela.</p>}
            </form>
          ) : modo === 'casa' ? (
            <FormCasa key={pontoCasa?.ponto.join() ?? 'vazia'} onde={pontoCasa} onGuardar={async (c) => {
              if (await fazer(async (ator) => { await api.marcarCasa(c, ator); return `${c.ruaNome}, ${c.numero || 's/n'}: marcada no mapa.`; })) parar();
            }} />
          ) : casa ? (
            <>
              <h2>{casa.ruaNome}, {casa.numero || 's/n'}</h2>
              <p><b>{casa.tipo === 'dificil' ? 'Difícil de achar' : 'Já disseram que não receberam'}</b></p>
              {casa.nota && <p>{casa.nota}</p>}
              <div className="botoes"><button type="button" onClick={async () => { if (await fazer(async (ator) => { await api.apagarDoMapa('casa', casa.id, ator); return 'Marca tirada do mapa.'; })) setEscolha(null); }}>Tirar marca</button></div>
            </>
          ) : rua ? (
            <FichaRua
              key={rua.id} rua={rua} nome={ligacao.get(rua.id)!.nome} vista={ligacao.get(rua.id)!.vista} dona={ligacao.get(rua.id)!.dona} onTirarLugar={(id) => fazer(async (ator) => { await api.apagarDoMapa('lugar', id, ator); return 'Agora esta rua é de uma caixa só.'; })} caixas={caixas} cor={corDe.get(ligacao.get(rua.id)!.dona ?? '')}
              perto={pontas(rua).map((p) => { const r = ruaPerto(p, ruas, rua.id); return r ? ligacao.get(r.id)!.nome : null; })}
              trechos={(desenho?.trechos ?? []).filter((t) => t.ruaChave === chaveRua(ligacao.get(rua.id)!.nome))} nomeDa={nomeDa}
              onTirarTrecho={(id) => fazer(async (ator) => { await api.apagarDoMapa('trecho', id, ator); return 'Divisão tirada.'; })}
              onApagar={rua.id.startsWith('hugo-') ? async () => { if (await fazer(async (ator) => { await api.apagarDoMapa('rua', rua.id, ator); return `${rua.nome} saiu do mapa. A caixa dela não mudou.`; })) setEscolha(null); } : undefined}
              onMudar={(para, de, ate) => fazer(async (ator) => {
                const nome = ligacao.get(rua.id)!.nome;
                await api.guardarArea({ regiaoId: para, pontos: null, ruas: [{ nome, trocar: true, ...(de ? { de } : {}), ...(ate ? { ate } : {}) }], ator });
                return de || ate ? `${nome}: casas ${de ?? 1} a ${ate ?? 'o fim'} são de ${nomeDa(para)}.` : `${nome} agora é de ${nomeDa(para)}. Os próximos pacotes já caem lá.`;
              })}
            />
          ) : escolha?.tipo === 'via' ? (
            <FormVia key={escolha.id} sugestoes={vistas.map((v) => v.nome)} onGuardar={async (nome) => {
              if (await fazer(async (ator) => { await api.batizarVia(escolha.id, nome, ator); return `${nome} está no mapa.`; })) setEscolha(null);
            }} />
          ) : caixa ? (
            <FichaCaixa
              caixa={caixa} cor={corDe.get(caixa.id)!} temArea={!!area(caixa.id)} pacotes={pacotesDa(caixa.id)}
              ruas={ruasDaCaixa(caixa.id).map((r) => ({ rua: r, vista: ligacao.get(r.id)!.vista!, nome: ligacao.get(r.id)!.nome, perto: r.repetida ? (ruaPerto(pontas(r)[0], ruas.filter((x) => !x.repetida), r.id, 200)?.nome ?? null) : null }))} fora={foraDoMapa(caixa.id)}
              casas={(desenho?.casas ?? []).filter((c) => { const a = area(caixa.id); return a ? dentroDaArea(c.ponto, a) : vistas.some((v) => v.regiaoId === caixa.id && chaveRua(v.nome) === chaveRua(c.ruaNome)); })}
              onArea={() => desenharArea(caixa.id)} onRua={abrirRua} onDesenhar={desenharRua} onCasa={(id) => { setEscolha({ tipo: 'casa', id }); quadro.current?.irPara([desenho!.casas.find((c) => c.id === id)!.ponto]); }}
              onTirarArea={() => fazer(async (ator) => { await api.guardarArea({ regiaoId: caixa.id, pontos: [], ruas: [], ator }); return `Contorno de ${caixa.nome} tirado. As ruas continuam nela.`; })}
            />
          ) : (
            <>
              <h2>Escolha uma caixa</h2>
              <p className="fraco">Abra uma caixa ali em cima e desenhe a área dela. As ruas de dentro entram sozinhas, e pacote dessas ruas já cai na caixa certa.</p>
              <p className="fraco">Tocar numa rua mostra onde ela começa e termina, e as casas que já receberam pacote.</p>
            </>
          )}
          {modo === 'ver' && (
            <div className="botoes">
              <button type="button" onClick={() => { parar(); setModo('casa'); }}>Marcar casa</button>
              <button type="button" onClick={() => desenharRua('')}>Marcar rua que falta</button>
            </div>
          )}
        </aside>
      </div>
    </section>
  );
}

function Topo({ verLista, onTrocar, children }: { verLista: boolean; onTrocar: (v: boolean) => void; children?: ReactNode }) {
  return (
    <div className="regioes-topo">
      <h1>Regiões</h1>
      <span className="troca">
        <button type="button" aria-pressed={!verLista} onClick={() => onTrocar(false)}>Mapa</button>
        <button type="button" aria-pressed={verLista} onClick={() => onTrocar(true)}>Lista</button>
      </span>
      {children}
    </div>
  );
}

const TITULO_SITUACAO: Record<Item['situacao'], [string, string]> = {
  dentro: ['Entram na caixa', ''],
  ja: ['Já são desta caixa', ''],
  repetida: ['Nome que existe em outro lugar', 'Se marcar a outra área também, a rua fica nas duas e o CEP separa os pacotes.'],
  atravessa: ['Só um pedaço está dentro', 'Escolha a rua inteira ou de qual casa até qual.'],
  outra: ['Já são de outra caixa', 'São duas ruas com o mesmo nome, ou esta rua mudou de caixa?'],
};

/** O que vai acontecer se guardar: nada muda antes disso. */
function Previa({ itens, semNome, caixa, nomeDa, onVer, onGuardar }: {
  itens: Item[]; semNome: number; caixa: string; nomeDa: (id: string | null) => string;
  onVer: (r: RuaDoMapa) => void; onGuardar: (ruas: EntradaArea['ruas'], ids: string[]) => Promise<void>;
}) {
  const [marcas, setMarcas] = useState<Record<string, Marca>>({});
  const [aMao, setAMao] = useState('');
  const [enviando, setEnviando] = useState(false);
  const marca = (i: Item): Marca => marcas[i.rua.id] ?? { como: i.situacao === 'dentro' || i.situacao === 'ja' || i.situacao === 'repetida' ? 'inteira' : i.situacao === 'outra' && (i.rua.repetida || ruaDeLetra(i.nome)) ? 'tambem' : 'nao', de: '', ate: '' };
  const por = (i: Item, m: Partial<Marca>) => setMarcas((x) => ({ ...x, [i.rua.id]: { ...marca(i), ...m } }));
  const entram = itens.filter((i) => marca(i).como !== 'nao');
  const extras = aMao.split(/[\n,;]/).map((x) => x.trim()).filter(Boolean);
  const incompleta = entram.some((i) => marca(i).como === 'trecho' && !numeroDaCasa(marca(i).de) && !numeroDaCasa(marca(i).ate));

  async function guardar() {
    setEnviando(true);
    const ruas: EntradaArea['ruas'] = entram.filter((i) => i.situacao !== 'ja').map((i) => {
      const m = marca(i);
      const [de, ate] = [numeroDaCasa(m.de), numeroDaCasa(m.ate)];
      return m.como === 'trecho' ? { nome: i.nome, ...(de ? { de } : {}), ...(ate ? { ate } : {}) } : m.como === 'tambem' ? { nome: i.nome, tambem: true } : { nome: i.nome, trocar: i.situacao !== 'dentro' };
    });
    await onGuardar([...ruas, ...extras.map((nome) => ({ nome }))], entram.map((i) => i.rua.id));
    setEnviando(false);
  }

  return (
    <>
      <h2>{plural(entram.length + extras.length, 'rua', 'ruas')} em {caixa}</h2>
      {itens.length === 0 && <Aviso tipo="info">O mapa não tem nenhuma rua com nome aqui dentro. Escreva as ruas aí embaixo: funciona igual.</Aviso>}
      {(['dentro', 'repetida', 'atravessa', 'outra', 'ja'] as const).map((s) => {
        const grupo = itens.filter((i) => i.situacao === s);
        if (grupo.length === 0) return null;
        return (
          <div key={s}>
            <h3>{TITULO_SITUACAO[s][0]}</h3>
            {TITULO_SITUACAO[s][1] && <p className="fraco">{TITULO_SITUACAO[s][1]}</p>}
            <ul className="ruas-lista">
              {grupo.map((i) => (
                <li key={i.rua.id}>
                  {s === 'atravessa' ? (
                    <>
                      <button type="button" className="nome" onClick={() => onVer(i.rua)}>{i.nome}{i.dona && <small> · hoje: {nomeDa(i.dona)}</small>}</button>
                      <select aria-label={`O que entra de ${i.nome}`} value={marca(i).como} onChange={(e) => por(i, { como: e.target.value as Marca['como'] })}>
                        <option value="nao">Não entra</option><option value="inteira">Rua inteira</option><option value="trecho">Só estas casas</option>
                      </select>
                      {marca(i).como === 'trecho' && (
                        <span className="de-ate">casa <input inputMode="numeric" aria-label={`${i.nome}: da casa`} value={marca(i).de} onChange={(e) => por(i, { de: e.target.value })} /> até <input inputMode="numeric" aria-label={`${i.nome}: até a casa`} value={marca(i).ate} onChange={(e) => por(i, { ate: e.target.value })} /></span>
                      )}
                    </>
                  ) : s === 'outra' ? (
                    <>
                      <button type="button" className="nome" onClick={() => onVer(i.rua)}>{i.nome}<small> · hoje: {nomeDa(i.dona)}</small></button>
                      <select aria-label={`O que fazer com ${i.nome}`} value={marca(i).como} onChange={(e) => por(i, { como: e.target.value as Marca['como'] })}>
                        <option value="nao">Não entra</option><option value="tambem">São duas: fica nas duas</option><option value="inteira">Mudou: passa para cá</option>
                      </select>
                    </>
                  ) : s === 'ja' ? <button type="button" className="nome" onClick={() => onVer(i.rua)}>{i.nome}</button> : (
                    <label>
                      <input type="checkbox" checked={marca(i).como === 'inteira'} onChange={(e) => por(i, { como: e.target.checked ? 'inteira' : 'nao' })} />
                      <span>{i.nome}</span>
                    </label>
                  )}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      <h3>Falta alguma?</h3>
      {semNome > 0 && <p className="fraco">{plural(semNome, 'caminho aqui dentro está', 'caminhos aqui dentro estão')} sem nome no mapa. Escreva as ruas que faltam, uma por linha.</p>}
      <textarea rows={3} aria-label="Ruas que faltam, uma por linha" placeholder={'Travessa José Pinheiro\nBeco Arlindo Antônio da Silva'} value={aMao} onChange={(e) => setAMao(e.target.value)} />
      <div className="botoes"><button type="button" className="primario" disabled={enviando || incompleta} onClick={guardar}>{enviando ? 'Guardando…' : 'Guardar área'}</button></div>
      {incompleta && <p className="fraco">Falta dizer a casa em "Só estas casas".</p>}
    </>
  );
}

function FichaCaixa({ caixa, cor, temArea, pacotes, ruas, fora, casas, onArea, onTirarArea, onRua, onDesenhar, onCasa }: {
  caixa: RegiaoComRuas; cor: string; temArea: boolean; pacotes: number; ruas: { rua: RuaDoMapa; vista: RuaVista; nome: string; perto: string | null }[]; fora: RuaVista[]; casas: CasaMarcada[];
  onArea: () => void; onTirarArea: () => void; onRua: (r: RuaDoMapa) => void; onDesenhar: (nome: string) => void; onCasa: (id: string) => void;
}) {
  const ordem = [...ruas].sort((a, b) => b.vista.pacotes - a.vista.pacotes || a.nome.localeCompare(b.nome, 'pt-BR', { numeric: true }));
  return (
    <>
      <h2><i className="pingo" style={{ '--c': cor } as React.CSSProperties} />{caixa.nome}</h2>
      <p className="fraco">{plural(caixa.ruas.length, 'rua', 'ruas')} · {plural(pacotes, 'pacote agora', 'pacotes agora')}</p>
      <div className="botoes">
        <button type="button" className="primario" onClick={onArea}>{temArea ? 'Refazer a área' : 'Desenhar a área'}</button>
        {temArea && <button type="button" onClick={onTirarArea}>Tirar contorno</button>}
      </div>
      {casas.length > 0 && (
        <>
          <h3>Casas marcadas</h3>
          <ul className="ruas-lista">{casas.map((c) => <li key={c.id}><button type="button" className="nome" onClick={() => onCasa(c.id)}>{c.ruaNome}, {c.numero || 's/n'}</button><small>{c.tipo === 'dificil' ? 'difícil de achar' : 'já reclamou'}</small></li>)}</ul>
        </>
      )}
      {fora.length > 0 && (
        <>
          <h3>{plural(fora.length, 'rua', 'ruas')} que o mapa não mostra</h3>
          <p className="fraco">O pacote cai na caixa do mesmo jeito. Marque no mapa para ver onde fica.</p>
          <ul className="ruas-lista">{fora.map((v) => <li key={v.chave}><span className="nome">{v.nome}{v.pacotes > 0 && <small> · {v.pacotes} pct</small>}</span><button type="button" className="link-mini" onClick={() => onDesenhar(v.nome)}>marcar</button></li>)}</ul>
        </>
      )}
      {ordem.length > 0 && (
        <>
          <h3>Ruas no mapa</h3>
          <ul className="ruas-lista">
            {ordem.map(({ rua, vista, nome, perto }) => (
              <li key={rua.id}><button type="button" className="nome" onClick={() => onRua(rua)}>{nome}{perto && <small> · perto da {perto}</small>}</button><small>{[vista.pacotes ? `${vista.pacotes} pct` : '', vista.casas.length ? plural(vista.casas.length, 'casa', 'casas') : '', `${rua.metros} m`].filter(Boolean).join(' · ')}</small></li>
            ))}
          </ul>
        </>
      )}
      {caixa.ruas.length === 0 && <p>Nenhuma rua ainda. Desenhe a área e elas entram.</p>}
    </>
  );
}

function FichaRua({ rua, nome, vista, dona, caixas, cor, perto, trechos, nomeDa, onMudar, onTirarTrecho, onTirarLugar, onApagar }: {
  rua: RuaDoMapa; nome: string; vista: RuaVista | null; dona: string | null; caixas: RegiaoComRuas[]; cor: string | undefined; perto: (string | null)[];
  trechos: { id: string; regiaoId: string; de: number; ate: number }[]; nomeDa: (id: string | null) => string;
  onMudar: (para: string, de: number | null, ate: number | null) => void; onTirarTrecho: (id: string) => void; onTirarLugar: (id: string) => void; onApagar?: () => void;
}) {
  const [para, setPara] = useState('');
  const [parte, setParte] = useState(false);
  const [de, setDe] = useState('');
  const [ate, setAte] = useState('');
  const repetidaEm = vista?.lugares ?? [];
  const casas = (repetidaEm.length && dona ? vista?.casasPorCaixa[dona] : vista?.casas) ?? [];
  const agora = vista ? (repetidaEm.length && dona ? (vista.porCaixa[dona] ?? 0) : vista.pacotes) : 0;
  const pares = casas.filter((c) => numeroDaCasa(c)! % 2 === 0);
  const impares = casas.filter((c) => numeroDaCasa(c)! % 2 === 1);
  return (
    <>
      <h2>{nome}</h2>
      {nome !== rua.nome && <p className="fraco">No mapa: {rua.nome}</p>}
      <p><i className="pingo" style={{ '--c': cor ?? 'var(--fraco)', display: 'inline-block', marginRight: 6 } as React.CSSProperties} />{dona ? nomeDa(dona) : vista ? 'Sem caixa' : 'Nenhum pacote passou por aqui ainda'}{agora > 0 ? ` · ${plural(agora, 'pacote agora', 'pacotes agora')}` : ''}</p>
      <div className="regua" style={{ '--c': cor } as React.CSSProperties}><span>{perto[0] ?? 'ponta livre'}</span><i /><span>{perto[1] ?? 'ponta livre'}</span></div>
      <p className="fraco">{rua.metros} m, de uma ponta à outra.{rua.repetida ? ' Existe outra rua com este mesmo nome no mapa.' : ''}</p>
      {casas.length > 0 && (
        <>
          <h3>Casas que já receberam pacote</h3>
          {impares.length > 0 && <><p className="fraco">Lado ímpar</p><div className="casinhas">{impares.map((c) => <span key={c}>{c}</span>)}</div></>}
          {pares.length > 0 && <><p className="fraco" style={{ marginTop: '0.6rem' }}>Lado par</p><div className="casinhas">{pares.map((c) => <span key={c}>{c}</span>)}</div></>}
        </>
      )}
      {repetidaEm.length > 0 && (
        <>
          <h3>Mesmo nome em mais de uma caixa</h3>
          <p className="fraco">O CEP separa os pacotes. Se não souber, a Triagem pergunta.</p>
          <ul className="ruas-lista">{repetidaEm.map((l) => <li key={l.id}><span className="nome">{nomeDa(l.regiaoId)}</span><button type="button" className="link-mini" onClick={() => onTirarLugar(l.id)}>tirar daqui</button></li>)}</ul>
        </>
      )}
      {trechos.length > 0 && (
        <>
          <h3>Dividida pelo número</h3>
          <ul className="ruas-lista">{trechos.map((t) => <li key={t.id}><span className="nome">{t.de} a {t.ate >= 99_999 ? 'o fim' : t.ate}: {nomeDa(t.regiaoId)}</span><button type="button" className="link-mini" onClick={() => onTirarTrecho(t.id)}>tirar</button></li>)}</ul>
        </>
      )}
      <h3>Mudar de caixa</h3>
      <form onSubmit={(e) => { e.preventDefault(); onMudar(para, parte ? numeroDaCasa(de) : null, parte ? numeroDaCasa(ate) : null); }}>
        <select aria-label="Caixa desta rua" value={para} onChange={(e) => setPara(e.target.value)}><option value="">Escolha a caixa</option>{caixas.filter((c) => parte || c.id !== dona).map((c) => <option key={c.id} value={c.id}>{c.numero ? `${c.numero}. ` : ''}{c.nome}</option>)}</select>
        <label style={{ display: 'flex', gap: 8 }}><input type="checkbox" checked={parte} onChange={(e) => setParte(e.target.checked)} />Só um pedaço da rua</label>
        {parte && <span className="ruas-lista"><span className="de-ate">casa <input inputMode="numeric" aria-label="Da casa" value={de} onChange={(e) => setDe(e.target.value)} /> até <input inputMode="numeric" aria-label="Até a casa" value={ate} onChange={(e) => setAte(e.target.value)} /></span></span>}
        <button type="submit" disabled={!para || (parte && !numeroDaCasa(de) && !numeroDaCasa(ate))}>{para ? `Passar para ${nomeDa(para)}` : 'Passar'}</button>
      </form>
      {onApagar && <div className="botoes"><button type="button" onClick={onApagar}>Tirar este desenho</button></div>}
    </>
  );
}

function FormVia({ sugestoes, onGuardar }: { sugestoes: string[]; onGuardar: (nome: string) => void }) {
  const [nome, setNome] = useState('');
  return (
    <form onSubmit={(e) => { e.preventDefault(); onGuardar(nome.trim()); }}>
      <h2>Que rua é esta?</h2>
      <p className="fraco">O mapa tem o caminho, mas não o nome.</p>
      <input list="ruas-dos-pacotes" aria-label="Nome da rua" value={nome} onChange={(e) => setNome(e.target.value)} />
      <datalist id="ruas-dos-pacotes">{sugestoes.map((s) => <option key={s} value={s} />)}</datalist>
      <button type="submit" className="primario" disabled={!nome.trim()}>Guardar nome</button>
    </form>
  );
}

function FormCasa({ onde, onGuardar }: { onde: { ponto: Ponto; rua: string } | null; onGuardar: (c: Omit<CasaMarcada, 'id'>) => void }) {
  const [f, setF] = useState({ rua: onde?.rua ?? '', numero: '', tipo: 'dificil' as CasaMarcada['tipo'], nota: '' });
  if (!onde) return <><h2>Marcar casa</h2><p className="fraco">Toque no mapa onde ela fica. Serve para casa difícil de achar e para quem já disse que não recebeu.</p></>;
  return (
    <form onSubmit={(e) => { e.preventDefault(); onGuardar({ ruaNome: f.rua, numero: f.numero, tipo: f.tipo, nota: f.nota, ponto: onde.ponto }); }}>
      <h2>Marcar casa</h2>
      <label>Rua<input value={f.rua} onChange={(e) => setF({ ...f, rua: e.target.value })} /></label>
      <label>Número<input value={f.numero} onChange={(e) => setF({ ...f, numero: e.target.value })} /></label>
      <label>O que tem nela<select value={f.tipo} onChange={(e) => setF({ ...f, tipo: e.target.value as CasaMarcada['tipo'] })}><option value="dificil">Difícil de achar</option><option value="reclamou">Já disseram que não receberam</option></select></label>
      <label>Recado<textarea rows={3} value={f.nota} onChange={(e) => setF({ ...f, nota: e.target.value })} placeholder="Ex.: portão verde atrás da padaria" /></label>
      <button type="submit" className="primario" disabled={!f.rua.trim()}>Guardar casa</button>
    </form>
  );
}
