// Instalações de CRM: credencial, autenticação servidor a servidor e limites.
//
// Uma instalação é "o CRM da empresa X, no ambiente Y". Ela fala com o Hub por
// uma credencial Bearer opaca, exclusiva, que mora no cofre do backend do CRM e
// NUNCA vai para o navegador. O Hub guarda só o verificador: o segredo aparece
// uma única vez, na emissão.
//
// A empresa de uma chamada vem SEMPRE da credencial validada. Nenhum
// identificador de empresa enviado pelo cliente é aceito como autorização.

import { HttpError, json } from '../../../functions/api/_utils.js';
import { hashDe, valorAleatorio } from './_cripto.js';
import { ambienteAtual } from './_hub.js';

export const PREFIXO = 'mhi_';

/** Resposta de erro da API: código estável + mensagem em pt-BR. */
export function erroApi(codigo, mensagem, status = 400) {
  return json({ erro: { codigo, mensagem } }, status);
}

export class ErroApi extends HttpError {
  constructor(codigo, mensagem, status = 400) {
    super(status, mensagem);
    this.codigo = codigo;
  }
}

export function respostaDeErro(erro) {
  if (erro instanceof ErroApi) return erroApi(erro.codigo, erro.message, erro.status);
  // Um HttpError que traga codigo proprio (a trava externa, por exemplo)
  // mantem esse codigo: o CRM precisa distinguir 'porta trancada' de
  // 'pedido malformado'.
  if (erro instanceof HttpError) return erroApi(erro.codigo || 'requisicao_invalida', erro.message, erro.status);
  console.error(JSON.stringify({ level: 'error', scope: 'hub:api-v1', message: erro?.message || 'erro desconhecido' }));
  return erroApi('erro_interno', 'Erro interno.', 500);
}

/** Gera uma credencial nova. O segredo só existe neste retorno. */
export async function emitirCredencial() {
  const segredo = `${PREFIXO}${valorAleatorio(36)}`;
  return {
    segredo,
    hash: await hashDe(segredo),
    prefixo: segredo.slice(0, PREFIXO.length + 6),
  };
}

function lerBearer(request) {
  const cabecalho = request.headers.get('Authorization') || '';
  const encontrado = cabecalho.match(/^Bearer\s+(\S+)$/i);
  return encontrado ? encontrado[1] : '';
}

/**
 * Autentica a chamada do backend de um CRM.
 * Devolve a instalação e a empresa. Lança ErroApi em qualquer recusa.
 */
export async function autenticarInstalacao(request, env) {
  const segredo = lerBearer(request);
  if (!segredo) {
    throw new ErroApi('credencial_ausente', 'Envie a credencial da instalação no cabeçalho Authorization: Bearer.', 401);
  }
  const instalacao = await env.DB.prepare(
    `SELECT i.id, i.company_id, i.nome, i.ambiente, i.retorno_url, i.status,
            i.retencao_eventos_dias, c.nome AS empresa_nome, c.slug AS empresa_slug,
            c.status AS empresa_status, c.retencao_mensagens
       FROM hub_installations i
       JOIN hub_companies c ON c.id = i.company_id
      WHERE i.credencial_hash = ?`
  ).bind(await hashDe(segredo)).first();

  // Mesma resposta para credencial inexistente e revogada: não entregamos pista
  // sobre o que existe do outro lado.
  if (!instalacao || instalacao.status === 'revogada') {
    throw new ErroApi('credencial_invalida', 'Credencial inválida ou revogada.', 401);
  }
  if (instalacao.status === 'suspensa') {
    throw new ErroApi('instalacao_suspensa', 'Esta instalação está suspensa. Fale com o administrador da plataforma.', 403);
  }
  if (instalacao.empresa_status !== 'ativa') {
    throw new ErroApi('empresa_inativa', 'A empresa desta instalação está inativa.', 403);
  }
  // O ambiente da instalação tem de ser o do servidor: uma credencial de teste
  // não opera em produção, e vice-versa.
  if (instalacao.ambiente !== ambienteAtual(env)) {
    throw new ErroApi('ambiente_incorreto', 'Esta credencial é de outro ambiente.', 403);
  }
  return instalacao;
}

