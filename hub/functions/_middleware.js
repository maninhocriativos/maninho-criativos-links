// Cabeçalhos de segurança do Maninho Hub.
//
// A rota pública do webhook fica de fora da CSP de página: ela devolve texto
// puro para a Meta, não HTML para um navegador.

export async function onRequest(context) {
  const resposta = await context.next();
  const headers = new Headers(resposta.headers);
  const caminho = new URL(context.request.url).pathname;

  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
  headers.set('X-Frame-Options', 'DENY');

  if (!caminho.startsWith('/api/')) {
    headers.set('Content-Security-Policy', [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "font-src 'self'",
      // A foto de perfil do contato vem da CDN da Meta. A URL expira, por isso
      // é renovada em cache; aqui só liberamos a origem para a imagem carregar.
      "img-src 'self' data: https://*.cdninstagram.com https://*.fbcdn.net",
      "connect-src 'self'",
      // Publicação compartilhada abre dentro da conversa, pelo quadro oficial do Instagram.
      "frame-src https://www.instagram.com",
      // A tela oficial da Meta abre por navegação, não por frame.
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join('; '));
  }

  // Nada do painel pode ficar em cache: tem dado de conversa na tela.
  if (!/\.(?:css|js|woff2?|png|svg|webp|ico)$/.test(caminho)) {
    headers.set('Cache-Control', 'no-store, max-age=0');
  }

  if (new URL(context.request.url).protocol === 'https:') {
    headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  return new Response(resposta.body, { status: resposta.status, statusText: resposta.statusText, headers });
}
