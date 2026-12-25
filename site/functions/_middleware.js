// O endereço principal é o www. Quem digita sem www é levado para ele,
// mantendo caminho e parâmetros (as campanhas usam utm_*).
export function onRequest({ request, next }) {
  const url = new URL(request.url);
  if (url.hostname === 'maninhocriativos.com.br') {
    url.hostname = 'www.maninhocriativos.com.br';
    url.protocol = 'https:';
    return Response.redirect(url.toString(), 301);
  }
  return next();
}