/**
 * Limite de chamadas por instalação. Usa a mesma tabela do limitador público,
 * mas a chave é a instalação — e não o IP, que num CRM é sempre o mesmo.
 */
export async function limitarInstalacao(env, instalacao, escopo, limite, janelaSegundos) {
  const chave = await hashDe(`inst:${instalacao.id}:${escopo}`);
  const balde = Math.floor(Date.now() / (janelaSegundos * 1000));
  await env.DB.prepare(
    `INSERT INTO rate_limits (key, bucket, count) VALUES (?, ?, 1)
     ON CONFLICT(key, bucket) DO UPDATE SET count = count + 1`
  ).bind(chave, balde).run();
  const linha = await env.DB.prepare(`SELECT count FROM rate_limits WHERE key = ? AND bucket = ?`)
    .bind(chave, balde).first();
  if ((linha?.count || 0) > limite) {
    throw new ErroApi('limite_excedido', 'Limite de chamadas desta instalação excedido. Tente de novo em instantes.', 429);
  }
}

/** Marca atividade da instalação, para a tela administrativa. */
export async function registrarChamada(env, instalacaoId) {
  try {
    await env.DB.prepare(`UPDATE hub_installations SET ultima_chamada_em = datetime('now') WHERE id = ?`)
      .bind(instalacaoId).run();
  } catch { /* telemetria não pode derrubar a chamada */ }
}

/**
 * Entrada padrão de toda rota da API v1: autentica, limita e marca atividade.
 */
export async function contextoDaInstalacao(request, env, { escopo = 'geral', limite = 600, janela = 60 } = {}) {
  const instalacao = await autenticarInstalacao(request, env);
  await limitarInstalacao(env, instalacao, escopo, limite, janela);
  await registrarChamada(env, instalacao.id);
  return instalacao;
}

/** A URL de retorno precisa ser https e exatamente a cadastrada. */
export function retornoAutorizado(instalacao, pedido) {
  const cadastrada = String(instalacao.retorno_url || '').trim();
  if (!cadastrada) return '';
  if (!pedido) return cadastrada;
  // Compara origem + caminho; nada de prefixo solto, que abriria redirecionamento.
  let a, b;
  try { a = new URL(cadastrada); b = new URL(String(pedido)); } catch { return ''; }
  if (a.origin !== b.origin || a.pathname !== b.pathname) return '';
  return cadastrada;
}

/**
 * Contexto autenticado do token que fica PENDENTE numa transação.
 * É diferente do contexto da autorização: enquanto o gestor não confirma, o
 * token não vale como conexão, e trocar de contexto na confirmação é o que
 * marca essa passagem.
 */
export function contextoDaTransacao(transacao) {
  return {
    escopo: 'transacao_token',
    ambiente: transacao.ambiente,
    registro: `transacao:${transacao.id}`,
    app: transacao.meta_app_id,
    empresa: transacao.company_id,
  };
}

/** Trilha das ações administrativas sobre instalações. */
export async function registrarAuditoria(env, { ator, acao, instalacao, companyId, resultado = 'ok', detalhe = '' }) {
  try {
    await env.DB.prepare(
      `INSERT INTO hub_audit (ator, acao, company_id, alvo, resultado, detalhe) VALUES (?, ?, ?, ?, ?, ?)`
    ).bind(
      String(ator || '').slice(0, 120), acao, companyId ?? null,
      instalacao ? `instalacao:${instalacao}` : '', resultado, String(detalhe).slice(0, 500),
    ).run();
  } catch (erro) {
    console.error(JSON.stringify({ level: 'error', scope: 'hub:auditoria-instalacao', acao, message: erro?.message }));
  }
}
