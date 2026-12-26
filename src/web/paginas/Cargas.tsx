/**
 * CARGAS — o que cada ajudante está levando agora, e o próximo passo de cada carga: sair, acompanhar ou finalizar.
 * A carga nasce no Pátio, quando a caixa é entregue. Montar à mão e trocar arquivo ficam no fim: são o plano B.
 */
import { useEffect, useState } from 'react';
import type { ResultadoRetorno, ResumoCarga } from '../../application/cargas';
import type { Pacote } from '../../domain/pacote';
import { api } from '../api';
import { ir, useOperador } from '../contexto';
import { dataHora } from '../formato';
import { Casas, plural } from './Casas';
import { Icone } from './Icone';
import { Aviso, useCarregar } from './comum';
import './patio.css';

export const ROTULO_SITUACAO = { MONTADA: 'No galpão', EM_ROTA: 'Na rua', CONCLUIDA: 'Voltou', FINALIZADA: 'Finalizada' } as const;

export function contas(c: Pick<ResumoCarga, 'porEstado' | 'total'>) {
  const e = c.porEstado;
  const entregues = (e.ENTREGUE ?? 0) + (e.PRONTO_PARA_BAIXA ?? 0) + (e.BAIXADO ?? 0);
  const nao = c.total - entregues - (e.EM_ROTA ?? 0) - (e.ATRIBUIDO ?? 0);
  return { entregues, nao, faltam: c.total - entregues - nao };
}

/** A pilha anda pela pista conforme entrega, e encolhe. */
export function PistaDaCarga({ c }: { c: ResumoCarga }) {
  const { entregues, nao, faltam } = contas(c);
  const parte = c.total ? (entregues + nao) / c.total : 0;
  const acabou = faltam === 0 && c.total > 0;
  return (
    <div className="pista-rua" role="img" aria-label={`${entregues} entregues, ${nao} não entregues, faltam ${faltam}`}>
      <span className="pista-feito" style={{ transform: `scaleX(${parte})` }} />
      <span className="pista-pilha" style={{ left: `${parte * 100}%`, translate: `${-parte * 100}% 0` }}>
        {acabou ? <span className="pista-chegou"><Icone d="certo" /></span> : Array.from({ length: Math.min(12, faltam) }, (_, i) => <i key={i} />)}
      </span>
      {nao > 0 && <span className="pista-voltam">{plural(nao, 'volta', 'voltam')}</span>}
    </div>
  );
}

