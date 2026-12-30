// Story, reel ou publicação de uma mensagem, mostrado ao vivo. Sem parâmetro diz o que é; com `ver`, entrega a imagem ou o vídeo.

import { errorResponse, integer, json } from '../../../../../functions/api/_utils.js';
import { ambienteAtual, configMeta, ehProprietario, empresaInterna, exigirSessao } from '../../_hub.js';
import { contaAutorizada, tokenDaConta } from '../../_instagram.js';
import { acharReel } from '../../_meta.js';
import { PREFIXO } from '../../_midia.js';
import { publicacaoDe, reconhecer, transmitir } from '../../_previa.js';

/** Reel sem o arquivo na página: tenta o caminho oficial, com o perfil que recebeu a mensagem. Não conseguir não estraga o cartão. */
async function comVideo(env, previa, linha) {
  if (!previa.reel || previa.video || !previa.autor) return previa;
  try {
    const conta = await contaAutorizada(env, { companyId: linha.empresa, contaId: linha.conta, ambiente: ambienteAtual(env) });
    const { graph_version: graphVersion } = await configMeta(env);
    const achado = await acharReel(env, { igUserId: conta.ig_user_id, token: await tokenDaConta(env, conta), graphVersion, autor: previa.autor, codigo: previa.abrir.split('/')[4] });
    return { ...previa, video: achado?.video || '', imagem: previa.imagem || achado?.imagem || '' };
  } catch { return previa; }
}

export async function onRequestGet({ request, env, params }) {
  try {
    const { sessao, negado } = await exigirSessao(request, env);
    if (negado) return negado;
    const linha = await env.DB.prepare(
      `SELECT m.midia_link AS link, m.midia_mime AS mime, m.midia_chave AS chave, e.slug, c.company_id AS empresa, c.ig_account_id AS conta
         FROM hub_messages m
         JOIN hub_conversations c ON c.id = m.conversation_id
         JOIN hub_ig_accounts ig ON ig.id = c.ig_account_id
         JOIN hub_companies e ON e.id = c.company_id
        WHERE m.id = ? AND ig.ambiente = ?`
    ).bind(integer(params.id, { min: 1, max: 1_000_000_000 }), ambienteAtual(env)).first();
    // Mesma trava do arquivo guardado: só o proprietário, só a empresa da Maninho.
    if (!linha || !ehProprietario(env, sessao) || String(linha.slug).toLowerCase() !== empresaInterna(env)) return json({ error: 'Arquivo não encontrado' }, 404);

    const busca = new URL(request.url).searchParams, faixa = request.headers.get('Range') || '';
    // Capa e vídeo de uma publicação: o Instagram costuma proibir outro site de carregar direto. Só passa imagem ou vídeo da própria Meta.
    const arquivo = busca.get('arquivo');
    if (arquivo) return transmitir(arquivo, { faixa, busca: env.FETCH });
    const ver = busca.get('ver');
    if (ver) return linha.link ? transmitir(linha.link, { faixa, como: ver, busca: env.FETCH }) : json({ error: 'Arquivo não encontrado' }, 404);
    if (linha.link) return json(await comVideo(env, await reconhecer(linha.link, { busca: env.FETCH }), linha));
    // Antes de 2026-12-29 o Hub guardou a página da publicação no lugar do arquivo: o endereço ainda está lá dentro.
    const pagina = linha.mime === 'text/html' && linha.chave.startsWith(`${PREFIXO}/`) ? await env.MIDIA?.get(linha.chave) : null;
    return json((pagina && await publicacaoDe(await new Response(pagina.body).text(), { busca: env.FETCH })) || { tipo: 'fora_do_ar' });
  } catch (erro) { return errorResponse(erro); }
}
