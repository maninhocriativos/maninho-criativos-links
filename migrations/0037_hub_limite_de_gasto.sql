-- Teto de gasto com anúncios da empresa interna, em centavos. Só acrescenta.
-- Sem linha aqui, nada que gaste mais é permitido: criar, ativar, aumentar orçamento ou estender a data.
CREATE TABLE IF NOT EXISTS hub_ad_limites (
  account_id INTEGER PRIMARY KEY REFERENCES hub_ad_accounts(id) ON DELETE CASCADE,
  dia_centavos INTEGER NOT NULL CHECK (dia_centavos > 0),
  mes_centavos INTEGER NOT NULL CHECK (mes_centavos >= dia_centavos),
  atualizado_em TEXT NOT NULL DEFAULT (datetime('now'))
);