export function Cargas() {
  const { exigir } = useOperador();
  const cargas = useCarregar(() => api.cargas(), []);
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);
  const [fazendo, setFazendo] = useState('');
  const { recarregar } = cargas;
  useEffect(() => {
    const t = window.setInterval(() => document.visibilityState === 'visible' && recarregar(), 15_000);
    return () => window.clearInterval(t);
  }, [recarregar]);

  async function fazer(c: ResumoCarga, acao: (ator: string) => Promise<unknown>, texto: string) {
    const ator = exigir();
    if (!ator) return;
    setFazendo(c.id);
    try {
      await acao(ator);
      setMsg({ tipo: 'ok', texto });
      cargas.recarregar();
    } catch (e) {
      setMsg({ tipo: 'erro', texto: (e as Error).message });
    } finally {
      setFazendo('');
    }
  }

  const todas = cargas.dados ?? [];
  const de = (s: ResumoCarga['situacao']) => todas.filter((c) => c.situacao === s);
  const [prontas, naRua, voltou, fim] = [de('MONTADA'), de('EM_ROTA'), de('CONCLUIDA'), de('FINALIZADA')];
  const ativas = prontas.length + naRua.length + voltou.length;
  const titulo = [prontas.length && `${plural(prontas.length, 'carga')} para sair`, naRua.length && `${naRua.length} na rua`, voltou.length && `${voltou.length} para finalizar`].filter(Boolean).join(', ');

  const linha = (c: ResumoCarga) => {
    const { entregues, faltam } = contas(c);
    const nome = c.ajudante.nome;
    return (
      <li key={c.id} className={`pista ${c.situacao}`}>
        <a className="pista-quem" href={`#/cargas/${c.id}`}>
          <b>{nome}</b>
          <span>{c.situacao === 'MONTADA' ? `${plural(c.total, 'pacote')} em ${plural(c.ruas.length, 'rua')}` : `${entregues} de ${c.total}${faltam ? '' : ', acabou'}`}</span>
        </a>
        <PistaDaCarga c={c} />
        <div className="pista-acao">
          {c.situacao === 'MONTADA' && <button type="button" className="primario" disabled={!!fazendo} onClick={() => fazer(c, (a) => api.iniciarRota(c.id, a), `${nome} saiu com ${plural(c.total, 'pacote')}. O Street dele já mostra a rota.`)}>{fazendo === c.id ? 'Saindo…' : 'Iniciar rota'}</button>}
          {c.situacao === 'EM_ROTA' && <a className="botao-sec" href={`#/cargas/${c.id}`}>Acompanhar</a>}
          {c.situacao === 'CONCLUIDA' && <button type="button" className="primario" disabled={!!fazendo} onClick={() => fazer(c, (a) => api.finalizarRota(c.id, a), `Rota de ${nome} finalizada. Ele já pode receber outra carga.`)}>{fazendo === c.id ? 'Finalizando…' : 'Finalizar'}</button>}
        </div>
        <p className="pista-nota"><span>{c.codigo}</span><span>{c.rotaIniciadaEm ? `saiu ${dataHora(c.rotaIniciadaEm)}` : `montada ${dataHora(c.criadaEm)}`}</span></p>
      </li>
    );
  };

  return (
    <section className="patio">
      <div className="patio-topo">
        <h1>{!cargas.dados ? 'Abrindo as cargas…' : ativas ? titulo : 'Ninguém está com carga agora'}</h1>
        {cargas.dados && <a className={prontas.length || voltou.length ? 'botao-sec' : 'botao-cheio'} href="#/">Montar carga no Pátio</a>}
      </div>
      {cargas.erro && <Aviso>{cargas.erro}</Aviso>}
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      {cargas.dados && !ativas && <p className="patio-vazio">A carga nasce no Pátio: toque nas caixas, entregue a um ajudante e ela aparece aqui com o próximo passo.</p>}
      {ativas > 0 && (
        <div className="pistas soltas">
          {([['Para sair', prontas], ['Na rua', naRua], ['Voltou, falta finalizar', voltou]] as const).map(([t, l]) => l.length > 0 && <div key={t}><h2>{t}</h2><ul>{l.map(linha)}</ul></div>)}
        </div>
      )}
      {fim.length > 0 && (
        <>
          <h2 className="titulo-solto">Últimas finalizadas</h2>
          <ul className="cargas-fim">
            {fim.slice(0, 12).map((c) => {
              const { entregues, nao } = contas(c);
              return (
                <li key={c.id}>
                  <a href={`#/cargas/${c.id}`}>
                    <b>{c.ajudante.nome}</b>
                    <span className="rota-barra" role="img" aria-label={`${entregues} de ${c.total} entregues`}><i className="ok" style={{ width: `${(entregues / Math.max(1, c.total)) * 100}%` }} /><i className="nao" style={{ width: `${(nao / Math.max(1, c.total)) * 100}%` }} /></span>
                    <span>{entregues} de {c.total}</span>
                    <small>{dataHora(c.finalizadaEm)}</small>
                  </a>
                </li>
              );
            })}
          </ul>
        </>
      )}
      <PlanoB onMudou={cargas.recarregar} />
    </section>
  );
}

