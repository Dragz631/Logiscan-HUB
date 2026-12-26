/** Aprovar ou mudar uma conta: a master DEFINE o que ela é e, se for ajudante, liga a um perfil que existe ou cria outro. */
import { useState } from 'react';
import type { ContaPublica, Papel } from '../../domain/contas';
import { api } from '../api';

export const ROTULO_PAPEL: Record<Papel, string> = { AJUDANTE: 'Ajudante', ADMIN: 'ADMIN', ADMIN_AJUDANTE: 'ADMIN + Ajudante' };
const DESCRICAO_PAPEL: Record<Papel, string> = {
  AJUDANTE: 'só recebe rota e faz as entregas no Street',
  ADMIN: 'vê e opera o HUB (não sai para entregar)',
  ADMIN_AJUDANTE: 'faz os dois: opera o HUB e também recebe rota no Street',
};

export function FormAprovacao({ conta, livres, rotuloBotao, onFeito, onErro }: {
  conta: ContaPublica;
  livres: { id: string; nome: string }[];
  rotuloBotao: string;
  onFeito: () => void;
  onErro: (m: string) => void;
}) {
  const [como, setComo] = useState<Papel>(conta.papel ?? 'AJUDANTE');
  // Só vira "perfil novo" por escolha da master, ou enquanto não houver nenhum ajudante livre para ligar.
  // (Decidir isto só no primeiro desenho erra: a lista de ajudantes ainda não tinha chegado.)
  const [escolhido, setModo] = useState<'existente' | 'novo' | null>(null);
  const modo = escolhido ?? (conta.ajudanteId || livres.length > 0 ? 'existente' : 'novo');
  const [ajudanteId, setAjudanteId] = useState(conta.ajudanteId ?? '');
  const [enviando, setEnviando] = useState(false);
  const precisaPerfil = como !== 'ADMIN';
  const faltaEscolha = precisaPerfil && modo === 'existente' && !ajudanteId;

  async function enviar() {
    setEnviando(true);
    try {
      await api.aprovarConta(conta.id, como, precisaPerfil ? (modo === 'novo' ? { criarPerfilNovo: true } : { ajudanteId }) : {});
      onFeito();
    } catch (e) {
      onErro((e as Error).message);
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div className="form-aprovacao">
      <fieldset className="opcoes" aria-label={`O que ${conta.nome} é`}>
        {(Object.keys(ROTULO_PAPEL) as Papel[]).map((p) => (
          <label key={p} className={como === p ? 'marcada' : ''}>
            <input type="radio" name={`papel-${conta.id}`} aria-label={`${conta.nome}: ${ROTULO_PAPEL[p]}`} checked={como === p} onChange={() => setComo(p)} />
            <span><b>{ROTULO_PAPEL[p]}</b><small>{DESCRICAO_PAPEL[p]}</small></span>
          </label>
        ))}
      </fieldset>
      {precisaPerfil && (
        <fieldset className="opcoes" aria-label="Perfil de ajudante">
          <label className={modo === 'existente' ? 'marcada' : ''}>
            <input type="radio" name={`perfil-${conta.id}`} aria-label={`${conta.nome}: ligar a um ajudante que já existe`} checked={modo === 'existente'} onChange={() => setModo('existente')} />
            <span>
              <b>Ligar a um ajudante que já existe</b>
              <select aria-label={`Ajudante de ${conta.nome}`} value={ajudanteId} onChange={(e) => setAjudanteId(e.target.value)} disabled={modo !== 'existente'}>
                <option value="">— escolha —</option>
                {livres.map((a) => (
                  <option key={a.id} value={a.id}>{a.nome}</option>
                ))}
              </select>
            </span>
          </label>
          <label className={modo === 'novo' ? 'marcada' : ''}>
            <input type="radio" name={`perfil-${conta.id}`} aria-label={`${conta.nome}: criar perfil novo`} checked={modo === 'novo'} onChange={() => setModo('novo')} />
            <span><b>Criar um perfil novo</b><small>com o nome “{conta.nome}”</small></span>
          </label>
        </fieldset>
      )}
      <div className="linha">
        <button type="button" className="primario" disabled={enviando || faltaEscolha} onClick={enviar}>{enviando ? 'Gravando…' : rotuloBotao}</button>
      </div>
    </div>
  );
}
