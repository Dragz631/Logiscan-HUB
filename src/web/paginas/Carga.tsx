/** Uma CARGA aberta: a pista, as casas (a cor diz o que aconteceu em cada uma) e o próximo passo. Tocar na casa abre a ficha. */
import { useEffect, useState } from 'react';
import { api } from '../api';
import { useOperador } from '../contexto';
import { dataHora } from '../formato';
import { Casas, FichaPacote, plural } from './Casas';
import { PistaDaCarga, contas } from './Cargas';
import { FechamentoDaRota } from './Fechamento';
import { RepassarRota } from './RepassarRota';
import { Aviso, useCarregar } from './comum';
import './patio.css';

type Filtro = 'todas' | 'faltam' | 'entregues' | 'nao';

export function CargaPagina({ id }: { id: string }) {
  const { exigir } = useOperador();
  const det = useCarregar(() => api.carga(id), [id]);
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);
  const [filtro, setFiltro] = useState<Filtro>('todas');
  const [aberto, setAberto] = useState<string | null>(null);
  const [repassando, setRepassando] = useState(false);
  const naRua = det.dados?.situacao === 'EM_ROTA';
  const { recarregar } = det;
  useEffect(() => {
    if (!naRua) return;
    const t = window.setInterval(() => document.visibilityState === 'visible' && recarregar(), 15_000);
    return () => window.clearInterval(t);
  }, [naRua, recarregar]);

  if (det.erro) return <Aviso>{det.erro}</Aviso>;
  const c = det.dados;
  if (!c) return <p className="fraco">Abrindo a carga…</p>;
  const { entregues, nao, faltam } = contas(c);
  const nome = c.ajudante.nome;

  async function fazer(acao: (ator: string) => Promise<string>) {
    const ator = exigir();
    if (!ator) return;
    try {
      setMsg({ tipo: 'ok', texto: await acao(ator) });
      det.recarregar();
    } catch (e) {
      setMsg({ tipo: 'erro', texto: (e as Error).message });
    }
  }
  const baixar = () => fazer(async (ator) => {
    const { arquivo, documento } = await api.exportarCarga(id, ator);
    const url = URL.createObjectURL(new Blob([JSON.stringify(documento, null, 2)], { type: 'application/json' }));
    Object.assign(document.createElement('a'), { href: url, download: arquivo }).click();
    URL.revokeObjectURL(url);
    return `${arquivo} salvo. Abra no Street de ${nome}.`;
  });

  const grupo = (e: string): Filtro => (['EM_ROTA', 'ATRIBUIDO'].includes(e) ? 'faltam' : ['ENTREGUE', 'PRONTO_PARA_BAIXA', 'BAIXADO'].includes(e) ? 'entregues' : 'nao');
  const vistos = c.pacotes.filter((p) => filtro === 'todas' || grupo(p.estado) === filtro);

  return (
    <section className="patio">
      <p className="volta"><a href="#/cargas">Todas as cargas</a></p>
      <div className="patio-topo">
        <h1>{nome}: {c.situacao === 'MONTADA' ? `${plural(c.total, 'pacote')} para sair` : faltam ? `faltam ${faltam} de ${c.total}` : `${entregues} de ${c.total} entregues`}</h1>
        {c.situacao === 'MONTADA' && <button type="button" className="primario" onClick={() => fazer(async (a) => { await api.iniciarRota(id, a); return `${nome} saiu. O Street dele já mostra a rota.`; })}>Iniciar rota</button>}
        {c.situacao === 'EM_ROTA' && <button type="button" onClick={() => setRepassando(true)}>Passar para outro</button>}
        {c.situacao === 'CONCLUIDA' && <button type="button" className="primario" onClick={() => fazer(async (a) => { await api.finalizarRota(id, a); return `Rota finalizada. ${nome} já pode receber outra carga.`; })}>Finalizar</button>}
      </div>
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      <div className="carga-pista"><PistaDaCarga c={c} /></div>
      <div className="atalhos" role="group" aria-label="Quais casas mostrar">
        {([['todas', 'Todas', c.total], ['faltam', 'Faltam', faltam], ['entregues', 'Entregues', entregues], ['nao', 'Não entregues', nao]] as const).map(([k, r, n]) => (
          <button key={k} type="button" aria-pressed={filtro === k} disabled={!n} onClick={() => setFiltro(k)}><i className={`pingo p-${k}`} />{r}<small>{n}</small></button>
        ))}
      </div>
      <div className={`carga-casas com-ficha ${aberto ? 'aberta' : ''}`}>
        <Casas casas={vistos.map((p) => ({ id: p.id, rua: p.dados.rua, numero: p.dados.numero, destinatario: p.dados.destinatario, complemento: p.dados.complemento, estado: p.estado }))} escolhidas={new Set(aberto ? [aberto] : [])} onTocar={(x) => setAberto(aberto === x ? null : x)} />
        {aberto && <FichaPacote key={aberto} id={aberto} onFechar={() => setAberto(null)} onMudou={det.recarregar} />}
      </div>
      {(c.situacao === 'CONCLUIDA' || c.situacao === 'FINALIZADA') && <FechamentoDaRota cargaId={c.id} abertoInicial={c.situacao === 'CONCLUIDA'} />}
      <details className="plano-b">
        <summary>O que aconteceu com esta carga</summary>
        <p className="fraco">{c.codigo}, montada {dataHora(c.criadaEm)} por {c.criadaPor}.</p>
        <ol className="timeline">
          {c.historico.map((e) => (
            <li key={e.id}><time>{dataHora(e.ocorridoEm)}</time><div><b>{e.descricao}</b><div className="fraco">por {e.ator}</div>
              {e.tipo === 'RETORNO_RECEBIDO' && e.dados.recusados.length > 0 && <ul className="motivos">{e.dados.recusados.map((r) => <li key={r.idEventoStreet}>{r.codigo || r.idEventoStreet}: {r.motivo}</li>)}</ul>}
            </div></li>
          ))}
        </ol>
        {faltam > 0 && <p><button type="button" onClick={baixar}>Salvar arquivo para levar sem internet</button></p>}
      </details>
      {repassando && <RepassarRota cargaId={c.id} de={nome} onFechar={() => setRepassando(false)} onFeito={(texto) => { setRepassando(false); setMsg({ tipo: 'ok', texto }); det.recarregar(); }} />}
    </section>
  );
}
