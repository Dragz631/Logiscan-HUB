/** DIAS — o calendário das entregas. Cada dia enche conforme o que foi entregue; tocar abre quem entregou quanto e o relatório. */
import { useEffect, useMemo, useState } from 'react';
import type { RelatorioDoDia } from '../../application/fechamento';
import type { Dia } from '../../domain/dias';
import { api } from '../api';
import { copiarTexto, imprimirTexto } from '../copiar';
import { dataHora } from '../formato';
import { plural } from './Casas';
import { Icone } from './Icone';
import { Aviso, useCarregar } from './comum';
import './patio.css';
import './telas.css';

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const SEMANA = ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'];
const chave = (ano: number, mes: number, dia: number) => `${ano}-${String(mes + 1).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
const voltaram = (d: Dia) => d.resumo.totais.amanha + d.resumo.totais.galpao;

export function Dias() {
  const dias = useCarregar(() => api.dias(), []);
  const [mes, setMes] = useState<{ ano: number; mes: number } | null>(null);
  const [escolhido, setEscolhido] = useState<string | null>(null);
  const porData = useMemo(() => {
    const m = new Map<string, Dia[]>();
    for (const d of dias.dados ?? []) m.set(d.dataRef, [...(m.get(d.dataRef) ?? []), d]);
    return m;
  }, [dias.dados]);
  useEffect(() => {
    if (!dias.dados || mes) return;
    const ref = [...dias.dados].map((d) => d.dataRef).sort().at(-1);
    const [ano, m] = (ref ?? new Date().toISOString().slice(0, 10)).split('-').map(Number);
    setMes({ ano, mes: m - 1 });
    if (ref) setEscolhido(ref);
  }, [dias.dados, mes]);
  if (dias.erro) return <Aviso>{dias.erro}</Aviso>;
  if (!dias.dados || !mes) return <p className="fraco">Abrindo o calendário…</p>;

  const prefixo = chave(mes.ano, mes.mes, 1).slice(0, 7);
  const contam = dias.dados.filter((d) => d.historico && d.dataRef.startsWith(prefixo));
  const entregues = contam.reduce((n, d) => n + d.resumo.totais.entregues, 0);
  const maior = Math.max(1, ...dias.dados.map((d) => d.resumo.totais.entregues));
  const quantos = new Date(mes.ano, mes.mes + 1, 0).getDate();
  const recuo = (new Date(mes.ano, mes.mes, 1).getDay() + 6) % 7;
  const andar = (n: number) => { const d = new Date(mes.ano, mes.mes + n, 1); setMes({ ano: d.getFullYear(), mes: d.getMonth() }); };
  const abertos = escolhido ? (porData.get(escolhido) ?? []) : [];

  return (
    <section className="patio">
      <div className="patio-topo">
        <h1>{entregues ? `${plural(entregues, 'entrega')} em ${plural(new Set(contam.map((d) => d.dataRef)).size, 'dia')} de ${MESES[mes.mes]}` : `Nenhum dia fechado em ${MESES[mes.mes]}`}</h1>
        <a className="botao-cheio" href="#/novo-dia">Fechar o dia de hoje</a>
      </div>
      <div className="dias-mesa">
        <div>
          <div className="zona-topo">
            <h2>{MESES[mes.mes]} de {mes.ano}</h2>
            <span className="linha sem-margem"><button type="button" aria-label="Mês anterior" onClick={() => andar(-1)}>Antes</button><button type="button" aria-label="Próximo mês" onClick={() => andar(1)}>Depois</button></span>
          </div>
          <div className="calendario">
            {SEMANA.map((s) => <span key={s} className="calendario-semana">{s}</span>)}
            {Array.from({ length: quantos }, (_, i) => {
              const k = chave(mes.ano, mes.mes, i + 1);
              const doDia = porData.get(k) ?? [];
              const n = doDia.reduce((x, d) => x + d.resumo.totais.entregues, 0);
              const v = doDia.reduce((x, d) => x + voltaram(d), 0);
              const teste = doDia.length > 0 && doDia.every((d) => !d.historico);
              return (
                <button key={k} type="button" className={`dia-quadro ${teste ? 'teste' : ''}`} style={{ '--cheio': n / maior, ...(i === 0 ? { gridColumnStart: recuo + 1 } : {}) } as React.CSSProperties}
                  aria-pressed={escolhido === k} disabled={!doDia.length} onClick={() => setEscolhido(k)} aria-label={doDia.length ? `Dia ${i + 1}: ${n} entregues, ${v} voltaram${teste ? ', dia de teste' : ''}` : `Dia ${i + 1}, não fechado`}>
                  <small>{i + 1}</small>{doDia.length > 0 && <b>{n}</b>}{v > 0 && <em>{v}</em>}
                </button>
              );
            })}
          </div>
          <p className="dia-escala">Quanto mais cheio, mais entregas. O número pequeno embaixo é quantos voltaram. Tracejado é dia de teste e não entra na conta.</p>
        </div>
        <div>
          {abertos.map((d) => <DiaAberto key={d.id} d={d} />)}
          {!abertos.length && <p className="patio-vazio">{dias.dados.length ? 'Toque num dia para ver quem entregou.' : 'Quando você fechar o primeiro dia, ele aparece aqui com o total de cada ajudante.'}</p>}
        </div>
      </div>
    </section>
  );
}

function DiaAberto({ d }: { d: Dia }) {
  const [rel, setRel] = useState<RelatorioDoDia | null>(null);
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);
  const cargas = [...d.resumo.cargas].sort((a, b) => b.entregues - a.entregues);
  const maior = Math.max(1, ...cargas.map((c) => c.pacotes));
  const t = d.resumo.totais;
  async function relatorio(usar: (r: RelatorioDoDia) => Promise<void> | void) {
    try {
      const r = rel ?? (await api.relatorioDoDia(d.id));
      setRel(r);
      await usar(r);
    } catch (e) {
      setMsg({ tipo: 'erro', texto: (e as Error).message });
    }
  }
  return (
    <article className="dia-aberto">
      <h2>{d.dataRef.slice(8, 10)}/{d.dataRef.slice(5, 7)}{d.historico ? '' : ', dia de teste'}</h2>
      <p className="dia-frase"><b>{t.entregues}</b> entregues{voltaram(d) > 0 && <>, <b className="voltou-n">{voltaram(d)}</b> {voltaram(d) === 1 ? 'voltou' : 'voltaram'}</>}</p>
      <ul className="dia-barras">
        {cargas.map((c) => (
          <li key={c.cargaId}>
            <a href={`#/cargas/${c.cargaId}`} title={c.caixas.join(', ')}>
              <span><b>{c.ajudante.nome}</b> {c.situacao === 'MONTADA' ? 'não saiu' : `${c.entregues} de ${c.pacotes}`}{c.situacao === 'EM_ROTA' && c.sobras === 0 && <Icone d="certo" />}</span>
              <span className="rota-barra" style={{ width: `${Math.max(12, (c.pacotes / maior) * 100)}%` }}><i className="ok" style={{ width: `${(c.entregues / Math.max(1, c.pacotes)) * 100}%` }} /><i className="nao" style={{ width: `${(c.sobras / Math.max(1, c.pacotes)) * 100}%` }} /></span>
              <small>{c.caixas.join(', ')}{c.destino && c.sobras > 0 && ` · ${c.destino === 'amanha' ? 'o resto ficou para o outro dia' : 'o resto voltou ao galpão'}`}</small>
            </a>
          </li>
        ))}
      </ul>
      {!cargas.length && <p className="fraco">Ninguém saiu com carga nesse dia.</p>}
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      {cargas.some((c) => c.situacao === 'EM_ROTA') && (
        <div className="linha">
          <button type="button" className="primario" onClick={() => relatorio(async (r) => setMsg((await copiarTexto(r.texto)) ? { tipo: 'ok', texto: 'Copiado. É só colar no grupo.' } : { tipo: 'erro', texto: 'O navegador não deixou copiar. Use Imprimir.' }))}>Copiar relatório</button>
          <button type="button" onClick={() => relatorio((r) => imprimirTexto(`Relatório do dia ${r.dia.dataRef}`, r.texto))}>Imprimir</button>
        </div>
      )}
      <p className="fraco">Fechado {dataHora(d.encerradoEm)} por {d.encerradoPor}.</p>
    </article>
  );
}
