// Servidor MCP da Maninho Criativos.
//
// Tres portas:
//   /mcp         — protocolo MCP (JSON-RPC), protegido por OAuth 2.1
//   /manitinha/mcp — o mesmo protocolo, so com as duas ferramentas da Manitinha
//   /oauth/*     — autorizacao do aplicativo (ChatGPT, Claude, etc.)
//
// O CRM usa mais uma, a classe Painel (fim do arquivo): so existe pela
// ligacao interna da Cloudflare, sem endereco na internet.
//
// Nada que o assistente pede e executado sem o dono aprovar, na conversa ou na tela.

import { WorkerEntrypoint } from 'cloudflare:workers';

import { escapeHtml, json, noStore, rateLimit, TELA_APROVACOES } from './_shared.js';
import {
  authorizationServerMetadata, authorizeGet,
  authenticateBearer, protectedResourceMetadata, registerClient,
  PORTA_MANITINHA, revokeEndpoint, tokenEndpoint, unauthorized,
} from './oauth.js';
import { abrirStream, handleMcpRequest } from './mcp.js';
import { conectarNoPainel, decidirNoPainel, estadoDoPainel, permitirNoPainel, verConexao } from './painel.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Mcp-Session-Id, MCP-Protocol-Version',
  'Access-Control-Expose-Headers': 'WWW-Authenticate, Mcp-Session-Id',
  'Access-Control-Max-Age': '86400',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
};

function homePage(url) {
  return new Response(
    `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Servidor MCP — Maninho Criativos</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#070b14;color:#e8edf7;
font-family:system-ui,sans-serif;padding:24px}.c{max-width:520px}h1{font-size:22px;margin:0 0 10px}
p{color:#8b98b5;line-height:1.6}code{background:#0e1424;border:1px solid #1d2742;border-radius:6px;
padding:2px 7px;font-size:13px;color:#9fc8f5}a{color:#58a6ff}</style></head>
<body><div class="c"><h1>Servidor MCP — Maninho Criativos</h1>
<p>Endereço para conectar no seu assistente:<br><code>${escapeHtml(url.origin)}/mcp</code></p>
<p>A autenticação é OAuth: o aplicativo se registra sozinho e pede o seu login do CRM.</p>
<p>Para aprovar o que o assistente propõe: <a href="${TELA_APROVACOES}">página Claude do CRM</a></p></div></body></html>`,
    { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', ...SECURITY_HEADERS } },
  );
}

function withHeaders(response, extra) {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(extra)) headers.set(key, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method;

  if (method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });

  if (path === '/') return homePage(url);

  // Verificação de saúde: este ambiente aceita derivar PBKDF2 com N iterações?
  // O Workers recusa acima de 100.000, em qualquer plano, e o runtime local
  // aceita — foi assim que se descobriu por que salvar a senha falhava só em
  // produção. Não tem a ver com plano nem com limite de CPU.
  if (path === '/saude' && method === 'GET') {
    if (!await rateLimit(env, request, 'saude', 30, 60 * 60)) {
      return json({ erro: 'Muitas verificações seguidas' }, 429, noStore());
    }
    const pedidas = Number(url.searchParams.get('iteracoes') || 100_000);
    const iteracoes = Number.isInteger(pedidas) && pedidas > 0 && pedidas <= 300_000 ? pedidas : 100_000;
    const inicio = Date.now();
    try {
      const chave = await crypto.subtle.importKey(
        'raw', new TextEncoder().encode('verificacao-de-saude'), 'PBKDF2', false, ['deriveBits'],
      );
      await crypto.subtle.deriveBits(
        { name: 'PBKDF2', salt: new Uint8Array(16), iterations: iteracoes, hash: 'SHA-256' }, chave, 256,
      );
      return json({ ok: true, iteracoes, ms: Date.now() - inicio }, 200, noStore());
    } catch (error) {
      return json({
        ok: false, iteracoes, ms: Date.now() - inicio,
        erro: error?.name || 'erro', mensagem: error?.message || String(error),
      }, 200, noStore());
    }
  }

  // ── descoberta do OAuth ──
  if (method === 'GET' && path.startsWith('/.well-known/oauth-protected-resource')) {
    return withHeaders(protectedResourceMetadata(request, env), CORS);
  }
  if (method === 'GET' && path.startsWith('/.well-known/oauth-authorization-server')) {
    return withHeaders(authorizationServerMetadata(request, env), CORS);
  }
  // Alguns clientes procuram o metadata do OpenID Connect no mesmo lugar.
  if (method === 'GET' && path === '/.well-known/openid-configuration') {
    return withHeaders(authorizationServerMetadata(request, env), CORS);
  }

  // ── fluxo do OAuth ──
  if (path === '/oauth/register' && method === 'POST') return withHeaders(await registerClient(request, env), CORS);
  if (path === '/oauth/authorize' && method === 'GET') return authorizeGet(request, env);
  if (path === '/oauth/token' && method === 'POST') return withHeaders(await tokenEndpoint(request, env), CORS);
  if (path === '/oauth/revoke' && method === 'POST') return withHeaders(await revokeEndpoint(request, env), CORS);

  // ── protocolo MCP ──
  if (path === '/mcp' || path === PORTA_MANITINHA) {
    const manitinha = path === PORTA_MANITINHA;
    if (method !== 'POST' && method !== 'GET' && method !== 'DELETE') {
      return json({ error: 'Use POST com JSON-RPC neste endereço' }, 405, { ...CORS, Allow: 'GET, POST, DELETE, OPTIONS' });
    }
    const session = await authenticateBearer(request, env, { manitinha });
    if (!session) return withHeaders(unauthorized(request, env, manitinha ? path : ''), CORS);
    // Encerrar a sessão: não guardamos estado por sessão, só confirmamos.
    if (method === 'DELETE') return withHeaders(new Response(null, { status: 204 }), CORS);
    if (method === 'GET') {
      const aceita = (request.headers.get('Accept') || '').toLowerCase();
      if (!aceita.includes('text/event-stream')) {
        return json({ error: 'Use POST com JSON-RPC neste endereço' }, 405, { ...CORS, Allow: 'GET, POST, DELETE, OPTIONS' });
      }
      return withHeaders(abrirStream(request.headers.get('Mcp-Session-Id') || crypto.randomUUID()), CORS);
    }
    return withHeaders(await handleMcpRequest(request, env, session, manitinha ? 'manitinha' : 'principal'), CORS);
  }

  // A tela antiga foi para o CRM.
  if (path.startsWith('/aprovacoes')) return Response.redirect(TELA_APROVACOES, 302);

  return json({ error: 'Não encontrado' }, 404, noStore());
}

