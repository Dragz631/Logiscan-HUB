import { useState } from 'react';
import { rotuloDestino } from '../../domain/destinoPacote';
import { api } from '../api';
import { useOperador } from '../contexto';
import { ROTULO_REQUISITO } from '../../domain/confirmacao';
import { dataHora, diaCurto } from '../formato';
import { useFoto } from '../fotos';
import { Aviso, Estado, useCarregar } from './comum';
import { nomeDaTransportadora } from '../../domain/transportadora';
import type { ProvaDoPacote } from '../../application/provas';

export function PacotePagina({ id }: { id: string }) {
  const { exigir } = useOperador();
  const det = useCarregar(() => api.pacote(id), [id]);
  const ajudantes = useCarregar(() => api.ajudantes(), []);
  const [alvo, setAlvo] = useState('');
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);

  if (det.erro) return <Aviso>{det.erro}</Aviso>;
  const d = det.dados;
  if (!d) return <p className="fraco">Carregando…</p>;
  const p = d.pacote;

  async function entregar() {
    const ator = exigir();
    if (!ator || !alvo) return;
    try {
      await api.entregar([p.id], alvo, ator);
      setMsg({ tipo: 'ok', texto: 'Responsabilidade transferida.' });
      setAlvo('');
      det.recarregar();
    } catch (e) {
      setMsg({ tipo: 'erro', texto: (e as Error).message });
    }
  }
  async function escolherDestino(destinoId: string | null) {
    const ator = exigir();
    if (!ator) return;
    try {
      det.setDados(await api.confirmarDestino(p.id, destinoId, ator));
    } catch (e) {
      setMsg({ tipo: 'erro', texto: (e as Error).message });
    }
  }

  return (
    <section>
      <p><a href="#/inventario">← Inventário</a></p>
      <h1 className="codigo">{p.codigo}</h1>
      <p className="fraco">
        {nomeDaTransportadora(p.transportadora)} · entrou em {dataHora(p.criadoEm)}
        {d.lote && (
          <>
            {' '}· <a href={`#/importacoes/${d.lote.id}`}>{d.lote.arquivo}</a>
            {p.origem.card !== null && `, card ${p.origem.card + 1}`} do print {p.origem.arquivo}
          </>
        )}
      </p>
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}

      <div className="cartoes">
        <div className="cartao">
          <h3>Status</h3>
          <Estado estado={p.estado} />
          {p.retornadoDe && (
            <span className="chip retornado" title={`Carga ${p.retornadoDe.carga}, com ${p.retornadoDe.ajudante}`}>
              Retornado · do dia {diaCurto(p.retornadoDe.dia)}
            </span>
          )}
          {p.pendencias.length > 0 && <span className="selo alerta">revisão pendente</span>}
          {p.confirmacaoEntrega && (
            <p className="fraco">
              Confirmação da entrega: <b>{p.confirmacaoEntrega.status === 'COMPLETA' ? 'completa' : 'incompleta'}</b>
              {p.confirmacaoEntrega.faltando.length > 0 &&
                ` — falta: ${p.confirmacaoEntrega.faltando.map((f) => ROTULO_REQUISITO[f]).join(', ')}`}
            </p>
          )}
          {p.motivoInsucesso && <p className="fraco">Motivo do insucesso: <b>{p.motivoInsucesso}</b></p>}
          {p.cargaId && (
            <p className="fraco">
              Carga: <a href={`#/cargas/${p.cargaId}`}>ver carga</a>
            </p>
          )}
        </div>
        <div className="cartao">
          <h3>Com quem está</h3>
          <p className="grande">{d.responsavel?.nome ?? <span className="fraco">No galpão (sem responsável)</span>}</p>
          {p.estado === 'NAO_ATRIBUIDO' || (p.estado === 'ATRIBUIDO' && !p.cargaId) ? (
          <div className="linha">
            <select value={alvo} onChange={(e) => setAlvo(e.target.value)}>
              <option value="">{d.responsavel ? 'Passar para…' : 'Entregar a…'}</option>
              {ajudantes.dados
                ?.filter((a) => a.id !== p.responsavelId)
                .map((a) => (
                  <option key={a.id} value={a.id}>{a.nome}</option>
                ))}
            </select>
            <button type="button" className="primario" disabled={!alvo} onClick={entregar}>
              Entregar ao ajudante
            </button>
          </div>
          ) : (
            <p className="fraco">Em carga, na rua ou com desfecho: a responsabilidade segue a carga.</p>
          )}
        </div>
        <div className="cartao">
          <h3>Destinatário (etiqueta)</h3>
          <p className="grande">{p.dados.destinatario || '—'}</p>
          <p className="fraco">Quem recebeu de fato será registrado na entrega.</p>
        </div>
      </div>

      <div className="cartoes">
        <div className="cartao">
          <h3>Endereço (como veio)</h3>
          <p>
            {p.dados.rua}
            {p.dados.ruaDetalhe && <span className="fraco"> ({p.dados.ruaDetalhe})</span>}, {p.dados.numero || 'S/N'}
            {p.dados.complemento && ` — ${p.dados.complemento}`}
          </p>
          <p className="fraco">
            {p.dados.bairro} · {p.dados.cidade}/{p.dados.uf} · CEP {p.dados.cep}
          </p>
        </div>
        <div className="cartao">
          <h3>Destino</h3>
          {d.destino ? (
            <p>{rotuloDestino(d.destino)}</p>
          ) : d.candidatos.length > 0 ? (
            <>
              <p>Mesmo número com mais de um local conhecido. Qual é o deste pacote?</p>
              <div className="escolha vertical">
                {d.candidatos.map((c) => (
                  <button type="button" key={c.id} onClick={() => escolherDestino(c.id)}>{rotuloDestino(c)}</button>
                ))}
                <button type="button" onClick={() => escolherDestino(null)}>É outro local (endereço simples)</button>
              </div>
            </>
          ) : (
            <p className="fraco">Sem destino (endereço sem rua).</p>
          )}
          {d.mesmoDestino.length > 0 && (
            <p className="fraco">
              Outros pacotes neste destino:{' '}
              {d.mesmoDestino.map((o, n) => (
                <span key={o.id}>
                  {n > 0 && ', '}
                  <a href={`#/pacotes/${o.id}`}>{o.codigo}</a> ({o.destinatario})
                </span>
              ))}
            </p>
          )}
        </div>
      </div>

      <FotosDoPacote id={p.id} versao={p.versao} />

      <h2>O que aconteceu</h2>
      <ol className="timeline">
        {d.timeline.map((e) => (
          <li key={e.id}>
            <time>{dataHora(e.ocorridoEm)}</time>
            <div>
              <b>{e.descricao}</b>
              {e.aviso && <div className="selo alerta">{e.aviso}</div>}
              {(e.tipo === 'ENTREGA_REGISTRADA' || e.tipo === 'INSUCESSO_REGISTRADO') && e.dados.texto && (
                <details className="texto-enviado">
                  <summary>Texto enviado ao cliente</summary>
                  <pre>{e.dados.texto}</pre>
                </details>
              )}
              <div className="fraco">
                por {e.ator} · {e.origem}
              </div>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

const NOME_DA_FOTO = { FOTO_PACOTE: 'Pacote', FOTO_LOCAL: 'Local', FOTO_ENTRADA: 'Entrada' } as const;

/** As fotos da entrega (a prova na acareação). Se já saíram do HUB, vêm do arquivo do Telegram na hora de abrir. */
function FotosDoPacote({ id, versao }: { id: string; versao: number }) {
  const provas = useCarregar(() => api.provas(id), [id, versao]);
  const porFoto = new Map<string, ProvaDoPacote[]>();
  for (const x of provas.dados ?? []) porFoto.set(x.sha256, [...(porFoto.get(x.sha256) ?? []), x]);
  if (porFoto.size === 0) return null;
  return (
    <>
      <h2>Fotos da entrega</h2>
      <div className="fotos-do-pacote">
        {[...porFoto.values()].map((papeis) => <FotoGuardada key={papeis[0].sha256} pacoteId={id} papeis={papeis} />)}
      </div>
    </>
  );
}

function FotoGuardada({ pacoteId, papeis }: { pacoteId: string; papeis: ProvaDoPacote[] }) {
  const [x] = papeis;
  return (
    <figure>
      {x.onde === 'APAGADA' ? <p className="fraco">Passou do prazo e foi apagada</p> : <ImagemGuardada pacoteId={pacoteId} sha256={x.sha256} />}
      <figcaption>
        <b>{papeis.map((p) => NOME_DA_FOTO[p.tipo]).join(' e ')}</b>
        <span className="fraco">{x.enviadoPor}, {dataHora(x.tiradaEm)}{x.onde === 'ARQUIVO' && ' · no Telegram'}</span>
      </figcaption>
    </figure>
  );
}

function ImagemGuardada({ pacoteId, sha256 }: { pacoteId: string; sha256: string }) {
  const { url, erro, tentarDeNovo } = useFoto(pacoteId, sha256);
  if (url) return <a href={url} target="_blank" rel="noreferrer"><img src={url} alt="Foto da entrega" /></a>;
  if (erro) return <div className="foto-erro"><p>{erro}</p><button type="button" onClick={tentarDeNovo}>Tentar de novo</button></div>;
  return <div className="foto-vindo" aria-label="Buscando a foto" />;
}
