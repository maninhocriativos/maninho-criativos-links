// Passo 1 do fluxo que nasce no CRM: criar a transação de conexão.
//
// O backend do CRM chama aqui com a credencial da instalação, depois de ter
// validado a própria sessão, a função do gestor e o CSRF do lado dele. O Hub
// não vê a sessão do CRM: ele confia na credencial e guarda as referências
// opacas do gestor e da sessão só para conferir, no resgate, que quem termina é
// quem começou.
//
// O que volta para o navegador é um código opaco de uso único — nunca a
// credencial, nunca o identificador interno da empresa.

import { json, readJson, text } from '../../../../../../functions/api/_utils.js';
import { hashDe, valorAleatorio } from '../../../_cripto.js';
import { ambienteAtual, configMeta, enderecos, origemConfiavel, segredoDoApp } from '../../../_hub.js';
import { ErroApi, registrarAuditoria, retornoAutorizado } from '../../../_instalacoes.js';
import { empresaDaInstalacao, rotaDaInstalacao } from '../../_base.js';

export const VALIDADE_MINUTOS = 10;

export const onRequestPost = rotaDaInstalacao(async ({ request, env, instalacao }) => {
  const corpo = await readJson(request, 4_096).catch(() => ({}));
  const gestorRef = text(corpo.gestor_ref, { required: true, max: 120 });
  const sessaoRef = text(corpo.sessao_ref, { required: true, max: 160 });

  const origem = origemConfiavel(env);
  if (!origem) throw new ErroApi('hub_sem_origem', 'A origem HTTPS do Hub não está configurada.', 503);

  // O retorno tem de ser exatamente o cadastrado para esta instalação.
  const retorno = retornoAutorizado(instalacao, corpo.retorno_url);
  if (!retorno) {
    throw new ErroApi('retorno_nao_autorizado',
      'A URL de retorno não está cadastrada para esta instalação. Cadastre-a no painel do Hub antes de conectar.', 400);
  }

  const config = await configMeta(env);
  if (!config.app_id || !config.config_id) {
    throw new ErroApi('app_incompleto', 'O aplicativo da Meta ainda não está configurado no Hub.', 503);
  }
  const segredo = await segredoDoApp(env);
  if (!segredo.valor) {
    throw new ErroApi('app_incompleto', 'O App Secret da Meta ainda não está configurado no Hub.', 503);
  }
  if (!enderecos(env).definida) {
    throw new ErroApi('hub_sem_origem', 'A origem HTTPS do Hub não está configurada.', 503);
  }

  const ambiente = ambienteAtual(env);
  const codigo = valorAleatorio(32);

  // Limpa o que já venceu antes de criar mais uma.
  await env.DB.prepare(
    `UPDATE hub_connect_transactions SET status = 'expirada'
      WHERE status IN ('iniciada', 'aberta', 'autorizada') AND expira_em <= datetime('now')`
  ).run();

  const criada = await env.DB.prepare(
    `INSERT INTO hub_connect_transactions
       (installation_id, company_id, ambiente, meta_app_id, config_id,
        gestor_ref, sessao_ref, inicio_hash, retorno_url, status, expira_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'iniciada', datetime('now', ?))
     RETURNING id`
  ).bind(
    instalacao.id, instalacao.company_id, ambiente, config.app_id, config.config_id,
    gestorRef, sessaoRef, await hashDe(codigo), retorno, `+${VALIDADE_MINUTOS} minutes`,
  ).first();

  await registrarAuditoria(env, {
    ator: `crm:${instalacao.nome}`, acao: 'conexao_iniciada',
    instalacao: instalacao.id, companyId: instalacao.company_id,
    detalhe: `transacao ${criada.id}`,
  });

  return json({
    transacao_id: criada.id,
    // É esta URL que o CRM abre no navegador do gestor.
    url: `${origem}/conectar/${codigo}`,
    expira_em_segundos: VALIDADE_MINUTOS * 60,
    empresa: empresaDaInstalacao(instalacao),
    aviso: `A conexão será vinculada a ${instalacao.empresa_nome}. A senha do Instagram é digitada só na tela da Meta.`,
  });
}, { recurso: 'perfis.conectar', escopo: 'conexoes', limite: 30, janela: 60 });
