// O que a pagina Claude do CRM usa: fila, historico e permissoes. Erros de regra
// voltam como { erro }, porque a classe McpError se perde na chamada entre Workers.

import { McpError } from './_shared.js';
import { autorizarPedido, lerPedido } from './oauth.js';
import { approveAndRun, listActions, reject } from './approvals.js';
import { definirPermissao, listarPermissoes } from './permissoes.js';

async function semQuebrar(fn) {
  try { return await fn(); } catch (error) {
    if (error instanceof McpError) return { erro: error.message };
    console.error(JSON.stringify({ level: 'error', scope: 'painel', message: error?.message }));
    return { erro: 'Erro interno do assistente. Tente de novo em instantes.' };
  }
}

export async function estadoDoPainel(env) {
  const [pendentes, acoes, permissoes] = await Promise.all([
    env.DB.prepare(
      `SELECT id, tool, title, summary, preview, created_at, expires_at FROM mcp_actions
       WHERE status = 'pending' AND decided_at IS NULL AND expires_at > datetime('now') ORDER BY created_at DESC LIMIT 50`
    ).all(),
    listActions(env, { status: 'todas', limit: 60 }),
    listarPermissoes(env),
  ]);
  return {
    pendentes: pendentes.results || [],
    historico: acoes.filter(a => a.status !== 'pending'),
    permissoes,
  };
}

export function decidirNoPainel(env, { id, decisao, quem } = {}) {
  return semQuebrar(async () => {
    if (!quem || !['aprovar', 'recusar'].includes(decisao)) throw new McpError('Decisão inválida', 'campo_invalido');
    if (decisao === 'recusar') { await reject(env, String(id), quem); return { resultado: 'Proposta recusada. Nada foi alterado.' }; }
    const { result } = await approveAndRun(env, String(id), quem);
    return { resultado: typeof result === 'string' ? result : 'Feito.' };
  });
}

export function permitirNoPainel(env, { tool, mode, quem } = {}) {
  return semQuebrar(async () => {
    if (!quem) throw new McpError('Falta quem está mudando', 'campo_invalido');
    return definirPermissao(env, String(tool), String(mode), quem);
  });
}

export function verConexao(env, params) {
  return semQuebrar(() => lerPedido(env, params));
}

export function conectarNoPainel(env, { params, quem, aceita } = {}) {
  return semQuebrar(async () => {
    if (!quem) throw new McpError('Falta quem está autorizando', 'campo_invalido');
    return autorizarPedido(env, params, quem, aceita === true);
  });
}
