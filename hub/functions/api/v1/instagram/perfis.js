// Perfis da empresa autenticada. Só dela: a empresa vem da credencial.

import { json } from '../../../../../functions/api/_utils.js';
import { ambienteAtual } from '../../_hub.js';
import { ROTULOS, contasDaEmpresa } from '../../_instagram.js';
import { empresaDaInstalacao, rotaDaInstalacao } from '../_base.js';

export const onRequestGet = rotaDaInstalacao(async ({ env, instalacao }) => {
  const ambiente = ambienteAtual(env);
  const contas = await contasDaEmpresa(env, instalacao.company_id, ambiente);

  return json({
    empresa: empresaDaInstalacao(instalacao),
    ambiente,
    perfis: contas.map(conta => ({
      id: conta.id,
      ig_user_id: conta.ig_user_id,
      username: conta.username,
      portfolio: conta.client_business_id || '',
      status: conta.status,
      status_rotulo: ROTULOS[conta.status] || conta.status,
      webhook: conta.assinado_em ? 'assinado' : 'pendente',
      assinado_em: conta.assinado_em,
      ultima_atividade_em: conta.ultima_atividade_em,
      erro: conta.ultimo_erro || '',
    })),
  });
});