// Chamada pelo CRM (binding ASSISTENTE, entrypoint Painel). Quem confere o login
// e se a pessoa e administradora e o CRM, antes de chamar.
export class Painel extends WorkerEntrypoint {
  estado(pedido) { return estadoDoPainel(this.env, pedido); }
  decidir(pedido) { return decidirNoPainel(this.env, pedido); }
  permitir(pedido) { return permitirNoPainel(this.env, pedido); }
  pedidoDeConexao(params) { return verConexao(this.env, params); }
  conectar(pedido) { return conectarNoPainel(this.env, pedido); }
}

export default {
  async fetch(request, env) {
    try {
      const response = await route(request, env);
      const contentType = response.headers.get('Content-Type') || '';
      if (contentType.includes('text/html')) {
        // Uma tela pode trazer o próprio CSP (a de autorização precisa liberar
        // a origem do aplicativo em form-action). Nesse caso o dela vale.
        const cabecalhos = { ...SECURITY_HEADERS };
        if (response.headers.get('Content-Security-Policy')) delete cabecalhos['Content-Security-Policy'];
        return withHeaders(response, cabecalhos);
      }
      return withHeaders(response, { 'X-Content-Type-Options': 'nosniff' });
    } catch (error) {
      console.error(JSON.stringify({ level: 'error', scope: 'fetch', message: error?.message, stack: error?.stack }));
      return json({ error: 'Erro interno' }, 500, noStore());
    }
  },
};
