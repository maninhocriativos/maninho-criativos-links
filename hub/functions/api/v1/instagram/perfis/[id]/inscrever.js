// Repete a inscrição no campo messages, com segurança, quando ficou pendente.

import { json } from '../../../../../../../functions/api/_utils.js';
import { ambienteAtual, configMeta, tokenVerificacao } from '../../../../_hub.js';
import { ErroApi } from '../../../../_instalacoes.js';
import { contaAutorizada, marcarReconexao, tokenDaConta } from '../../../../_instagram.js';
import { assinarMensagens } from '../../../../_meta.js';
import { rotaDaInstalacao } from '../../../_base.js';

export const onRequestPost = rotaDaInstalacao(async ({ env, params, instalacao }) => {
  const ambiente = ambienteAtual(env);
  const conta = await contaAutorizada(env, {
    companyId: instalacao.company_id, contaId: Number(params.id), ambiente,
  });
  const config = await configMeta(env);

  if (!(await tokenVerificacao(env))) {
    throw new ErroApi('webhook_nao_configurado',
      'O webhook do aplicativo ainda não está configurado no Hub. Fale com o administrador da plataforma.', 503);
  }

  let token;
  try {
    token = await tokenDaConta(env, conta);
  } catch (erro) {
    if (erro?.status === 409) await marcarReconexao(env, { autorizacaoId: conta.autorizacao_id, motivo: 'token ilegível' });
    throw erro;
  }

  let inscrito = false;
  let mensagemErro = '';
  try {
    inscrito = await assinarMensagens(env, { igUserId: conta.ig_user_id, token, graphVersion: config.graph_version });
  } catch (erro) {
    if (erro?.status === 409) await marcarReconexao(env, { autorizacaoId: conta.autorizacao_id, motivo: 'autorização revogada' });
    mensagemErro = String(erro?.message || '').slice(0, 180);
  }

  // Repetir é seguro: nada é duplicado, só o estado muda.
  await env.DB.prepare(
    `UPDATE hub_ig_accounts
        SET status = ?, assinado_em = CASE WHEN ? THEN datetime('now') ELSE assinado_em END, ultimo_erro = ?
      WHERE id = ?`
  ).bind(inscrito ? 'pronto_para_teste' : 'webhook_pendente', inscrito ? 1 : 0, mensagemErro, conta.id).run();

  return json({
    ok: inscrito,
    perfil: { id: conta.id, ig_user_id: conta.ig_user_id, username: conta.username },
    webhook: inscrito ? 'assinado' : 'pendente',
    erro: mensagemErro,
  });
}, { escopo: 'perfis', limite: 60, janela: 60 });
