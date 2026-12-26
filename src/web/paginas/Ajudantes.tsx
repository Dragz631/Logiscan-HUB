/**
 * AJUDANTES — a equipe: quem está na rua, com qual usuário entra e o que fazer quando esquece o PIN.
 * O perfil (não o aparelho) é quem recebe carga no Street. Só ATIVO recebe repasse. Usuário e PIN novo: só a master vê.
 */
import { useState } from 'react';
import type { ResumoPerfil } from '../../application/orquestracao';
import type { ContaPublica } from '../../domain/contas';
import { api } from '../api';
import { copiarTexto } from '../copiar';
import { useSessao } from '../contexto';
import { dataHora, streetVisto } from '../formato';
import './ajudantes.css';
import { Aviso, useCarregar } from './comum';
import { FormAprovacao, ROTULO_PAPEL } from './Contas';
import { ROTULO_SITUACAO_PERFIL } from './Orquestrador';

const ENDERECO_DO_STREET = 'https://safa-sanha.vercel.app';
const HOJE_MS = 24 * 60 * 60_000;
type Msg = { tipo: 'ok' | 'erro'; texto: string } | null;

export function Ajudantes() {
  const { perfil: logado } = useSessao();
  const master = !!logado?.master;
  const dados = useCarregar(() => api.orquestrador(), []);
  const contas = useCarregar(() => (master ? api.contas() : Promise.resolve<ContaPublica[]>([])), [master]);
  const [aberto, setAberto] = useState<string | null>(null);
  const [form, setForm] = useState<{ nome: string; veiculo: string } | null>(null);
  const [msg, setMsg] = useState<Msg>(null);

  const perfis = dados.dados?.perfis ?? [];
  const lista = contas.dados ?? [];
  const pedidos = lista.filter((c) => c.situacao === 'PENDENTE');
  const semPerfil = lista.filter((c) => c.situacao !== 'PENDENTE' && !perfis.some((p) => p.ajudante.id === c.ajudanteId));
  const ligados = new Set(lista.map((c) => c.ajudanteId).filter(Boolean));
  const livres = (c: ContaPublica) => perfis.map((p) => p.ajudante).filter((a) => !ligados.has(a.id) || a.id === c.ajudanteId).map((a) => ({ id: a.id, nome: a.nome }));
  const ordem = [...perfis].sort((a, b) => Number(b.ajudante.ativo) - Number(a.ajudante.ativo) || b.pacotes - a.pacotes || a.ajudante.nome.localeCompare(b.ajudante.nome, 'pt-BR'));

  async function fazer(acao: () => Promise<string>) {
    try {
      setMsg({ tipo: 'ok', texto: await acao() });
    } catch (e) {
      setMsg({ tipo: 'erro', texto: `Nada mudou: ${(e as Error).message}` });
    }
    dados.recarregar();
    contas.recarregar();
  }

  return (
    <section className="equipe">
      <div className="equipe-topo">
        <h1>Ajudantes</h1>
        {!form && <button type="button" onClick={() => setForm({ nome: '', veiculo: '' })}>Novo ajudante</button>}
      </div>
      {form && (
        <form className="linha" onSubmit={(e) => { e.preventDefault(); void fazer(async () => { await api.criarPerfil({ nome: form.nome, veiculo: form.veiculo || null }); setForm(null); return `${form.nome} já pode receber repasse. Para entrar no Street, ele cria a conta por lá e o pedido aparece aqui.`; }); }}>
          <input autoFocus aria-label="Nome do ajudante" value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} placeholder="Nome do ajudante" />
          <input aria-label="Veículo" value={form.veiculo} onChange={(e) => setForm({ ...form, veiculo: e.target.value })} placeholder="Veículo (opcional)" />
          <button type="submit" className="primario" disabled={!form.nome.trim()}>Criar</button>
          <button type="button" onClick={() => setForm(null)}>Cancelar</button>
        </form>
      )}
      {msg && <Aviso tipo={msg.tipo}>{msg.texto}</Aviso>}
      {(dados.erro || contas.erro) && <Aviso>{dados.erro ?? contas.erro}</Aviso>}

      {pedidos.length > 0 && (
        <div className="equipe-pedidos">
          <h2>{pedidos.length === 1 ? 'Um pedido de conta esperando você' : `${pedidos.length} pedidos de conta esperando você`}</h2>
          {pedidos.map((c) => (
            <div key={c.id} className="pedido">
              <p><b>{c.nome}</b> quer entrar como <code>{c.usuario}</code>{c.telefone ? ` · ${c.telefone}` : ''}{c.veiculo ? ` · ${c.veiculo}` : ''} <span className="fraco">· pediu em {dataHora(c.criadaEm)}</span></p>
              <FormAprovacao conta={c} livres={livres(c)} rotuloBotao="Aceitar" onFeito={() => void fazer(async () => `${c.nome} já pode entrar no Street.`)} onErro={(m) => setMsg({ tipo: 'erro', texto: `Nada foi gravado: ${m}` })} />
              <button type="button" onClick={() => { if (confirm(`Recusar a conta de ${c.nome}? Não entra no HUB nem no Street.`)) void fazer(async () => { await api.recusarConta(c.id); return `Conta de ${c.nome} recusada.`; }); }}>Recusar</button>
            </div>
          ))}
        </div>
      )}

      <ul className="equipe-lista">
        {ordem.map((p) => {
          const conta = lista.find((c) => c.ajudanteId === p.ajudante.id && c.situacao !== 'PENDENTE') ?? null;
          return <Pessoa key={p.ajudante.id} p={p} conta={conta} master={master} livres={conta ? livres(conta) : []} aberto={aberto === p.ajudante.id} onAbrir={() => setAberto(aberto === p.ajudante.id ? null : p.ajudante.id)} fazer={fazer} onErro={(m) => setMsg({ tipo: 'erro', texto: m })} />;
        })}
        {dados.dados && perfis.length === 0 && <li className="fraco">Ninguém ainda. Crie o primeiro ajudante ali em cima.</li>}
      </ul>

      {semPerfil.length > 0 && (
        <>
          <h2>Contas que não fazem entrega</h2>
          <ul className="equipe-lista">
            {semPerfil.map((c) => (
              <li key={c.id} className="pessoa">
                <div className="pessoa-linha">
                  <span className="cracha" aria-hidden="true">{iniciais(c.nome)}</span>
                  <span className="quem"><b>{c.nome}</b><small>{c.master ? 'Master' : c.situacao === 'RECUSADA' ? 'Recusada' : c.papel ? ROTULO_PAPEL[c.papel] : ''}</small></span>
                  <span className="entra"><small>Usuário</small><code>{c.usuario}</code></span>
                  <span className="rota" />
                  {!c.master && <button type="button" aria-expanded={aberto === c.id} onClick={() => setAberto(aberto === c.id ? null : c.id)}>Acesso</button>}
                </div>
                {aberto === c.id && <Acesso conta={c} livres={livres(c)} fazer={fazer} onErro={(m) => setMsg({ tipo: 'erro', texto: m })} />}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

const iniciais = (nome: string) => nome.trim().split(/\s+/).filter((_, i, a) => i === 0 || i === a.length - 1).map((x) => x[0]).join('').toUpperCase();

function Pessoa({ p, conta, master, livres, aberto, onAbrir, fazer, onErro }: {
  p: ResumoPerfil; conta: ContaPublica | null; master: boolean; livres: { id: string; nome: string }[]; aberto: boolean; onAbrir: () => void;
  fazer: (a: () => Promise<string>) => Promise<void>; onErro: (m: string) => void;
}) {
  const a = p.ajudante;
  const parte = (n: number) => `${p.pacotes ? (n / p.pacotes) * 100 : 0}%`;
  const presa = p.fotoPresa && Date.now() - Date.parse(p.fotoPresa.em) < HOJE_MS ? p.fotoPresa : null;
  return (
    <li className={`pessoa ${a.ativo ? '' : 'parada'} ${p.carga?.situacao === 'EM_ROTA' ? 'na-rua' : ''}`}>
      <div className="pessoa-linha">
        <span className="cracha" aria-hidden="true">{iniciais(a.nome)}</span>
        <span className="quem"><a href={`#/ajudantes/${a.id}`}><b>{a.nome}</b></a><small>{[a.veiculo, a.ativo ? streetVisto(p.streetVistoEm) : 'Fora da equipe: não recebe repasse'].filter(Boolean).join(' · ')}</small></span>
        {master && <span className="entra"><small>Usuário</small>{conta ? <code>{conta.usuario}</code> : <span className="fraco">sem conta</span>}</span>}
        <span className="rota">
          <span className="rota-texto">{p.carga ? <><b>{p.entregues + p.insucessos}</b> de {p.pacotes} · {ROTULO_SITUACAO_PERFIL[p.carga.situacao]}</> : <span className="fraco">Sem carga</span>}</span>
          {p.carga && <span className="rota-barra" role="img" aria-label={`${p.entregues} entregues, ${p.insucessos} não entregues, ${p.pendentes} faltando`}><i className="ok" style={{ width: parte(p.entregues) }} /><i className="nao" style={{ width: parte(p.insucessos) }} /></span>}
        </span>
        <button type="button" aria-expanded={aberto} onClick={onAbrir}>{master ? 'Acesso' : 'Opções'}</button>
      </div>
      {presa && <p className="presa">Fotos paradas no celular, {dataHora(presa.em)}: {presa.motivo}</p>}
      {aberto && (
        <div className="pessoa-aberta">
          {master && (conta ? <Acesso conta={conta} livres={livres} fazer={fazer} onErro={onErro} /> : <p>Ainda não tem conta. Mande <b>{ENDERECO_DO_STREET.replace('https://', '')}</b>; quando criar a conta lá, o pedido aparece nesta tela para você ligar a {a.nome}.</p>)}
          <button type="button" onClick={() => void fazer(async () => {
            await api.editarPerfil(a.id, { nome: a.nome, veiculo: a.veiculo, ativo: !a.ativo });
            return a.ativo ? `${a.nome} saiu da equipe: não recebe repasse nem aparece no Street.` : `${a.nome} voltou para a equipe e já pode receber repasse.`;
          })}>{a.ativo ? 'Tirar da equipe' : 'Voltar para a equipe'}</button>
        </div>
      )}
    </li>
  );
}

/** O que mandar para quem esqueceu. O PIN antigo não existe em lugar nenhum para ser lido; aqui nasce outro. */
function Acesso({ conta, livres, fazer, onErro }: { conta: ContaPublica; livres: { id: string; nome: string }[]; fazer: (a: () => Promise<string>) => Promise<void>; onErro: (m: string) => void }) {
  const [pin, setPin] = useState<string | null>(null);
  const [confirma, setConfirma] = useState(false);
  const [copiou, setCopiou] = useState(false);
  const [papel, setPapel] = useState(false);
  const recado = `Seu acesso ao Street\n${ENDERECO_DO_STREET}\nUsuário: ${conta.usuario}${pin ? `\nPIN: ${pin}` : ''}`;
  if (conta.master) return <p>Esta é a conta master. O PIN dela não troca por aqui.</p>;
  if (conta.situacao === 'RECUSADA' || papel) {
    return <><p>{conta.situacao === 'RECUSADA' ? 'Esta conta foi recusada e não entra. Para liberar:' : 'O que esta conta pode fazer:'}</p><FormAprovacao conta={conta} livres={livres} rotuloBotao="Gravar" onFeito={() => { setPapel(false); void fazer(async () => `Conta de ${conta.nome} atualizada.`); }} onErro={(m) => onErro(`Nada foi gravado: ${m}`)} /></>;
  }
  const gerar = () => {
    setConfirma(false);
    void fazer(async () => {
      const r = await api.novoPin(conta.id);
      setPin(r.pin);
      setCopiou(false);
      return `PIN novo de ${conta.nome} pronto. O antigo não entra mais.`;
    });
  };
  return (
    <div className="acesso">
      <div className="bilhete">
        <small>Usuário</small><code>{conta.usuario}</code>
        <small>PIN</small>{pin ? <code className="pin">{pin}</code> : <span className="fraco">só a pessoa sabe</span>}
      </div>
      {pin && <p>Mande agora: ao sair desta tela o PIN some e não dá para ver de novo.</p>}
      {conta.bloqueadaAte && Date.parse(conta.bloqueadaAte) > Date.now() && !pin && <p>Errou o PIN muitas vezes: bloqueada até {dataHora(conta.bloqueadaAte)}. Um PIN novo libera na hora.</p>}
      <div className="linha">
        <button type="button" className={pin ? 'primario' : ''} onClick={async () => { if (await copiarTexto(recado)) setCopiou(true); else onErro('Não consegui copiar. Selecione o texto e copie à mão.'); }}>{copiou ? 'Copiado: cole no WhatsApp' : pin ? 'Copiar para mandar' : 'Copiar usuário e link'}</button>
        {!pin && !confirma && <button type="button" className="primario" onClick={() => setConfirma(true)}>Esqueceu: fazer PIN novo</button>}
        {confirma && <><span>O PIN atual para de funcionar e o celular dele pede login.</span><button type="button" className="primario" onClick={gerar}>Fazer PIN novo</button><button type="button" onClick={() => setConfirma(false)}>Voltar</button></>}
        <button type="button" onClick={() => setPapel(true)}>Mudar o que pode fazer</button>
        <button type="button" onClick={() => { if (confirm(`Tirar o acesso de ${conta.nome}? A conta para de entrar agora.`)) void fazer(async () => { await api.recusarConta(conta.id); return `${conta.nome} não entra mais. Dá para liberar de novo por aqui.`; }); }}>Tirar acesso</button>
      </div>
    </div>
  );
}
