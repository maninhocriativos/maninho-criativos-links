-- Pedidos vindos do formulário novo: de qual botão saiu e o identificador do
-- pedido, que impede registro em dobro quando o visitante tenta de novo.
ALTER TABLE leads ADD COLUMN origin TEXT;
ALTER TABLE leads ADD COLUMN request_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_request ON leads(request_id);
CREATE INDEX IF NOT EXISTS idx_leads_phone ON leads(phone);
