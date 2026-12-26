-- Maninho Hub: identidade do contato e fim da mensagem duplicada.
--
-- 1) ECO DUPLICADO. A Meta devolve um identificador no ENVIO
--    (message_id = "new_ig_dm_item:...") e outro no ECO que chega pelo webhook
--    (mid = "ig_dm_item:..."). Como sao strings diferentes, a chave unica
--    (conversation_id, mid) nao impedia a segunda linha e a mesma resposta
--    aparecia duas vezes na tela. Agora a mensagem enviada nasce com
--    eco_confirmado = 0; quando o eco chega, ele e reconciliado com ela
--    (mesma conversa, mesmo texto, poucos minutos) em vez de virar linha nova.
ALTER TABLE hub_messages ADD COLUMN eco_confirmado INTEGER NOT NULL DEFAULT 0
  CHECK (eco_confirmado IN (0, 1));

-- 2) IDENTIDADE DO CONTATO. O webhook so traz o IGSID, um numero. A Instagram
--    User Profile API troca esse numero por nome, @usuario e foto. O resultado
--    fica em cache aqui: a URL da foto da Meta expira, entao guardamos quando
--    foi atualizada e quantas tentativas falharam, para nao ficar batendo na
--    API de graca quando a conta nao permite a consulta.
ALTER TABLE hub_conversations ADD COLUMN participante_username TEXT NOT NULL DEFAULT '';
ALTER TABLE hub_conversations ADD COLUMN participante_foto TEXT NOT NULL DEFAULT '';
ALTER TABLE hub_conversations ADD COLUMN perfil_atualizado_em TEXT;
ALTER TABLE hub_conversations ADD COLUMN perfil_tentativas INTEGER NOT NULL DEFAULT 0;
ALTER TABLE hub_conversations ADD COLUMN perfil_erro TEXT NOT NULL DEFAULT '';

-- Para achar rapido quem ainda precisa de perfil (nunca buscado primeiro).
CREATE INDEX IF NOT EXISTS idx_hub_conversas_perfil
  ON hub_conversations(perfil_atualizado_em, perfil_tentativas);
