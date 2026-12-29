-- Entrar no Hub pela sessão já aberta no CRM. Só acrescenta uma tabela.
-- O CRM grava o hash de um código de uso único; o Hub troca o código por uma sessão em até 1 minuto.
CREATE TABLE IF NOT EXISTS hub_entradas (
  codigo_hash TEXT PRIMARY KEY,
  estado_hash TEXT NOT NULL, -- amarra o código ao navegador que começou a entrada
  email TEXT NOT NULL COLLATE NOCASE,
  expira_em TEXT NOT NULL
);
