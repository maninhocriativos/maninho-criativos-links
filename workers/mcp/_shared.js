// Utilitarios compartilhados do servidor MCP da Maninho Criativos.

export const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8' };

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...headers } });
}

export function noStore(headers = {}) {
  return { 'Cache-Control': 'no-store', ...headers };
}

export async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(value)));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export function base64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256Base64Url(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(value)));
  return base64Url(new Uint8Array(digest));
}

export function randomToken(bytes = 32) {
  return base64Url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]
  ));
}

export function centsToBRL(cents) {
  const value = Number(cents || 0) / 100;
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

// Data de negocio em America/Manaus (UTC-4), no formato YYYY-MM-DD.
export function manausToday(now = new Date()) {
  return new Date(now.getTime() - 4 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function clientIp(request) {
  return request.headers.get('CF-Connecting-IP') || 'desconhecido';
}

export async function audit(env, kind, { tool = '', detail = '', subject = '' } = {}) {
  try {
    await env.DB.prepare(
      `INSERT INTO mcp_audit (kind, tool, detail, subject) VALUES (?, ?, ?, ?)`
    ).bind(String(kind), String(tool), String(detail).slice(0, 2000), String(subject)).run();
  } catch (error) {
    console.error(JSON.stringify({ level: 'error', scope: 'audit', message: error?.message }));
  }
}

// Limite simples por IP, reaproveitando a tabela rate_limits do painel.
export async function rateLimit(env, request, scope, limit, windowSeconds) {
  const key = await sha256Hex(`mcp:${scope}:${clientIp(request)}`);
  const bucket = Math.floor(Date.now() / (windowSeconds * 1000));
  await env.DB.prepare(
    `INSERT INTO rate_limits (key, bucket, count) VALUES (?, ?, 1)
     ON CONFLICT(key, bucket) DO UPDATE SET count = count + 1`
  ).bind(key, bucket).run();
  const row = await env.DB.prepare(
    `SELECT count FROM rate_limits WHERE key = ? AND bucket = ?`
  ).bind(key, bucket).first();
  return (row?.count || 0) <= limit;
}

const SQL_PROIBIDO = /\b(insert|update|delete|drop|alter|create|replace|attach|detach|pragma|vacuum|reindex|begin|commit|rollback)\b/i;

// Só leitura, uma consulta por vez. Vale para o banco do site e para o do CRM.
export function validarSelect(valor) {
  const sql = String(valor || '').trim().replace(/;+\s*$/, '');
  if (!sql) throw new McpError('Informe a consulta SQL', 'campo_ausente');
  if (!/^(select|with)\b/i.test(sql)) {
    throw new McpError('Só aceito consultas que começam com SELECT ou WITH', 'sql_bloqueado');
  }
  if (sql.includes(';')) throw new McpError('Uma consulta por vez, sem ponto e vírgula no meio', 'sql_bloqueado');
  if (SQL_PROIBIDO.test(sql)) throw new McpError('Esta consulta tem comandos de escrita. Aqui só faço leitura.', 'sql_bloqueado');
  return sql;
}

// Onde o dono aprova, recusa e muda as permissões: a página Claude do CRM.
export const TELA_APROVACOES = 'https://crm.maninhocriativos.com.br/claude';
// Onde a pessoa entra e autoriza a conexão de um aplicativo.
export const TELA_CONEXAO = 'https://crm.maninhocriativos.com.br/conectar';

export class McpError extends Error {
  constructor(message, code = 'erro') { super(message); this.code = code; }
}

export function requireText(value, field, { max = 500, required = true } = {}) {
  const result = typeof value === 'string' ? value.trim() : '';
  if (required && !result) throw new McpError(`Campo obrigatório ausente: ${field}`, 'campo_ausente');
  if (result.length > max) throw new McpError(`Campo ${field} excede ${max} caracteres`, 'campo_invalido');
  return result;
}

export function requireCents(value, field) {
  const result = Number(value);
  if (!Number.isInteger(result) || result <= 0 || result > 100_000_000) {
    throw new McpError(`${field} deve ser um valor em centavos inteiro e positivo`, 'campo_invalido');
  }
  return result;
}

export function requireDate(value, field, { required = true } = {}) {
  const result = typeof value === 'string' ? value.trim() : '';
  if (!result) {
    if (required) throw new McpError(`Campo obrigatório ausente: ${field}`, 'campo_ausente');
    return '';
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(result)) {
    throw new McpError(`${field} deve estar no formato AAAA-MM-DD`, 'campo_invalido');
  }
  return result;
}

export function oneOf(value, options, field, fallback) {
  const result = typeof value === 'string' ? value.trim() : '';
  if (!result && fallback !== undefined) return fallback;
  if (!options.includes(result)) {
    throw new McpError(`${field} deve ser um de: ${options.join(', ')}`, 'campo_invalido');
  }
  return result;
}

// Permissões que o dono desligou na tela. Sem a tabela (migração 0030), nada está desligado.
export async function permissoesDesligadas(env) {
  try {
    const { results } = await env.DB.prepare('SELECT tool FROM mcp_tool_blocked').all();
    return new Set((results || []).map(l => l.tool));
  } catch (error) {
    if (/no such table/i.test(error?.message || '')) return new Set();
    throw error;
  }
}
