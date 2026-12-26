/**
 * TRIAGEM — a mesa. O filtro (pessoa, casa, rua, CEP) já pôs nas caixas o que sabe; aqui fica só o que ele não sabe.
 * Você pega o pacote ou a rua e toca na caixa certa. A resposta vira memória. Nenhuma regra aqui: a tela mostra e chama a API.
 */
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import type { CaixaNaTriagem, PacoteTriagem } from '../../application/triagem';
import { api } from '../api';
import { useOperador } from '../contexto';
import { Casas, cepBonito, plural, rotuloCaixa } from './Casas';
import { Icone } from './Icone';
import { Aviso, useCarregar } from './comum';
import './patio.css';

type Origem = NonNullable<PacoteTriagem['origem']>;
const PISTAS: [Origem, string, string][] = [
  ['pessoa', 'pela pessoa', 'Quem recebe já foi para essa caixa antes'],
  ['numero', 'pela casa', 'O número da casa está marcado no mapa'],
  ['rua', 'pela rua', 'A rua é dessa caixa'],
  ['cep', 'pelo CEP', 'O CEP decidiu'],
  ['manual', 'por você', 'Você pôs à mão'],
];
/** O que está na mão: tocar numa caixa põe lá. */
interface NaMao { rotulo: string; chave: string; por: (caixa: CaixaNaTriagem, ator: string) => Promise<string | null> }

/** Na etiqueta cabem duas linhas: o que diferencia vem primeiro ("Chatuba", não "Associação da..."). */
const nomeCurto = (n: string) => n.replace(/^(Associação (d[aeo] )?|Rua )/i, '');
const monte = (n: number) => Array.from({ length: Math.min(24, n) }, (_, i) => <i key={i} />);

/** Uma dúvida na mesa: o que é, por que não deu para decidir, e as respostas. */
function Duvida({ titulo, conta, porque, ativa, casas, onSoEstas, children }: {
  titulo: string; conta: string; porque: ReactNode; ativa: boolean; casas: PacoteTriagem[]; onSoEstas?: (ids: string[]) => void; children: ReactNode;
}) {
  const [aberta, setAberta] = useState(false);
  const [escolhidas, setEscolhidas] = useState<ReadonlySet<string>>(new Set());
  const tocar = (id: string) => {
    const s = new Set(escolhidas);
    if (!s.delete(id)) s.add(id);
    setEscolhidas(s);
  };
  return (
    <li className={`duvida ${ativa ? 'na-mao' : ''}`}>
      <div className="duvida-topo">
        <b>{titulo}</b>
        <span className="dia-monte">{monte(casas.length)}</span>
        <small>{conta}</small>
      </div>
      <p>{porque}</p>
      <div className="duvida-acoes">
        {children}
        <button type="button" className="vaga-dentro" aria-expanded={aberta} onClick={() => setAberta(!aberta)}>{aberta ? 'Esconder casas' : 'Ver casas'}</button>
      </div>
      {aberta && (
        <>
          <Casas casas={casas} escolhidas={escolhidas} onTocar={tocar} />
          {onSoEstas && escolhidas.size > 0 && <button type="button" onClick={() => onSoEstas([...escolhidas])}>Pegar só {plural(escolhidas.size, 'esta', 'estas')}</button>}
        </>
      )}
    </li>
  );
}

