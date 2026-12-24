-- V0.8 — FOTOS DA ENTREGA e ARQUIVO (Telegram). Só acréscimos: migração aplicada nunca é editada (se faltar algo, vira a 013).

-- Uma linha por ARQUIVO de foto (identidade = sha256 do conteúdo). O fato "a foto chegou" continua nos eventos;
-- aqui fica só onde o arquivo está agora: de passagem no HUB (no_hub = 1) e/ou guardado no arquivo (arquivada_em).
CREATE TABLE fotos (
  sha256          TEXT PRIMARY KEY,
  mime            TEXT NOT NULL,
  tamanho         INTEGER NOT NULL,
  recebida_em     TEXT NOT NULL,
  no_hub          INTEGER NOT NULL DEFAULT 1,  -- 1 = o arquivo ainda está no HUB
  tentando_desde  TEXT,                        -- alguém está mandando para o arquivo (expira sozinho)
  tentativas      INTEGER NOT NULL DEFAULT 0,
  ultimo_erro     TEXT,
  arquivada_em    TEXT,                        -- o arquivo (Telegram) confirmou que recebeu
  arquivo_chat    TEXT,
  arquivo_msg     TEXT,
  arquivo_ref     TEXT,                        -- com isto o HUB busca a foto de volta
  expirada_em     TEXT                         -- passou do prazo da acareação: apagada também do arquivo
);
CREATE INDEX fotos_pendentes ON fotos(arquivada_em, recebida_em);

-- Uma foto pode valer para vários pacotes (o lote deixado no mesmo lugar) e para dois papéis (etiqueta e local juntos).
CREATE TABLE fotos_pacotes (
  sha256     TEXT NOT NULL REFERENCES fotos(sha256),
  pacote_id  TEXT NOT NULL REFERENCES pacotes(id),
  tipo       TEXT NOT NULL,
  PRIMARY KEY (sha256, pacote_id, tipo)
);
CREATE INDEX fotos_pacotes_pacote ON fotos_pacotes(pacote_id);

-- Ajustes do HUB feitos pela tela (ex.: o arquivo do Telegram). Segredo entra aqui SÓ cifrado.
CREATE TABLE configuracoes (
  chave          TEXT PRIMARY KEY,
  valor          TEXT NOT NULL,
  atualizada_em  TEXT NOT NULL,
  atualizada_por TEXT NOT NULL
);

-- A Esteira pergunta por estado o tempo todo.
CREATE INDEX IF NOT EXISTS pacotes_estado_atualizado ON pacotes(estado, atualizado_em);
