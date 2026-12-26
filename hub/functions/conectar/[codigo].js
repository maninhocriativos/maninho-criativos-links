// Passo 2: o navegador do gestor chega aqui, vindo do CRM dele.
//
// Esta rota é pública de propósito — quem abre é o cliente, que não tem (nem
// precisa de) login no Hub. A segurança está no código: opaco, de uso único,
// válido por poucos minutos e consumido atomicamente aqui.
//
// Também é aqui que a conclusão fica presa a ESTE navegador: um valor aleatório
// vai num cookie e só o hash dele fica na transação. No callback os dois têm de
// bater, senão o retorno de um gestor não serve para outro.

import { hashDe, valorAleatorio } from '../api/_cripto.js';
import { configMeta, enderecos, origemConfiavel } from '../api/_hub.js';
import { urlDoDialogo } from '../api/_meta.js';
import { externoLiberado, registrarBloqueio } from '../api/_seguranca.js';

const MOTIVOS = {
  invalido: 'Este link de conexão não existe mais.',
  desligado: 'A conexão de novos perfis está desligada no momento. Fale com o suporte.',
  usado: 'Este link já foi usado. Peça um novo no seu CRM.',
  expirado: 'Este link expirou. Peça um novo no seu CRM — ele vale por poucos minutos.',
  configuracao: 'A integração ainda não está configurada no Maninho Hub. Fale com o suporte.',
};

function paginaDeErro(motivo, status = 400) {
  const texto = MOTIVOS[motivo] || MOTIVOS.invalido;
  const corpo = `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex, nofollow" />
<title>Conexão do Instagram — Maninho Hub</title>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet" />
<link rel="stylesheet" href="/publico.css?v=1" />
</head><body>
<header class="barra"><span class="marca">Maninho <span>Hub</span></span></header>
<section class="capa"><div class="capa-conteudo">
  <span class="etiqueta">Conexão do Instagram</span>
  <h1>Não deu para continuar</h1>
  <p class="chamada">${texto}</p>
</div></section>
<div class="folha" style="grid-template-columns:1fr">
  <main class="conteudo">
    <div class="nota"><p>Nada foi alterado na sua conta do Instagram. Volte ao seu CRM e clique em <strong>Conectar Instagram</strong> de novo para gerar um link novo.</p></div>
    <p class="ajuda">Se o erro se repetir, mande este horário para o suporte: ${new Date().toISOString()}.</p>
  </main>
</div>
</body></html>`;
  return new Response(corpo, {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

export async function onRequestGet({ request, env, params }) {
  const codigo = String(params.codigo || '');
  if (!codigo || codigo.length < 20) return paginaDeErro('invalido', 404);

  // Trava externa: barra ANTES de consumir o código. Assim um link legítimo
  // emitido antes da trava não é queimado à toa — ele continua válido para
  // quando a integração for liberada.
  const trava = await externoLiberado(env);
  if (!trava.liberado) {
    await registrarBloqueio(env, { origem: 'conectar', motivo: 'trava externa ativa' });
    return paginaDeErro('desligado', 403);
  }

  const inicioHash = await hashDe(codigo);

  // Uso único: quem chegar segundo não encontra mais nada para consumir.
  const consumo = await env.DB.prepare(
    `UPDATE hub_connect_transactions
        SET inicio_usado_em = datetime('now'), status = 'aberta'
      WHERE inicio_hash = ? AND status = 'iniciada' AND expira_em > datetime('now')`
  ).bind(inicioHash).run();

  if (!consumo?.meta?.changes) {
    const existente = await env.DB.prepare(
      `SELECT status, inicio_usado_em, expira_em FROM hub_connect_transactions WHERE inicio_hash = ?`
    ).bind(inicioHash).first();
    if (!existente) return paginaDeErro('invalido', 404);
    if (existente.inicio_usado_em) return paginaDeErro('usado', 409);
    return paginaDeErro('expirado', 410);
  }

  const transacao = await env.DB.prepare(
    `SELECT id, meta_app_id, config_id FROM hub_connect_transactions WHERE inicio_hash = ?`
  ).bind(inicioHash).first();

  const origem = origemConfiavel(env);
  const endereco = enderecos(env);
  const config = await configMeta(env);
  if (!origem || !endereco.definida || !config.app_id || !config.config_id) {
    await env.DB.prepare(`UPDATE hub_connect_transactions SET status = 'falhou', motivo = 'configuracao' WHERE id = ?`)
      .bind(transacao.id).run();
    return paginaDeErro('configuracao', 503);
  }

  // Prende a conclusão a este navegador.
  const marcaNavegador = valorAleatorio(24);
  const state = valorAleatorio(32);
  await env.DB.prepare(
    `UPDATE hub_connect_transactions SET navegador_hash = ?, state_hash = ? WHERE id = ?`
  ).bind(await hashDe(marcaNavegador), await hashDe(state), transacao.id).run();

  let destino;
  try {
    destino = urlDoDialogo({
      dialogoUrl: config.dialogo_url,
      appId: transacao.meta_app_id || config.app_id,
      configId: transacao.config_id || config.config_id,
      redirectUri: endereco.redirecionamento,
      state,
      graphVersion: config.graph_version,
    });
  } catch {
    await env.DB.prepare(`UPDATE hub_connect_transactions SET status = 'falhou', motivo = 'dialogo' WHERE id = ?`)
      .bind(transacao.id).run();
    return paginaDeErro('configuracao', 503);
  }

  const seguro = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return new Response(null, {
    status: 302,
    headers: {
      Location: destino,
      // Vale só o tempo do fluxo. Lax porque o retorno vem por navegação.
      'Set-Cookie': `mh_conexao=${encodeURIComponent(marcaNavegador)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=900${seguro}`,
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    },
  });
}
