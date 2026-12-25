-- Senha única: a conta de admin_users vale em todos os sistemas da Maninho.
-- Preenchida quando a pessoa escolhe uma senha nova; a partir daí o CRM deixa
-- de aceitar a senha antiga que ele guardava por conta própria.
ALTER TABLE admin_users ADD COLUMN senha_redefinida_em TEXT;
