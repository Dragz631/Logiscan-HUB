/** Peças que se repetem nas telas: a CASA (um quadrado por pacote, clicável) e a FICHA do pacote (abre ao lado, com o que dá para fazer). */
import { useState } from 'react';
import type { EstadoPacote } from '../../domain/pacote';
import { api } from '../api';
import { useOperador } from '../contexto';
import { dataHora } from '../formato';
import { useFoto } from '../fotos';
import { Aviso, Estado, useCarregar } from './comum';
import './telas.css';

export const plural = (n: number, um: string, varios = `${um}s`) => `${n} ${n === 1 ? um : varios}`;
export const rotuloCaixa = (c: { numero: string | null; nome: string }) => (c.numero ? `${c.numero} · ${c.nome}` : c.nome);
export const cepBonito = (c: string) => (c.length === 8 ? `${c.slice(0, 5)}-${c.slice(5)}` : c);
const ordem = (n: string) => Number(/\d+/.exec(n)?.[0] ?? 99_999);

export interface Casa { id: string; rua: string; numero: string; destinatario: string; complemento: string; estado?: EstadoPacote; travada?: boolean; aviso?: string }

/** As casas separadas por rua, em ordem de número. Tocar abre ou escolhe: quem usa decide. */
export function Casas({ casas, escolhidas, onTocar, limite = 400 }: { casas: Casa[]; escolhidas: ReadonlySet<string>; onTocar: (id: string) => void; limite?: number }) {
  const [quantas, setQuantas] = useState(limite);
  const ruas = new Map<string, Casa[]>();
  for (const c of [...casas].sort((a, b) => a.rua.localeCompare(b.rua, 'pt-BR', { numeric: true }) || ordem(a.numero) - ordem(b.numero)).slice(0, quantas)) ruas.set(c.rua, [...(ruas.get(c.rua) ?? []), c]);
  return (
    <div className="casas-ruas">
      {[...ruas].map(([rua, lista]) => (
        <div key={rua} className="casas-rua">
          <h3>{rua} <small>{lista.length}</small></h3>
          <div className="casas">
            {lista.map((c) => (
              <button key={c.id} type="button" className={`casa ${c.estado ?? ''} ${c.travada ? 'travada' : ''}`} aria-pressed={escolhidas.has(c.id)} onClick={() => onTocar(c.id)} title={[c.destinatario, c.complemento, c.aviso].filter(Boolean).join(' · ')}>
                <b>{c.numero || 's/n'}</b>
                <span>{c.destinatario.split(' ')[0] || 'sem nome'}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
      {casas.length > quantas && <button type="button" onClick={() => setQuantas(quantas + limite)}>Mostrar mais {Math.min(limite, casas.length - quantas)}</button>}
    </div>
  );
}

function Foto({ pacoteId, sha }: { pacoteId: string; sha: string }) {
  const f = useFoto(pacoteId, sha);
  if (f.erro) return <button type="button" className="ficha-foto" onClick={f.tentarDeNovo}>Não abriu. Tentar de novo</button>;
  return f.url ? <a className="ficha-foto" href={f.url} target="_blank" rel="noreferrer"><img src={f.url} alt="Foto da entrega" /></a> : <span className="ficha-foto" aria-busy="true" />;
}

/** A ficha do pacote com as ações que valem para ele agora. */
export function FichaPacote({ id, onFechar, onMudou }: { id: string; onFechar: () => void; onMudou: () => void }) {
  const { exigir } = useOperador();
  const det = useCarregar(() => api.pacote(id), [id]);
  const provas = useCarregar(() => api.provas(id), [id]);
  const regioes = useCarregar(() => api.mapaRegioes(), []);
  const ajudantes = useCarregar(() => api.ajudantes(), []);
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);
  const d = det.dados;
  const todas = regioes.dados?.regioes ?? [];
  const caixas = todas.filter((c) => !todas.some((x) => x.paiId === c.id));

  async function fazer(acao: (ator: string) => Promise<unknown>, texto: string) {
    const ator = exigir();
    if (!ator) return;
    try {
      await acao(ator);
      setMsg({ tipo: 'ok', texto });
      det.recarregar();
      onMudou();
    } catch (e) {
      setMsg({ tipo: 'erro', texto: (e as Error).message });
    }
  }

  const p = d?.pacote;
  const noGalpao = !!p && p.cargaId === null && ['NAO_ATRIBUIDO', 'ATRIBUIDO', 'RETORNADO'].includes(p.estado);
  return (
    <aside className="ficha-pacote" aria-label="Ficha do pacote">
      <button type="button" className="ficha-fechar" onClick={onFechar}>Fechar</button>
      {det.erro && <Aviso>{det.erro}</Aviso>}
      {!p ? <p className="fraco">Abrindo…</p> : (
        <>
          <p className="ficha-numero">{p.dados.numero || 's/n'}</p>
          <h2>{p.dados.rua}</h2>
          <p>{p.dados.destinatario || 'Sem nome'}{p.dados.complemento && <><br />{p.dados.complemento}</>}</p>
          <p className="fraco"><span className="codigo">{p.codigo}</span>{p.dados.cep && ` · CEP ${cepBonito(p.dados.cep.replace(/\D/g, ''))}`}</p>
          <p><Estado estado={p.estado} /> {d.responsavel ? `com ${d.responsavel.nome}` : 'no galpão'}{p.motivoInsucesso && ` · ${p.motivoInsucesso}`}</p>
          {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
          {noGalpao && (
            <div className="ficha-acoes">
              <select aria-label="Mudar de caixa" value="" onChange={(e) => { const c = caixas.find((x) => x.id === e.target.value); if (c) fazer((ator) => api.classificarPacote(p.id, c.id, ator, true), `Foi para ${rotuloCaixa(c)}. O HUB lembra desta pessoa lá.`); }}>
                <option value="">Mudar de caixa</option>
                {caixas.map((c) => <option key={c.id} value={c.id}>{rotuloCaixa(c)}</option>)}
              </select>
              <select aria-label="Entregar a um ajudante" value="" onChange={(e) => { const a = ajudantes.dados?.find((x) => x.id === e.target.value); if (a) fazer((ator) => api.entregar([p.id], a.id, ator), `Está com ${a.nome}. Falta montar a carga dele em Cargas.`); }}>
                <option value="">Dar a um ajudante</option>
                {ajudantes.dados?.filter((a) => a.ativo && a.id !== p.responsavelId).map((a) => <option key={a.id} value={a.id}>{a.nome}</option>)}
              </select>
            </div>
          )}
          {!!provas.dados?.length && <div className="ficha-fotos">{provas.dados.map((f) => <Foto key={f.sha256} pacoteId={p.id} sha={f.sha256} />)}</div>}
          <ol className="ficha-historia">
            {d.timeline.slice(-5).reverse().map((e) => <li key={e.id}><time>{dataHora(e.ocorridoEm)}</time>{e.descricao}</li>)}
          </ol>
          <div className="linha">
            {p.cargaId && <a className="botao-sec" href={`#/cargas/${p.cargaId}`}>Ver a carga</a>}
            <a className="botao-sec" href={`#/pacotes/${p.id}`}>História completa</a>
          </div>
        </>
      )}
    </aside>
  );
}
