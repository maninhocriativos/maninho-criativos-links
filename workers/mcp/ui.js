// Estilo e casca das telas do servidor MCP (autorizar acesso, definir senha).

import { escapeHtml } from './_shared.js';

// O CSP destas telas não deixa carregar imagem de fora, por isso o logotipo vem embutido.
export const LOGO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 193 66" width="152" height="52" style="display:block;margin:0 0 22px" role="img" aria-label="Maninho Criativos"><defs><linearGradient id="mg" gradientUnits="userSpaceOnUse" x1="0" x2="52"><stop stop-color="#3fe3ff"/><stop offset=".58" stop-color="#19baff"/><stop offset="1" stop-color="#398aff"/></linearGradient><linearGradient id="mt" gradientUnits="userSpaceOnUse" x1="62" x2="193"><stop stop-color="#3fe3ff"/><stop offset=".58" stop-color="#19baff"/><stop offset="1" stop-color="#398aff"/></linearGradient></defs><rect x=".85" y=".85" width="50.3" height="64.3" rx="25.15" fill="none" stroke="url(#mg)" stroke-width="1.7"/><path fill="url(#mg)" d="M13.34 44.6L13.34 21.5L16.88 21.5L26.97 38.36L25.13 38.36L35.06 21.5L38.59 21.5L38.62 44.6L34.56 44.6L34.53 27.87L35.39 27.87L26.94 41.96L25.03 41.96L16.45 27.87L17.44 27.87L17.44 44.6Z"/><path fill="#ffffff" d="M63.75 30.5L63.75 13L67.83 13L75.08 24.9L72.93 24.9L79.97 13L84.05 13L84.1 30.5L79.55 30.5L79.5 19.92L80.28 19.92L75 28.78L72.8 28.78L67.38 19.92L68.33 19.92L68.33 30.5ZM84.75 30.5L92.48 13L97.35 13L105.1 30.5L99.95 30.5L93.9 15.43L95.85 15.43L89.8 30.5ZM88.98 27.1L90.25 23.45L98.8 23.45L100.07 27.1ZM105.75 30.5L105.75 13L109.83 13L119.48 24.65L117.55 24.65L117.55 13L122.4 13L122.4 30.5L118.33 30.5L108.68 18.85L110.6 18.85L110.6 30.5ZM125.15 30.5L125.15 13L130.1 13L130.1 30.5ZM132.88 30.5L132.88 13L136.95 13L146.6 24.65L144.68 24.65L144.68 13L149.53 13L149.53 30.5L145.45 30.5L135.8 18.85L137.73 18.85L137.73 30.5ZM163.98 30.5L163.98 13L168.93 13L168.93 30.5ZM152.28 30.5L152.28 13L157.23 13L157.23 30.5ZM156.88 23.68L156.88 19.58L164.33 19.58L164.33 23.68ZM180.5 30.85Q178.4 30.85 176.63 30.18Q174.85 29.5 173.54 28.26Q172.23 27.03 171.5 25.38Q170.78 23.73 170.78 21.75Q170.78 19.77 171.5 18.13Q172.23 16.48 173.54 15.24Q174.85 14 176.63 13.33Q178.4 12.65 180.5 12.65Q182.63 12.65 184.39 13.33Q186.15 14 187.45 15.24Q188.75 16.48 189.49 18.13Q190.23 19.77 190.23 21.75Q190.23 23.73 189.49 25.39Q188.75 27.05 187.45 28.28Q186.15 29.5 184.39 30.18Q182.63 30.85 180.5 30.85ZM180.5 26.75Q181.5 26.75 182.36 26.4Q183.23 26.05 183.86 25.39Q184.5 24.73 184.86 23.8Q185.23 22.88 185.23 21.75Q185.23 20.6 184.86 19.69Q184.5 18.77 183.86 18.11Q183.23 17.45 182.36 17.1Q181.5 16.75 180.5 16.75Q179.5 16.75 178.64 17.1Q177.78 17.45 177.14 18.11Q176.5 18.77 176.14 19.69Q175.78 20.6 175.78 21.75Q175.78 22.88 176.14 23.8Q176.5 24.73 177.14 25.39Q177.78 26.05 178.64 26.4Q179.5 26.75 180.5 26.75Z"/><path fill="url(#mt)" d="M68.27 52.15Q67.07 52.15 66.04 51.75Q65.02 51.36 64.26 50.63Q63.5 49.9 63.08 48.91Q62.66 47.92 62.66 46.75Q62.66 45.58 63.08 44.59Q63.5 43.6 64.27 42.87Q65.03 42.15 66.05 41.75Q67.07 41.35 68.29 41.35Q69.58 41.35 70.64 41.79Q71.71 42.24 72.44 43.11L71.18 44.29Q70.61 43.68 69.91 43.37Q69.2 43.06 68.38 43.06Q67.55 43.06 66.87 43.33Q66.19 43.6 65.68 44.1Q65.18 44.59 64.9 45.27Q64.63 45.94 64.63 46.75Q64.63 47.56 64.9 48.24Q65.18 48.91 65.68 49.41Q66.19 49.9 66.87 50.17Q67.55 50.44 68.38 50.44Q69.2 50.44 69.91 50.13Q70.61 49.83 71.18 49.2L72.44 50.4Q71.71 51.25 70.64 51.7Q69.58 52.15 68.27 52.15ZM78.68 52L78.68 41.5L82.99 41.5Q85.09 41.5 86.28 42.49Q87.47 43.48 87.47 45.24Q87.47 46.39 86.93 47.22Q86.39 48.06 85.39 48.5Q84.4 48.94 83 48.94L79.76 48.94L80.63 48.06L80.63 52ZM85.55 52L82.9 48.19L84.98 48.19L87.65 52ZM80.63 48.27L79.76 47.34L82.91 47.34Q84.2 47.34 84.85 46.78Q85.51 46.23 85.51 45.24Q85.51 44.23 84.85 43.69Q84.2 43.15 82.91 43.15L79.76 43.15L80.63 42.19ZM94.15 52L94.15 41.5L96.1 41.5L96.1 52ZM101.95 52L106.67 41.5L108.59 41.5L113.33 52L111.29 52L107.23 42.54L108.01 42.54L103.96 52ZM104.12 49.57L104.65 48.04L110.32 48.04L110.84 49.57ZM121.3 52L121.3 43.15L117.82 43.15L117.82 41.5L126.73 41.5L126.73 43.15L123.24 43.15L123.24 52ZM132.7 52L132.7 41.5L134.65 41.5L134.65 52ZM145.08 52L140.5 41.5L142.61 41.5L146.7 51L145.49 51L149.63 41.5L151.58 41.5L147.01 52ZM162.34 52.15Q161.1 52.15 160.07 51.75Q159.04 51.34 158.27 50.61Q157.51 49.89 157.09 48.9Q156.67 47.92 156.67 46.75Q156.67 45.58 157.09 44.6Q157.51 43.62 158.27 42.89Q159.04 42.16 160.07 41.76Q161.1 41.35 162.32 41.35Q163.55 41.35 164.58 41.76Q165.61 42.16 166.37 42.89Q167.14 43.62 167.56 44.6Q167.98 45.58 167.98 46.75Q167.98 47.92 167.56 48.91Q167.14 49.9 166.37 50.62Q165.61 51.34 164.58 51.75Q163.55 52.15 162.34 52.15ZM162.32 50.44Q163.12 50.44 163.79 50.17Q164.47 49.9 164.96 49.4Q165.46 48.9 165.73 48.23Q166.01 47.56 166.01 46.75Q166.01 45.94 165.73 45.27Q165.46 44.61 164.96 44.1Q164.47 43.6 163.79 43.33Q163.12 43.06 162.32 43.06Q161.53 43.06 160.86 43.33Q160.19 43.6 159.69 44.1Q159.19 44.61 158.91 45.27Q158.63 45.94 158.63 46.75Q158.63 47.55 158.91 48.22Q159.19 48.9 159.68 49.4Q160.17 49.9 160.85 50.17Q161.53 50.44 162.32 50.44ZM177.8 52.15Q176.57 52.15 175.45 51.8Q174.32 51.45 173.66 50.89L174.33 49.38Q174.97 49.87 175.9 50.2Q176.83 50.53 177.8 50.53Q178.63 50.53 179.14 50.35Q179.65 50.17 179.89 49.86Q180.13 49.56 180.13 49.17Q180.13 48.69 179.78 48.39Q179.44 48.1 178.89 47.93Q178.34 47.76 177.67 47.61Q177.01 47.46 176.34 47.25Q175.67 47.05 175.12 46.73Q174.58 46.41 174.23 45.87Q173.89 45.33 173.89 44.49Q173.89 43.63 174.34 42.92Q174.8 42.21 175.74 41.78Q176.68 41.35 178.11 41.35Q179.06 41.35 179.99 41.59Q180.92 41.83 181.61 42.28L181 43.8Q180.29 43.38 179.54 43.17Q178.79 42.97 178.1 42.97Q177.29 42.97 176.79 43.17Q176.29 43.36 176.05 43.68Q175.82 43.99 175.82 44.4Q175.82 44.88 176.16 45.17Q176.5 45.46 177.04 45.63Q177.59 45.79 178.27 45.95Q178.94 46.11 179.61 46.3Q180.27 46.5 180.82 46.81Q181.37 47.13 181.71 47.67Q182.05 48.21 182.05 49.03Q182.05 49.87 181.59 50.58Q181.13 51.3 180.19 51.72Q179.24 52.15 177.8 52.15Z"/></svg>`;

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
<body><div class="card">${LOGO}${inner}</div></body></html>`,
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
