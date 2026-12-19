// Estilo e casca das telas do servidor MCP (autorizar acesso, definir senha).

import { escapeHtml } from './_shared.js';

export const PAGE_STYLE = `
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#070b14;
font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#e8edf7;padding:24px}
.card{width:100%;max-width:400px;background:#0e1424;border:1px solid #1d2742;border-radius:18px;padding:32px}
h1{font-size:19px;margin:0 0 6px}p.sub{margin:0 0 24px;color:#8b98b5;font-size:14px;line-height:1.5}
label{display:block;font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:#8b98b5;margin:16px 0 6px}
input{width:100%;padding:12px 14px;border-radius:10px;border:1px solid #243052;background:#070b14;color:#e8edf7;font-size:15px}
input:focus{outline:2px solid #1683ff;outline-offset:1px;border-color:#1683ff}
button{width:100%;margin-top:24px;padding:13px;border:0;border-radius:10px;background:#1683ff;color:#fff;
font-size:15px;font-weight:600;cursor:pointer}button:hover{background:#0b6fe0}
.err{margin:16px 0 0;padding:11px 13px;border-radius:9px;background:#3b1220;border:1px solid #6b1f33;color:#ffb3c4;font-size:14px}
.good{margin:16px 0 0;padding:11px 13px;border-radius:9px;background:#0c2a18;border:1px solid #1d6b3e;color:#8ff0b5;font-size:14px}
.app{margin:0 0 20px;padding:11px 13px;border-radius:9px;background:#0a2744;border:1px solid #16406e;font-size:13px;color:#9fc8f5}
.code-input{text-align:center;letter-spacing:10px;font-size:26px;font-weight:700}
.foot{margin-top:20px;font-size:12px;color:#5c6782;text-align:center;line-height:1.5}
.hint{margin:6px 0 0;font-size:12px;color:#5c6782}
a{color:#58a6ff}`;

// `csp` existe para a tela de autorização: o formulário dela termina num
// redirecionamento para o site do aplicativo (chatgpt.com), e o navegador
// aplica `form-action` também a esse redirecionamento. Com apenas 'self' o
// Chrome cancela a volta em silêncio — a tela parece não fazer nada.
export function page(title, inner, { status = 200, csp = '' } = {}) {
  const headers = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' };
  if (csp) headers['Content-Security-Policy'] = csp;
  return new Response(
    `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${escapeHtml(title)} — Maninho Criativos</title><style>${PAGE_STYLE}</style></head>
<body><div class="card">${inner}</div></body></html>`,
    { status, headers },
  );
}

// Origem de um endereço de retorno, para liberar só ela no form-action.
export function origemDe(uri) {
  try { return new URL(uri).origin; } catch { return ''; }
}

export function hiddenFields(params) {
  return Object.entries(params)
    .map(([key, value]) => `<input type="hidden" name="${escapeHtml(key)}" value="${escapeHtml(value)}">`)
    .join('');
}