/** Sem internet na rua, ou pacote dado à mão no Inventário: aqui a carga é montada e o arquivo do Street é recebido. */
function PlanoB({ onMudou }: { onMudou: () => void }) {
  const { exigir } = useOperador();
  const ajudantes = useCarregar(() => api.ajudantes(), []);
  const [ajudanteId, setAjudanteId] = useState('');
  const [prontos, setProntos] = useState<Pacote[] | null>(null);
  const [marcados, setMarcados] = useState<ReadonlySet<string>>(new Set());
  const [erro, setErro] = useState<string | null>(null);
  const [retorno, setRetorno] = useState<ResultadoRetorno | { ok: false; erros: string[] } | null>(null);

  useEffect(() => {
    setProntos(null);
    if (!ajudanteId) return;
    let vale = true;
    api.prontosParaCarga(ajudanteId).then((l) => { if (vale) { setProntos(l); setMarcados(new Set(l.map((p) => p.id))); } }).catch((e: Error) => vale && setErro(e.message));
    return () => { vale = false; };
  }, [ajudanteId]);

  async function criar() {
    const ator = exigir();
    if (!ator) return;
    try {
      ir(`/cargas/${(await api.criarCarga(ajudanteId, [...marcados], ator)).id}`);
    } catch (e) {
      setErro((e as Error).message);
    }
  }
  async function receber(arquivo: File | undefined) {
    if (!arquivo) return;
    try {
      setRetorno(await api.receberRetorno(arquivo.name, await arquivo.text()));
      onMudou();
    } catch (e) {
      setRetorno({ ok: false, erros: [(e as Error).message] });
    }
  }
  const tocar = (id: string) => {
    const s = new Set(marcados);
    if (!s.delete(id)) s.add(id);
    setMarcados(s);
  };

  return (
    <details className="plano-b">
      <summary>Montar à mão ou receber arquivo do Street</summary>
      {erro && <Aviso>{erro}</Aviso>}
      <div className="plano-b-dentro">
        <div>
          <h3>Montar à mão</h3>
          <p className="fraco">Para pacote que você deu direto a um ajudante no Inventário.</p>
          <select aria-label="Ajudante" value={ajudanteId} onChange={(e) => setAjudanteId(e.target.value)}>
            <option value="">Escolha o ajudante</option>
            {ajudantes.dados?.filter((a) => a.ativo).map((a) => <option key={a.id} value={a.id}>{a.nome}</option>)}
          </select>
          {prontos?.length === 0 && <p>Ele não tem pacote solto. <a href="#/inventario">Dar pacotes no Inventário</a></p>}
          {!!prontos?.length && (
            <>
              <Casas casas={prontos.map((p) => ({ id: p.id, rua: p.dados.rua, numero: p.dados.numero, destinatario: p.dados.destinatario, complemento: p.dados.complemento }))} escolhidas={marcados} onTocar={tocar} />
              <button type="button" className="primario" disabled={!marcados.size} onClick={criar}>Montar com {plural(marcados.size, 'pacote')}</button>
            </>
          )}
        </div>
        <div>
          <h3>Receber arquivo</h3>
          <p className="fraco">Se o Street ficou sem internet, ele salva um arquivo. Mandar de novo não duplica nada.</p>
          <label className="upload"><input type="file" accept=".json,application/json" onChange={(e) => receber(e.target.files?.[0])} /><span>Escolher arquivo</span></label>
          {retorno && !retorno.ok && <Aviso><b>Não deu para ler:</b><ul>{retorno.erros.map((e) => <li key={e}>{e}</li>)}</ul></Aviso>}
          {retorno?.ok && (
            <Aviso tipo={retorno.recusados.length ? 'erro' : 'ok'}>
              {plural(retorno.aceitos, 'registro novo', 'registros novos')}, {plural(retorno.repetidos, 'já estava', 'já estavam')} aqui.
              {retorno.recusados.length > 0 && <ul>{retorno.recusados.map((r) => <li key={r.idEventoStreet}>{r.codigo || r.idEventoStreet}: {r.motivo}</li>)}</ul>}
            </Aviso>
          )}
        </div>
      </div>
    </details>
  );
}
