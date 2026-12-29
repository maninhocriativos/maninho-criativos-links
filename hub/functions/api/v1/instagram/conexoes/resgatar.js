// Passo 5: o backend do CRM resgata o resultado da autorização.
//
// O navegador volta ao CRM com uma referência opaca. Quem a troca por dados é o
// BACKEND do CRM, pelo canal autenticado — e só uma vez. O Hub confere que a
// instalação é a mesma, e que o gestor e a sessão são os que começaram.

import { json, readJson, text } from '../../../../../../functions/api/_utils.js';
import { hashDe } from '../../../_cripto.js';
import { ErroApi, registrarAuditoria } from '../../../_instalacoes.js';
import { empresaDaInstalacao, rotaDaInstalacao } from '../../_base.js';

export const onRequestPost = rotaDaInstalacao(async ({ request, env, instalacao }) => {
  const corpo = await readJson(request, 4_096).catch(() => ({}));
  const referencia = text(corpo.referencia, { required: true, max: 200 });
  const gestorRef = text(corpo.gestor_ref, { required: true, max: 120 });
  const sessaoRef = text(corpo.sessao_ref, { required: true, max: 160 });

  // Uso único: marca e só depois lê.
  const consumo = await env.DB.prepare(
    `UPDATE hub_connect_transactions
        SET referencia_usada_em = datetime('now'), status = 'resgatada'
      WHERE referencia_hash = ? AND installation_id = ? AND status = 'autorizada'
        AND referencia_usada_em IS NULL AND expira_em > datetime('now')
        AND gestor_ref = ? AND sessao_ref = ?`
  ).bind(await hashDe(referencia), instalacao.id, gestorRef, sessaoRef).run();

  if (!consumo?.meta?.changes) {
    // Não dizemos qual condição falhou: a referência pode ser de outro CRM.
    throw new ErroApi('referencia_invalida',
      'Referência inválida, já usada, expirada ou de outra origem. Comece a conexão de novo.', 409);
  }

  const transacao = await env.DB.prepare(
    `SELECT id, company_id, ambiente, meta_app_id, client_business_id, perfis_oferecidos
       FROM hub_connect_transactions WHERE referencia_hash = ?`
  ).bind(await hashDe(referencia)).first();

  let oferecidos = [];
  try { oferecidos = JSON.parse(transacao.perfis_oferecidos || '[]'); } catch { oferecidos = []; }

  // Conflito: o mesmo perfil já ativo em OUTRA empresa, no mesmo app e
  // ambiente. Avisamos que não dá, sem revelar de quem é.
  const perfis = [];
  for (const perfil of oferecidos) {
    const igUserId = String(perfil.id || '');
    if (!igUserId) continue;
    const ocupado = await env.DB.prepare(
      `SELECT company_id FROM hub_ig_accounts
        WHERE ig_user_id = ? AND meta_app_id = ? AND ambiente = ? AND status <> 'desconectado'`
    ).bind(igUserId, transacao.meta_app_id, transacao.ambiente).first();

    const daPropriaEmpresa = ocupado && ocupado.company_id === transacao.company_id;
    perfis.push({
      ig_user_id: igUserId,
      username: String(perfil.username || ''),
      disponivel: !ocupado || daPropriaEmpresa,
      ja_vinculado: Boolean(daPropriaEmpresa),
      motivo: ocupado && !daPropriaEmpresa
        ? 'Este perfil já está vinculado a outra empresa neste aplicativo.'
        : '',
    });
  }

  // Troca de portfólio: a empresa já tem autorização de outro portfólio.
  const atual = await env.DB.prepare(
    `SELECT client_business_id FROM hub_authorizations
      WHERE company_id = ? AND app_slug = 'instagram-direct' AND ambiente = ? AND status = 'autorizado'
      ORDER BY id DESC LIMIT 1`
  ).bind(transacao.company_id, transacao.ambiente).first();
  const trocaDePortfolio = Boolean(atual && atual.client_business_id && atual.client_business_id !== transacao.client_business_id);

  await registrarAuditoria(env, {
    ator: `crm:${instalacao.nome}`, acao: 'conexao_resgatada',
    instalacao: instalacao.id, companyId: instalacao.company_id,
    detalhe: `transacao ${transacao.id}, ${perfis.length} perfis`,
  });

  return json({
    transacao_id: transacao.id,
    empresa: empresaDaInstalacao(instalacao),
    portfolio: transacao.client_business_id || '',
    perfis,
    // Nenhum perfil vem marcado: a escolha é explícita.
    troca_de_portfolio: trocaDePortfolio,
    aviso: perfis.length
      ? 'Confirme quais perfis pertencem a esta empresa. Nada é vinculado automaticamente.'
      : 'A Meta não devolveu nenhuma conta do Instagram atribuída a este portfólio. Atribua a conta no portfólio da Meta e tente de novo.',
  });
}, { recurso: 'perfis.conectar', escopo: 'conexoes', limite: 30, janela: 60 });
