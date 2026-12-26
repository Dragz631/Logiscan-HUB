/** INVENTÁRIO — achar qualquer pacote e agir nele. Em cima, por onde os pacotes estão; embaixo, as casas; ao lado, a ficha. */
import { useMemo, useState } from 'react';
import type { LinhaInventario } from '../../application/consultas';
import { chaveTexto } from '../../domain/destino/texto';
import type { EstadoPacote } from '../../domain/pacote';
import { api } from '../api';
import { useOperador } from '../contexto';
import { Casas, FichaPacote, plural } from './Casas';
import { Aviso, useCarregar } from './comum';
import './patio.css';

const LUGARES: { id: string; nome: string; cor: string; estados: EstadoPacote[] }[] = [
  { id: 'galpao', nome: 'no galpão', cor: '', estados: ['NAO_ATRIBUIDO', 'RETORNADO'] },
  { id: 'ajudante', nome: 'com ajudante', cor: '', estados: ['ATRIBUIDO'] },
  { id: 'rua', nome: 'na rua', cor: 't-rua', estados: ['EM_ROTA'] },
  { id: 'nao', nome: 'não entregues', cor: 't-voltam', estados: ['INSUCESSO'] },
  { id: 'baixar', nome: 'esperam baixa', cor: 't-baixar', estados: ['ENTREGUE', 'PRONTO_PARA_BAIXA'] },
  { id: 'baixados', nome: 'baixados', cor: 't-baixados', estados: ['BAIXADO'] },
  { id: 'devolvidos', nome: 'devolvidos', cor: '', estados: ['DEVOLVIDO'] },
];
const texto = (p: LinhaInventario) => chaveTexto([p.codigo, p.dados.destinatario, p.dados.rua, p.dados.numero, p.dados.complemento, p.dados.cep].join(' '));

