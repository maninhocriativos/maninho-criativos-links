// Serve o documento do painel nas rotas internas (/instagram, /anuncios,
// /configuracoes).
//
// Não dá para fazer isso por _redirects: a regra "/instagram /index.html 200"
// cai na normalização do próprio Pages, que transforma /index.html num 308 para
// "/" e derruba a rota. Servir o asset aqui é determinístico.
export function servirPainel({ request, env }) {
  const url = new URL(request.url);
  url.pathname = '/index.html';
  url.search = '';
  return env.ASSETS.fetch(new Request(url.toString(), { headers: request.headers }));
}
