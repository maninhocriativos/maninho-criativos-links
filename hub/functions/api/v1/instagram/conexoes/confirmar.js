// Passo 6 e 7: o gestor confirma quais perfis vincular, e o Hub inscreve cada
// um no webhook.
//
// Só AQUI o token pendente vira conexão de verdade: ele sai do contexto da
// transação e é recifrado no contexto da autorização. Até este ponto, nenhuma
// conexão que já funcionava foi tocada.

import { json, readJson, text } from '../../../../../../functions/api/_utils.js';
import { cifrar, decifrar } from '../../../_cripto.js';
import { ambienteAtual, configMeta } from '../../../_hub.js';
import { ErroApi, contextoDaTransacao, registrarAuditoria } from '../../../_instalacoes.js';
import { contextoDoToken } from '../../../_instagram.js';
import { publicarEvento } from '../../../_eventos.js';
import { assinarMensagens } from '../../../_meta.js';
import { empresaDaInstalacao, rotaDaInstalacao } from '../../_base.js';

export const onRequestPost = rotaDaInstalacao(async ({ request, env, instalacao }) => {
  const corpo = await readJson(request, 8_192).catch(() => ({}));
  const transacaoId = Number(corpo.transacao_id);
  const escolhidos = Array.isArray(corpo.ig_user_ids) ? corpo.ig_user_ids.slice(0, 50) : [];
  const confirmarTroca = corpo.confirmar_troca === true;

  if (!Number.isInteger(transacaoId) || transacaoId <= 0) {
    throw new ErroApi('dados_invalidos', 'Informe a transação a confirmar.', 400);
  }
  if (!escolhidos.length) {
    throw new ErroApi('dados_invalidos', 'Escolha pelo menos um perfil para vincular.', 400);
  }

  const transacao = await env.DB.prepare(
    `SELECT id, installation_id, company_id, ambiente, meta_app_id, config_id,
            client_business_id, token_cifra, token_iv, token_versao_chave, token_aad,
            token_expira_em, perfis_oferecidos, status
       FROM hub_connect_transactions
      WHERE id = ? AND installation_id = ? AND expira_em > datetime('now')`
  ).bind(transacaoId, instalacao.id).first();

  if (!transacao || transacao.status !== 'resgatada') {
    throw new ErroApi('transacao_invalida', 'Transação não encontrada, expirada ou já concluída.', 409);
  }
  if (!transacao.token_cifra) {
    throw new ErroApi('transacao_invalida', 'Esta transação não tem autorização pendente.', 409);
  }

  let oferecidos = [];
  try { oferecidos = JSON.parse(transacao.perfis_oferecidos || '[]'); } catch { oferecidos = []; }
  const porId = new Map(oferecidos.map(perfil => [String(perfil.id), String(perfil.username || '')]));

  // Cada escolha é validada contra os perfis DESTA transação. Um id digitado
  // na requisição não vira vínculo.
  const pedidos = [];
  const recusados = [];
  for (const bruto of escolhidos) {
    const igUserId = text(bruto, { max: 64 });
    if (!igUserId || !porId.has(igUserId)) {
      recusados.push({ ig_user_id: igUserId, motivo: 'fora desta autorização' });
      continue;
    }
    pedidos.push({ igUserId, username: porId.get(igUserId) });
  }
  if (!pedidos.length) {
    throw new ErroApi('perfil_nao_autorizado', 'Nenhum dos perfis informados pertence a esta autorização.', 403);
  }

  const ambiente = ambienteAtual(env);
  const config = await configMeta(env);

  // Troca de portfólio exige confirmação explícita.
  const atual = await env.DB.prepare(
    `SELECT id, client_business_id FROM hub_authorizations
      WHERE company_id = ? AND app_slug = 'instagram-direct' AND ambiente = ? AND status = 'autorizado'
      ORDER BY id DESC LIMIT 1`
  ).bind(transacao.company_id, ambiente).first();
  if (atual && atual.client_business_id && atual.client_business_id !== transacao.client_business_id && !confirmarTroca) {
    throw new ErroApi('troca_requer_confirmacao',
      'Esta empresa já tem um portfólio autorizado. Confirme a troca para continuar.', 409);
  }

  // Conflito com outra empresa: barra sem revelar de quem é.
  for (const pedido of pedidos) {
    const ocupado = await env.DB.prepare(
      `SELECT company_id FROM hub_ig_accounts
        WHERE ig_user_id = ? AND meta_app_id = ? AND ambiente = ? AND status <> 'desconectado'`
    ).bind(pedido.igUserId, transacao.meta_app_id, ambiente).first();
    if (ocupado && ocupado.company_id !== transacao.company_id) {
      throw new ErroApi('perfil_em_outra_empresa',
        'Um dos perfis já está vinculado a outra empresa neste aplicativo. Desconecte-o lá antes de vincular aqui.', 409);
    }
  }

  // O token sai do contexto da transação e entra no da autorização.
  const token = await decifrar(env, {
    cifra: transacao.token_cifra, iv: transacao.token_iv,
    versao_chave: transacao.token_versao_chave, aad: transacao.token_aad,
  }, contextoDaTransacao(transacao));

  const existente = await env.DB.prepare(
    `SELECT id FROM hub_authorizations
      WHERE company_id = ? AND app_slug = 'instagram-direct' AND ambiente = ? AND client_business_id = ?`
  ).bind(transacao.company_id, ambiente, transacao.client_business_id).first();

  const autorizacaoId = existente?.id ?? (await env.DB.prepare(
    `INSERT INTO hub_authorizations
       (company_id, app_slug, ambiente, meta_app_id, config_id, client_business_id,
        token_cifra, token_iv, token_versao_chave, token_aad, token_origem, token_expira_em,
        status, validado_em, criado_por, installation_id, origem_fluxo)
     VALUES (?, 'instagram-direct', ?, ?, ?, ?, '', '', 1, '', 'login', ?, 'autorizado', datetime('now'), ?, ?, 'crm')
     RETURNING id`
  ).bind(
    transacao.company_id, ambiente, transacao.meta_app_id, transacao.config_id,
    transacao.client_business_id, transacao.token_expira_em,
    `crm:${instalacao.nome}`, instalacao.id,
  ).first())?.id;

  if (!autorizacaoId) throw new ErroApi('erro_interno', 'Não foi possível registrar a conexão.', 500);

  const cifrado = await cifrar(env, token, contextoDoToken({
    id: autorizacaoId, ambiente, meta_app_id: transacao.meta_app_id, company_id: transacao.company_id,
  }));
  await env.DB.prepare(
    `UPDATE hub_authorizations
        SET token_cifra = ?, token_iv = ?, token_versao_chave = ?, token_aad = ?,
            token_origem = 'login', token_expira_em = ?, status = 'autorizado',
            validado_em = datetime('now'), installation_id = ?, origem_fluxo = 'crm',
            perfis_oferecidos = ?
      WHERE id = ?`
  ).bind(
    cifrado.cifra, cifrado.iv, cifrado.versao_chave, cifrado.aad, transacao.token_expira_em,
    instalacao.id, transacao.perfis_oferecidos, autorizacaoId,
  ).run();

  // Vincula e inscreve cada perfil, um a um, com resultado individual.
  const perfis = [];
  for (const pedido of pedidos) {
    let contaId = null;
    try {
      await env.DB.prepare(
        `INSERT INTO hub_ig_accounts (authorization_id, company_id, ig_user_id, username, meta_app_id, ambiente, status)
         VALUES (?, ?, ?, ?, ?, ?, 'webhook_pendente')
         ON CONFLICT(authorization_id, ig_user_id) DO UPDATE SET
           username = excluded.username,
           status = CASE WHEN hub_ig_accounts.status = 'desconectado' THEN 'webhook_pendente' ELSE hub_ig_accounts.status END,
           ultimo_erro = ''`
      ).bind(autorizacaoId, transacao.company_id, pedido.igUserId, pedido.username, transacao.meta_app_id, ambiente).run();
      const linha = await env.DB.prepare(
        `SELECT id FROM hub_ig_accounts WHERE authorization_id = ? AND ig_user_id = ?`
      ).bind(autorizacaoId, pedido.igUserId).first();
      contaId = linha?.id ?? null;
    } catch {
      recusados.push({ ig_user_id: pedido.igUserId, motivo: 'já vinculado a outra empresa neste aplicativo' });
      continue;
    }

    // O cliente NÃO configura webhook no painel da Meta: inscrevemos por ele.
    let inscrito = false;
    let erroInscricao = '';
    try {
      inscrito = await assinarMensagens(env, {
        igUserId: pedido.igUserId, token, graphVersion: config.graph_version,
      });
    } catch (erro) {
      erroInscricao = String(erro?.message || 'falha ao inscrever').slice(0, 180);
    }

    await env.DB.prepare(
      `UPDATE hub_ig_accounts
          SET status = ?, assinado_em = CASE WHEN ? THEN datetime('now') ELSE assinado_em END, ultimo_erro = ?
        WHERE id = ?`
    ).bind(inscrito ? 'pronto_para_teste' : 'webhook_pendente', inscrito ? 1 : 0, erroInscricao, contaId).run();

    perfis.push({
      id: contaId,
      ig_user_id: pedido.igUserId,
      username: pedido.username,
      status: inscrito ? 'pronto_para_teste' : 'webhook_pendente',
      webhook: inscrito ? 'assinado' : 'pendente',
      erro: erroInscricao,
    });
  }

  // Some com o token pendente: ele já virou autorização.
  await env.DB.prepare(
    `UPDATE hub_connect_transactions
        SET status = 'confirmada', authorization_id = ?,
            token_cifra = '', token_iv = '', token_aad = '', perfis_oferecidos = '[]'
      WHERE id = ?`
  ).bind(autorizacaoId, transacao.id).run();

  await registrarAuditoria(env, {
    ator: `crm:${instalacao.nome}`, acao: 'conexao_confirmada',
    instalacao: instalacao.id, companyId: transacao.company_id,
    resultado: recusados.length ? 'parcial' : 'ok',
    detalhe: `${perfis.length} perfis vinculados`,
  });
  await publicarEvento(env, {
    companyId: transacao.company_id, tipo: 'conexao.confirmada',
    dados: { perfis: perfis.map(perfil => ({ ig_user_id: perfil.ig_user_id, username: perfil.username, status: perfil.status })) },
  });

  return json({
    ok: true,
    empresa: empresaDaInstalacao(instalacao),
    autorizacao_id: autorizacaoId,
    perfis,
    recusados,
    aviso: perfis.every(perfil => perfil.webhook === 'assinado')
      ? 'Perfis vinculados e inscritos. As mensagens do Direct já chegam ao seu CRM.'
      : 'Perfis vinculados. A inscrição no webhook de algum perfil ficou pendente — use "inscrever" para tentar de novo.',
  });
}, { recurso: 'perfis.conectar', escopo: 'conexoes', limite: 30, janela: 60 });
