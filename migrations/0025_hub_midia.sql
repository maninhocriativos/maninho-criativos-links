-- Maninho Hub: audio e imagem no Direct.
--
-- Ate aqui o Direct era so texto: um anexo virava aviso e o conteudo se perdia.
-- Agora a midia e baixada da CDN da Meta (cuja URL EXPIRA) e guardada no R2,
-- para poder ser ouvida e vista depois. O envio faz o caminho inverso: sobe
-- para o R2, publica uma URL temporaria e opaca, e entrega essa URL a Meta.
--
-- Tudo aditivo. Nenhuma coluna existente muda de tipo, nada e apagado.
--
-- Por que nao mexo no CHECK de hub_messages.tipo: o SQLite nao altera CHECK, e
-- recriar a tabela em producao exigiria copiar e derrubar a original. Mensagem
-- com midia fica com tipo 'texto' (que o CHECK ja aceita) e quem manda na
-- renderizacao e midia_tipo. 'anexo_nao_suportado' segue existindo so para o
-- que realmente nao sabemos exibir.

ALTER TABLE hub_messages ADD COLUMN midia_tipo TEXT NOT NULL DEFAULT ''
  CHECK (midia_tipo IN ('', 'imagem', 'audio', 'video', 'arquivo'));
-- Chave do objeto no R2. Vazio enquanto nao houver copia nossa.
ALTER TABLE hub_messages ADD COLUMN midia_chave TEXT NOT NULL DEFAULT '';
ALTER TABLE hub_messages ADD COLUMN midia_mime TEXT NOT NULL DEFAULT '';
ALTER TABLE hub_messages ADD COLUMN midia_bytes INTEGER NOT NULL DEFAULT 0;
-- Duracao do audio em segundos, quando o navegador consegue medir.
ALTER TABLE hub_messages ADD COLUMN midia_duracao INTEGER NOT NULL DEFAULT 0;
-- URL da CDN da Meta. EXPIRA: serve so para tentar de novo logo depois.
ALTER TABLE hub_messages ADD COLUMN midia_origem TEXT NOT NULL DEFAULT '';
ALTER TABLE hub_messages ADD COLUMN midia_status TEXT NOT NULL DEFAULT ''
  CHECK (midia_status IN ('', 'pendente', 'guardada', 'falhou'));
ALTER TABLE hub_messages ADD COLUMN midia_erro TEXT NOT NULL DEFAULT '';

-- Quem ainda precisa ser baixado da Meta.
CREATE INDEX IF NOT EXISTS idx_hub_mensagens_midia_pendente
  ON hub_messages(midia_status, id) WHERE midia_status = 'pendente';

-- ──────────────────────────────────────────────
-- URL temporaria e opaca para a Meta BUSCAR o arquivo que estamos enviando.
--
-- A Meta nao aceita upload direto: ela quer uma URL publica e vai buscar. Por
-- isso o link e aleatorio, de vida curta e some depois. Guardamos so o hash.
-- ──────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS hub_midia_publica (
  token_hash TEXT PRIMARY KEY,
  chave TEXT NOT NULL,
  mime TEXT NOT NULL DEFAULT 'application/octet-stream',
  company_id INTEGER NOT NULL,
  criado_em TEXT NOT NULL DEFAULT (datetime('now')),
  expira_em TEXT NOT NULL,
  acessos INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_hub_midia_publica_expira ON hub_midia_publica(expira_em);