export function Inventario() {
  const { exigir } = useOperador();
  const lista = useCarregar(() => api.pacotes({}), []);
  const ajudantes = useCarregar(() => api.ajudantes(), []);
  const [busca, setBusca] = useState('');
  const [lugar, setLugar] = useState<string | null>(null);
  const [quem, setQuem] = useState('');
  const [soRevisao, setSoRevisao] = useState(false);
  const [aberto, setAberto] = useState<string | null>(null);
  const [juntando, setJuntando] = useState(false);
  const [escolhidos, setEscolhidos] = useState<ReadonlySet<string>>(new Set());
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);

  const todos = useMemo(() => lista.dados ?? [], [lista.dados]);
  const textos = useMemo(() => new Map(todos.map((p) => [p.id, texto(p)])), [todos]);
  const palavras = chaveTexto(busca).split(' ').filter(Boolean);
  const filtrados = todos.filter((p) => (!quem || p.responsavelId === quem) && (!soRevisao || p.pendencias.length > 0) && palavras.every((w) => textos.get(p.id)!.includes(w)));
  const de = (id: string) => filtrados.filter((p) => LUGARES.find((l) => l.id === id)!.estados.includes(p.estado));
  // Sem procurar nada, mostra o que ainda não chegou no cliente; entregue e baixado só aparecem quando chamados.
  const vistos = lugar ? de(lugar) : palavras.length || quem || soRevisao ? filtrados : filtrados.filter((p) => !['ENTREGUE', 'PRONTO_PARA_BAIXA', 'BAIXADO', 'DEVOLVIDO'].includes(p.estado));
  const revisao = todos.filter((p) => p.pendencias.length > 0).length;
  const podeDar = (p: LinhaInventario) => p.cargaId === null && ['NAO_ATRIBUIDO', 'ATRIBUIDO', 'RETORNADO'].includes(p.estado);

  const tocar = (id: string) => {
    if (!juntando) return setAberto(aberto === id ? null : id);
    if (!podeDar(todos.find((p) => p.id === id)!)) return setMsg({ tipo: 'erro', texto: 'Só dá para juntar o que está no galpão, fora de carga.' });
    const s = new Set(escolhidos);
    if (!s.delete(id)) s.add(id);
    setEscolhidos(s);
  };
  const largar = () => { setJuntando(false); setEscolhidos(new Set()); };
  async function dar(ajudanteId: string) {
    const ator = exigir();
    if (!ator) return;
    try {
      const r = await api.entregar([...escolhidos], ajudanteId, ator);
      const n = r.filter((x) => x.resultado === 'ATRIBUIDO' || x.resultado === 'REATRIBUIDO').length;
      setMsg({ tipo: 'ok', texto: `${plural(n, 'pacote está', 'pacotes estão')} com ${ajudantes.dados?.find((a) => a.id === ajudanteId)?.nome}. Falta montar a carga em Cargas.` });
      largar();
      lista.recarregar();
    } catch (e) {
      setMsg({ tipo: 'erro', texto: (e as Error).message });
    }
  }

  return (
    <section className="patio">
      <div className="patio-topo">
        <h1>Cadê o pacote?</h1>
        <input type="search" className="busca-grande" autoFocus aria-label="Procurar pacote" placeholder="Nome, rua, número ou código" value={busca} onChange={(e) => { setBusca(e.target.value); setLugar(null); }} />
      </div>
      {lista.erro && <Aviso>{lista.erro}</Aviso>}
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      {lista.dados && !todos.length && <p className="patio-vazio">Nenhum pacote ainda. <a href="#/importar">Importar</a></p>}
      {todos.length > 0 && (
        <>
          <div className="dia">
            <ol className="dia-correia" aria-label="Onde estão os pacotes">
              {LUGARES.map((l) => {
                const n = de(l.id).length;
                return (
                  <li key={l.id} className={`dia-trecho ${l.cor} ${n ? '' : 'vazio'}`}>
                    <button type="button" aria-pressed={lugar === l.id} disabled={!n} onClick={() => setLugar(lugar === l.id ? null : l.id)}>
                      <span className="dia-monte">{Array.from({ length: Math.min(24, n) }, (_, i) => <i key={i} />)}</span>
                      <span className="dia-nome"><b key={n}>{n}</b>{l.nome}</span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>
          <div className="zona-topo inventario-filtros">
            <h2>{plural(vistos.length, 'pacote')}{lugar ? ` ${LUGARES.find((l) => l.id === lugar)!.nome}` : palavras.length || quem || soRevisao ? '' : ' para entregar'}</h2>
            <select aria-label="Com quem está" value={quem} onChange={(e) => setQuem(e.target.value)}>
              <option value="">Com qualquer pessoa</option>
              {ajudantes.dados?.map((a) => <option key={a.id} value={a.id}>{a.nome}</option>)}
            </select>
            {revisao > 0 && <button type="button" aria-pressed={soRevisao} className={soRevisao ? 'escolhido' : ''} onClick={() => setSoRevisao(!soRevisao)}>{plural(revisao, 'endereço em dúvida', 'endereços em dúvida')}</button>}
            <button type="button" aria-pressed={juntando} className={juntando ? 'escolhido' : ''} onClick={() => { setMsg(null); if (juntando) largar(); else { setAberto(null); setJuntando(true); } }}>{juntando ? 'Parar de juntar' : 'Juntar vários'}</button>
          </div>
          {vistos.length === 0 && <p className="patio-vazio">Nada com esse filtro. {busca && <button type="button" onClick={() => setBusca('')}>Limpar busca</button>}</p>}
          <div className={`com-ficha ${aberto ? 'aberta' : ''}`}>
            <Casas key={`${lugar}${busca}${quem}`} casas={vistos.map((p) => ({ id: p.id, rua: p.dados.rua || 'Sem rua', numero: p.dados.numero, destinatario: p.dados.destinatario, complemento: p.dados.complemento, estado: p.estado, travada: juntando && !podeDar(p), aviso: p.responsavelNome ? `com ${p.responsavelNome}` : undefined }))} escolhidas={juntando ? escolhidos : new Set(aberto ? [aberto] : [])} onTocar={tocar} />
            {aberto && <FichaPacote key={aberto} id={aberto} onFechar={() => setAberto(null)} onMudou={lista.recarregar} />}
          </div>
        </>
      )}
      {juntando && (
        <div className="patio-escolha">
          <span>{escolhidos.size ? <b>{plural(escolhidos.size, 'pacote')}</b> : 'Toque nas casas'}</span>
          {escolhidos.size > 0 && (
            <select aria-label="Dar a um ajudante" value="" onChange={(e) => e.target.value && dar(e.target.value)}>
              <option value="">Dar a um ajudante</option>
              {ajudantes.dados?.filter((a) => a.ativo).map((a) => <option key={a.id} value={a.id}>{a.nome}</option>)}
            </select>
          )}
          <button type="button" onClick={largar}>Largar</button>
        </div>
      )}
    </section>
  );
}
