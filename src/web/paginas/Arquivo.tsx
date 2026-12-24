/**
 * ARQUIVO DAS FOTOS — liga o grupo do Telegram onde as fotos ficam guardadas, e mostra se está tudo indo.
 * Três passos, e cada um só aparece quando o anterior deu certo. O código do bot vai direto para o HUB, que o guarda cifrado.
 */
import { useState } from 'react';
import { api } from '../api';
import { useOperador, useSessao } from '../contexto';
import { Aviso, useCarregar } from './comum';

export function ArquivoPagina() {
  const { operador } = useOperador();
  const { perfil } = useSessao();
  const a = useCarregar(() => api.arquivo(), []);
  const [token, setToken] = useState('');
  const [trocar, setTrocar] = useState(false);
  const [grupos, setGrupos] = useState<{ id: string; titulo: string }[] | null>(null);
  const [indo, setIndo] = useState(false);
  const [msg, setMsg] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null);
  const ator = operador.trim() || 'HUB';
  const s = a.dados;

  const fazer = async (f: () => Promise<string | null>) => {
    setIndo(true);
    setMsg(null);
    try {
      const texto = await f();
      if (texto) setMsg({ tipo: 'ok', texto });
    } catch (e) {
      setMsg({ tipo: 'erro', texto: (e as Error).message.replace(/^HTTP \d+: /, '') });
    } finally {
      setIndo(false);
      a.recarregar();
    }
  };

  if (a.erro) return <Aviso>{a.erro}</Aviso>;
  if (!s) return <p className="fraco">Carregando…</p>;
  const podeMexer = !perfil || perfil.master;

  return (
    <section className="arquivo">
      <h1>Arquivo das fotos</h1>
      <p className="intro">As fotos das entregas ficam num grupo do Telegram. Depois da baixa elas somem do HUB; numa acareação, você pesquisa o número do pacote e o HUB busca a foto de volta.</p>
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}

      {s.situacao === 'LIGADO' && !trocar ? (
        <>
          <div className="arquivo-estado">
            <p><b>{s.grupo}</b><span className="fraco">pelo bot @{s.bot}</span></p>
            <dl>
              <div><dt>Esperando ir</dt><dd>{s.esperando}</dd></div>
              <div><dt>Presas</dt><dd>{s.comErro}</dd></div>
              <div><dt>Ainda no HUB</dt><dd>{s.fotosNoHub}</dd></div>
            </dl>
            <div className="arquivo-espaco">
              <div role="meter" aria-label="Espaço das fotos no HUB" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(s.ocupacao * 100)}><i style={{ transform: `scaleX(${Math.max(0.004, s.ocupacao)})` }} /></div>
              <span>{(s.ocupacao * 100).toFixed(s.ocupacao < 0.1 ? 1 : 0).replace('.', ',')}% do espaço de passagem ocupado</span>
            </div>
          </div>
          <div className="linha">
            <button
              type="button"
              disabled={indo}
              onClick={() => fazer(async () => {
                const r = await api.passoDoArquivo();
                if (r.erro) throw new Error(r.erro);
                return r.mandadas ? `${r.mandadas} foto(s) mandada(s) agora.` : 'Nada para mandar neste momento.';
              })}
            >
              {indo ? 'Mandando…' : 'Mandar agora'}
            </button>
            {podeMexer && <button type="button" onClick={() => setTrocar(true)}>Trocar bot ou grupo</button>}
          </div>
        </>
      ) : !podeMexer ? (
        <Aviso tipo="info">Só a conta master liga o arquivo. Até lá nenhuma foto é apagada.</Aviso>
      ) : (
        <ol className="arquivo-passos">
          <li className={s.bot ? 'feito' : 'agora'}>
            <h2>O bot</h2>
            {s.bot && <p>Ligado: <b>@{s.bot}</b></p>}
            {(!s.bot || trocar) && (
              <form
                className="linha"
                onSubmit={(e) => {
                  e.preventDefault();
                  void fazer(async () => {
                    const r = await api.ligarBot(token, ator);
                    setToken('');
                    setGrupos(null);
                    return `Bot @${r.bot} reconhecido.`;
                  });
                }}
              >
                <input type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" spellCheck={false} placeholder="Código que o BotFather deu" aria-label="Código do bot" />
                <button type="submit" className="primario" disabled={indo || !token.trim()}>{indo ? 'Conferindo…' : 'Conferir'}</button>
              </form>
            )}
            <p className="fraco">O código fica cifrado aqui e não aparece mais para ninguém.</p>
          </li>
          <li className={s.bot ? 'agora' : 'depois'}>
            <h2>O grupo</h2>
            {s.bot ? (
              <>
                <p>Coloque o @{s.bot} no grupo do Telegram, como administrador, e depois procure.</p>
                <button type="button" className={grupos?.length ? '' : 'primario'} disabled={indo} onClick={() => fazer(async () => { setGrupos(await api.gruposDoBot()); return null; })}>
                  {indo ? 'Procurando…' : 'Procurar o grupo'}
                </button>
                {grupos?.length === 0 && <p>Não achei grupo nenhum ainda. Escreva qualquer coisa no grupo e procure de novo.</p>}
                {grupos && grupos.length > 0 && (
                  <div className="escolha vertical">
                    {grupos.map((g) => (
                      <button key={g.id} type="button" className="primario" disabled={indo} onClick={() => fazer(async () => { await api.escolherGrupo(g, ator); setTrocar(false); return `Ligado em "${g.titulo}". O bot deixou um recado lá.`; })}>
                        Guardar em "{g.titulo}"
                      </button>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <p className="fraco">Aparece aqui depois do bot.</p>
            )}
          </li>
        </ol>
      )}
      {trocar && <button type="button" onClick={() => setTrocar(false)}>Cancelar a troca</button>}
    </section>
  );
}
