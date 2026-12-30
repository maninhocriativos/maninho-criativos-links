// Confere autorização e inscrição do perfil. NUNCA envia mensagem.

import { limparFalhas } from '../../../../_seguranca.js';
import { json } from '../../../../../../../functions/api/_utils.js';
import { ambienteAtual, configMeta } from '../../../../_hub.js';
import { contaAutorizada, marcarReconexao, tokenDaConta } from '../../../../_instagram.js';
import { verificarInscricao } from '../../../../_meta.js';
import { rotaDaInstalacao } from '../../../_base.js';

export const onRequestPost = rotaDaInstalacao(async ({ env, params, instalacao }) => {
  const ambiente = ambienteAtual(env);
  const conta = await contaAutorizada(env, {
    companyId: instalacao.company_id, contaId: Number(params.id), ambiente,
  });
  const config = await configMeta(env);

  let token;
  try {
    token = await tokenDaConta(env, conta);
  } catch (erro) {
    if (erro?.status === 409) await marcarReconexao(env, { autorizacaoId: conta.autorizacao_id, motivo: 'token ilegível' });
    throw erro;
  }

  const { inscrito, campos } = await verificarInscricao(env, {
    igUserId: conta.ig_user_id, token, graphVersion: config.graph_version,
  });
  await env.DB.prepare(`UPDATE hub_ig_accounts SET status = ?, ultimo_erro = '' WHERE id = ?`)
    .bind(inscrito ? 'ativo' : 'webhook_pendente', conta.id).run();
  if (inscrito) await limparFalhas(env, conta.id);

  return json({
    ok: true,
    perfil: { id: conta.id, ig_user_id: conta.ig_user_id, username: conta.username },
    autorizacao: 'valida',
    webhook: inscrito ? 'assinado' : 'pendente',
    campos,
    // Dito de forma explícita: este teste não fala com nenhum cliente.
    resultado: inscrito
      ? 'Autorização válida e perfil inscrito em messages. Nenhuma mensagem foi enviada.'
      : 'Autorização válida, mas o perfil não está inscrito em messages.',
  });
}, { escopo: 'perfis', limite: 60, janela: 60 });