export function Triagem() {
  const { exigir } = useOperador();
  const dados = useCarregar(() => api.triagem(), []);
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);
  const [mao, setMao] = useState<NaMao | null>(null);
  const [aberta, setAberta] = useState<string | null>(null);
  const [pista, setPista] = useState<Origem | null>(null);
  const [escolhidas, setEscolhidas] = useState<ReadonlySet<string>>(new Set());
  const [recebeu, setRecebeu] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const v = dados.dados;
  const prateleira = useRef<HTMLDivElement>(null);
  // No celular as caixas ficam abaixo das dúvidas: pegou uma rua, a tela leva até elas.
  const naMesa = mao && !escolhidas.size ? mao.chave : null;
  useEffect(() => {
    if (naMesa && window.innerWidth <= 1180) prateleira.current?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }, [naMesa]);
  const caixas = useMemo(() => (v?.caixas ?? []).filter((c) => !c.agrupa), [v]);
  const porOrigem = (o: Origem) => (v?.colocados ?? []).filter((p) => p.origem === o);
  const naCaixa = (id: string) => (v?.colocados ?? []).filter((p) => p.caixa?.id === id);
  const maior = Math.max(1, ...caixas.map((c) => c.total));
  const nomeDe = (id: string) => rotuloCaixa(caixas.find((c) => c.id === id) ?? { numero: null, nome: '?' });

  async function por(caixa: CaixaNaTriagem, como = mao) {
    const ator = exigir();
    if (!ator || !como || enviando) return;
    setEnviando(true);
    try {
      const texto = await como.por(caixa, ator);
      if (texto === null) return;
      setMsg({ tipo: 'ok', texto });
      setMao(null);
      setEscolhidas(new Set());
      setRecebeu(caixa.id);
      window.setTimeout(() => setRecebeu(null), 700);
      dados.recarregar();
    } catch (e) {
      setMsg({ tipo: 'erro', texto: `Nada mudou: ${(e as Error).message}` });
    } finally {
      setEnviando(false);
    }
  }

  const pegarPacotes = (ids: string[], todos: PacoteTriagem[]): NaMao => {
    const lista = todos.filter((p) => ids.includes(p.id));
    return {
      chave: ids.join(), rotulo: lista.length === 1 ? `${lista[0].destinatario || 'pacote'}, ${lista[0].numero || 's/n'}` : plural(lista.length, 'pacote'),
      por: async (caixa, ator) => {
        const lembradas = lista.filter((p) => (p.origem === 'pessoa' || p.origem === 'manual') && p.caixa?.id !== caixa.id);
        if (lembradas.length && !confirm(`${plural(lembradas.length, 'pacote já tinha', 'pacotes já tinham')} caixa decidida por você. Mudar para ${caixa.nome}?`)) return null;
        let feitos = 0;
        try {
          for (const p of lista) { await api.classificarPacote(p.id, caixa.id, ator, true); feitos++; }
        } catch (e) {
          dados.recarregar();
          throw new Error(feitos ? `${feitos} de ${lista.length} já foram; parou em: ${(e as Error).message}` : (e as Error).message);
        }
        return `${plural(lista.length, 'pacote foi', 'pacotes foram')} para ${caixa.nome}. Da próxima vez, ${lista.length === 1 ? 'essa pessoa cai' : 'essas pessoas caem'} lá sozinha${lista.length === 1 ? '' : 's'}.`;
      },
    };
  };
  const pegarCep = (ruaNome: string, cep: string, n: number): NaMao => ({
    chave: `${ruaNome}|${cep}`, rotulo: `${ruaNome} com CEP ${cepBonito(cep)}`,
    por: async (caixa, ator) => {
      await api.responderCep(ruaNome, cep, caixa.id, ator);
      return `${ruaNome} com CEP ${cepBonito(cep)} é de ${caixa.nome}: ${plural(n, 'pacote', 'pacotes')} agora, e os próximos sozinhos.`;
    },
  });
  const pegarRua = (ruaNome: string, n: number): NaMao => ({
    chave: ruaNome, rotulo: `${ruaNome} inteira`,
    por: async (caixa, ator) => {
      let r = await api.classificarRua(ruaNome, caixa.id, ator);
      if (!r.ok) {
        if (!confirm(`${r.conflito.rua} já é de ${r.conflito.atual.nome}. Mudar para ${caixa.nome}?`)) return null;
        r = await api.classificarRua(ruaNome, caixa.id, ator, true);
      }
      return `${ruaNome} é de ${caixa.nome}: ${plural(n, 'pacote', 'pacotes')} agora, e os próximos sozinhos.`;
    },
  });
  const resposta = (id: string, como: NaMao) => {
    const c = caixas.find((x) => x.id === id);
    return c ? <button key={id} type="button" className="mini-caixa" disabled={enviando} onClick={() => por(c, como)}>{c.numero && <b>{c.numero}</b>}{c.nome}</button> : null;
  };
  const outra = (como: NaMao, texto = 'Outra caixa') => (
    <button type="button" aria-pressed={mao?.chave === como.chave} onClick={() => { setMsg(null); setMao(mao?.chave === como.chave ? null : como); }}>{mao?.chave === como.chave ? 'Soltar' : texto}</button>
  );

  const espera = v?.aguardandoRevisao ?? 0;
  const visiveis = caixas.filter((c) => mao || c.total > 0);
  const lista = pista ? porOrigem(pista) : [];
  const tocarCasa = (id: string) => {
    const p = v?.colocados.find((x) => x.id === id);
    if (!p?.podeMover) return setMsg({ tipo: 'erro', texto: 'Esse já está numa carga: a caixa só muda antes do repasse.' });
    const s = new Set(escolhidas);
    if (!s.delete(id)) s.add(id);
    setEscolhidas(s);
    setMao(s.size ? pegarPacotes([...s], v!.colocados) : null);
  };
  const comoCasas = (ps: PacoteTriagem[]) => ps.map((p) => ({ ...p, travada: !p.podeMover, aviso: p.podeMover ? undefined : 'já está numa carga' }));

  return (
    <section className="patio triagem">
      <div className="patio-topo">
        <h1>{!v ? 'Abrindo a mesa…' : v.totalPacotes === 0 ? 'Nenhum pacote na mesa' : espera ? `${plural(espera, 'pacote espera', 'pacotes esperam')} você dizer a caixa` : 'Tudo na caixa certa'}</h1>
        {v && (v.totalPacotes === 0 ? <a className="botao-cheio" href="#/importar">Importar pacotes</a> : !espera && <a className="botao-cheio" href="#/">Repassar no Pátio</a>)}
      </div>
      {dados.erro && <Aviso>{dados.erro}</Aviso>}
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}

      {v && v.totalPacotes > 0 && (
        <div className="dia">
          <ol className="dia-correia" aria-label="Quem decidiu a caixa">
            {PISTAS.map(([o, nome, dica]) => {
              const n = porOrigem(o).length;
              return (
                <li key={o} className={`dia-trecho t-${o} ${n ? '' : 'vazio'}`}>
                  <button type="button" title={dica} aria-pressed={pista === o} disabled={!n} onClick={() => { setPista(pista === o ? null : o); setAberta(null); setEscolhidas(new Set()); setMao(null); }}>
                    <span className="dia-monte">{monte(n)}</span>
                    <span className="dia-nome"><b key={n}>{n}</b>{nome}</span>
                  </button>
                </li>
              );
            })}
            <li className={`dia-trecho t-revisao ${espera ? '' : 'vazio'}`}>
              <a href="#duvidas" onClick={(e) => { e.preventDefault(); document.getElementById('duvidas')?.scrollIntoView({ behavior: 'smooth' }); }}>
                <span className="dia-monte">{monte(espera)}</span>
                <span className="dia-nome"><b key={espera}>{espera}</b>com você</span>
              </a>
            </li>
          </ol>
        </div>
      )}
      {pista && lista.length > 0 && (
        <div className="dentro triagem-pista">
          <p className="fraco">{PISTAS.find(([o]) => o === pista)![2]}. Está errado? Toque na casa e depois na caixa certa.</p>
          <Casas casas={comoCasas(lista)} escolhidas={escolhidas} onTocar={tocarCasa} />
        </div>
      )}

      {v && v.totalPacotes > 0 && (
        <div className="patio-chao">
          <div id="duvidas">
            <div className="zona-topo"><h2>Na mesa</h2></div>
            {espera === 0 && v.peloCep.length === 0 && <p className="mesa-limpa"><span className="pista-chegou"><Icone d="certo" /></span>Mesa limpa. O filtro resolveu tudo.</p>}
            <ul className="duvidas">
              {v.perguntasDeCep.map((q) => {
                const como = pegarCep(q.ruaNome, q.cep, q.pacotes.length);
                return (
                  <Duvida key={como.chave} titulo={q.ruaNome} conta={`${plural(q.pacotes.length, 'pacote')} · CEP ${cepBonito(q.cep)}`} casas={q.pacotes} ativa={mao?.chave === como.chave}
                    porque={q.motivo === 'lugares' ? 'Tem rua com esse nome em mais de um lugar. De qual é este CEP?' : `A rua é de ${q.opcoes[0].nome}, mas o CEP é de ${q.opcoes.slice(1).map((o) => o.nome).join(' ou ')}. Qual vale?`}>
                    {q.opcoes.map((o) => resposta(o.id, como))}
                    {outra(como)}
                  </Duvida>
                );
              })}
              {v.perguntas.map((q) => {
                const como = pegarPacotes([q.pacote.id], [q.pacote]);
                return (
                  <Duvida key={q.pacote.id} titulo={`${q.pacote.rua}, ${q.pacote.numero || 's/n'}`} conta={q.pacote.destinatario} casas={[q.pacote]} ativa={mao?.chave === como.chave}
                    porque={q.pacote.complemento ? <>O complemento diz <b>“{q.pacote.complemento}”</b>. É qual caixa?</> : 'Tem rua com esse nome em mais de um lugar, e este veio sem CEP. É qual?'}>
                    {q.opcoes.map((o) => resposta(o.id, como))}
                    {outra(como)}
                  </Duvida>
                );
              })}
              {v.semCaixa.map((g) => {
                const como = pegarRua(g.ruaNome, g.pacotes.length);
                return (
                  <Duvida key={g.ruaChave || 'sem-rua'} titulo={g.ruaNome || 'Sem rua na etiqueta'} conta={`${plural(g.pacotes.length, 'pacote')}${g.ceps.length ? ` · CEP ${g.ceps.map(cepBonito).join(', ')}` : ''}`} casas={g.pacotes}
                    ativa={mao?.chave === como.chave} onSoEstas={(ids) => { setMsg(null); setMao(pegarPacotes(ids, g.pacotes)); }}
                    porque={!g.ruaNome ? 'Abra as casas e ponha uma por uma.' : g.sugestoes.length ? 'Não conheço esta rua, e o CEP dela é de mais de uma caixa.' : 'Não conheço esta rua nem o CEP. Onde fica?'}>
                    {g.ruaNome && g.sugestoes.map((o) => resposta(o.id, como))}
                    {g.ruaNome && outra(como, g.sugestoes.length ? 'Outra caixa' : 'Pegar a rua')}
                    {g.ruaNome && <a className="botao-sec" href={`#/regioes/${encodeURIComponent(g.ruaNome)}`}>Ver no mapa</a>}
                  </Duvida>
                );
              })}
            </ul>
            {v.peloCep.length > 0 && (
              <>
                <div className="zona-topo"><h2>Entraram só pelo CEP, confira</h2></div>
                <ul className="duvidas">
                  {v.peloCep.map((q) => {
                    const como = pegarCep(q.ruaNome, q.cep, q.pacotes.length);
                    const c = caixas.find((x) => x.id === q.caixa.id);
                    return (
                      <Duvida key={como.chave} titulo={q.ruaNome} conta={`${plural(q.pacotes.length, 'pacote')} · CEP ${cepBonito(q.cep)}`} casas={q.pacotes} ativa={mao?.chave === como.chave}
                        porque={<>Rua nova para mim. Pus em <b>{rotuloCaixa(q.caixa)}</b>.</>}>
                        {c && <button type="button" className="primario" disabled={enviando} onClick={() => por(c, como)}>É isso</button>}
                        {outra(como)}
                      </Duvida>
                    );
                  })}
                </ul>
              </>
            )}
          </div>

          <div ref={prateleira}>
            <div className="zona-topo"><h2>Caixas</h2><a href="#/regioes">Áreas no mapa</a></div>
            <div className={`vagas ${mao ? 'recebendo' : ''}`}>
              {visiveis.flatMap((c) => {
                const dentro = naCaixa(c.id);
                const travadas = c.total > 0 && dentro.every((p) => !p.podeMover);
                return [
                  <div key={c.id} className={`vaga ${aberta === c.id ? 'aberta' : ''}`}>
                    <button type="button" className={`caixa ${travadas && !mao ? 'levada' : ''} ${recebeu === c.id ? 'recebeu' : ''}`} style={{ '--alto': Math.sqrt(c.total / maior) } as React.CSSProperties}
                      aria-label={mao ? `Pôr ${mao.rotulo} em ${rotuloCaixa(c)}` : `Abrir ${rotuloCaixa(c)}: ${plural(c.total, 'pacote')}`} disabled={enviando}
                      onClick={() => (mao ? por(c) : setAberta(aberta === c.id ? null : c.id))}>
                      <span className="caixa-n">{c.total}</span>
                      <span className="caixa-etiqueta">{c.numero && <b>{c.numero}</b>}<span>{nomeCurto(c.nome)}</span></span>
                    </button>
                    <button type="button" className="vaga-dentro" aria-expanded={aberta === c.id} disabled={!c.total} onClick={() => setAberta(aberta === c.id ? null : c.id)}>{c.total ? plural(new Set(dentro.map((p) => p.rua)).size, 'rua') : 'vazia'}{c.total > 0 && <Icone d="desce" />}</button>
                    {travadas && <span className="vaga-nota">em carga</span>}
                  </div>,
                  aberta === c.id && c.total > 0 && (
                    <div key={`${c.id}-dentro`} className="dentro">
                      <p className="fraco">Errado aqui? Toque na casa e depois na caixa certa.</p>
                      <Casas casas={comoCasas(dentro)} escolhidas={escolhidas} onTocar={tocarCasa} />
                    </div>
                  ),
                ];
              })}
            </div>
          </div>
        </div>
      )}
      {mao && (
        <div className="patio-escolha" role="status">
          <span><b>{mao.rotulo}</b> na mão. Toque na caixa.</span>
          <button type="button" onClick={() => { setMao(null); setEscolhidas(new Set()); }}>Soltar</button>
        </div>
      )}
      <span className="so-leitor" aria-live="polite">{recebeu ? `Entrou em ${nomeDe(recebeu)}` : ''}</span>
    </section>
  );
}
