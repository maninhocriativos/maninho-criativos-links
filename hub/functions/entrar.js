// Entrar no Hub com a sessão do CRM, sem digitar senha.
//
// 1. /entrar sorteia um estado, guarda num cookie e manda para o CRM.
// 2. O CRM confere a sessão dele (só administrador), grava o hash de um código de uso único e volta para cá.
// 3. /entrar?codigo= consome o código, confere o estado do cookie e abre a sessão. Vale 1 minuto e uma vez só.

import { rateLimit } from '../../functions/api/_utils.js';
import { hashDe, igualSeguro, valorAleatorio } from './api/_cripto.js';
import { abrirSessao, cookieCsrf, cookieDaSessao, empresasAutorizadas, lerCookie, registrar } from './api/_hub.js';

const CRM = 'https://crm.maninhocriativos.com.br/api/auth/hub';
const ESTADO = 'mh_entrada';

function ir(destino, cookies = []) {
  const resposta = new Response(null, { status: 302, headers: { Location: destino, 'Cache-Control': 'no-store' } });
  for (const cookie of cookies) resposta.headers.append('Set-Cookie', cookie);
  return resposta;
}
const cookieDoEstado = (valor, segundos) => `${ESTADO}=${valor}; Path=/entrar; HttpOnly; Secure; SameSite=Lax; Max-Age=${segundos}`;

export async function onRequestGet({ request, env }) {
  const falhou = motivo => ir(`/?entrada=${motivo}`, [cookieDoEstado('', 0)]);
  try {
    await rateLimit(env, request, 'hub-entrar', 30, 15 * 60);
    const busca = new URL(request.url).searchParams;
    if (busca.has('erro')) return falhou('crm');
    const codigo = busca.get('codigo');
    if (!codigo) {
      const estado = valorAleatorio(24);
      return ir(`${CRM}?estado=${encodeURIComponent(await hashDe(estado))}`, [cookieDoEstado(estado, 300)]);
    }

    const entrada = await env.DB.prepare(
      `DELETE FROM hub_entradas WHERE codigo_hash = ? RETURNING email, estado_hash, expira_em > datetime('now') AS vale`
    ).bind(await hashDe(codigo.slice(0, 200))).first();
    const estado = lerCookie(request, ESTADO);
    if (!entrada?.vale || !estado || !await igualSeguro(await hashDe(estado), entrada.estado_hash)) return falhou('codigo');

    const conta = await env.DB.prepare(
      `SELECT id, email, role FROM admin_users WHERE lower(email) = lower(?) AND status = 'active' AND email_verified_at IS NOT NULL`
    ).bind(entrada.email).first();
    if (!conta) return falhou('conta');

    const email = conta.email.toLowerCase();
    const papelPlataforma = conta.role === 'admin' ? 'plataforma' : 'operador';
    const empresas = await empresasAutorizadas(env, { email, papel_plataforma: papelPlataforma });
    const { token, csrf } = await abrirSessao(env, { userId: conta.id, email, papelPlataforma, empresaAtiva: empresas.length === 1 ? empresas[0].id : null });
    await registrar(env, { ator: email, acao: 'login', resultado: 'ok', detalhe: 'pelo CRM' });
    return ir('/', [cookieDoEstado('', 0), cookieDaSessao(token, request), cookieCsrf(csrf, request)]);
  } catch (erro) {
    console.error(JSON.stringify({ level: 'error', scope: 'hub:entrar', message: String(erro?.message || erro).slice(0, 200) }));
    return falhou('codigo');
  }
}
