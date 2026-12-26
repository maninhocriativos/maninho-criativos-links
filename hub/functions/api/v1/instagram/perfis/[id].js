// Desconecta UM perfil. Os demais da mesma autorização continuam funcionando.

import { json } from '../../../../../../functions/api/_utils.js';
import { ambienteAtual } from '../../../_hub.js';
import { registrarAuditoria } from '../../../_instalacoes.js';
import { contaAutorizada } from '../../../_instagram.js';
import { publicarEvento } from '../../../_eventos.js';
import { rotaDaInstalacao } from '../../_base.js';

export const onRequestDelete = rotaDaInstalacao(async ({ env, params, instalacao }) => {
  const ambiente = ambienteAtual(env);
  const conta = await contaAutorizada(env, {
    companyId: instalacao.company_id, contaId: Number(params.id), ambiente,
  });

  await env.DB.prepare(`UPDATE hub_ig_accounts SET status = 'desconectado', ultimo_erro = '' WHERE id = ?`)
    .bind(conta.id).run();

  // Sem nenhum perfil ativo, a autorização fica sem uso: o segredo some.
  const restantes = await env.DB.prepare(
    `SELECT COUNT(*) AS total FROM hub_ig_accounts WHERE authorization_id = ? AND status <> 'desconectado'`
  ).bind(conta.autorizacao_id).first();

  let tokenEliminado = false;
  if (!restantes?.total) {
    await env.DB.prepare(
      `UPDATE hub_authorizations
          SET token_cifra = '', token_iv = '', token_aad = '', perfis_oferecidos = '[]', status = 'revogado'
        WHERE id = ?`
    ).bind(conta.autorizacao_id).run();
    tokenEliminado = true;
  }

  await registrarAuditoria(env, {
    ator: `crm:${instalacao.nome}`, acao: 'desconectar_perfil',
    instalacao: instalacao.id, companyId: instalacao.company_id,
    detalhe: tokenEliminado ? 'token eliminado: autorização sem perfis' : 'demais perfis preservados',
  });
  await publicarEvento(env, {
    companyId: instalacao.company_id, tipo: 'perfil.desconectado', contaId: conta.id,
    dados: { ig_user_id: conta.ig_user_id, username: conta.username },
  });

  // O histórico NÃO é apagado aqui: desconectar não é excluir dados.
  return json({ ok: true, token_eliminado: tokenEliminado });
// revogacao: true — desconectar continua permitido com a trava externa
// ativa. Fechar a porta nao pode prender ninguem dentro.
}, { escopo: 'perfis', limite: 60, janela: 60, revogacao: true });
