// Instalações de CRM: criar, editar, emitir credencial, suspender e revogar.
//
// A credencial aparece UMA ÚNICA VEZ, na emissão. Depois disso só existe o
// verificador — nem esta tela consegue mostrá-la de novo. Revogar bloqueia as
// chamadas e os eventos daquela instalação, sem tocar nas outras empresas.

import { HttpError, errorResponse, integer, json, readJson, text } from '../../../../functions/api/_utils.js';
import { ambienteAtual, exigirCsrf, exigirPlataforma } from '../_hub.js';
import { emitirCredencial, registrarAuditoria } from '../_instalacoes.js';
import { exigirExternoLiberado } from '../_seguranca.js';

const STATUS = ['ativa', 'suspensa', 'revogada'];

function urlHttps(valor) {
  const texto = text(valor, { required: true, max: 1_024 });
  let url;
  try { url = new URL(texto); } catch { throw new HttpError(400, 'A URL de retorno precisa ser um endereço válido.'); }
  const ehLocal = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ehLocal)) {
    throw new HttpError(400, 'A URL de retorno precisa ser https.');
  }
  if (url.search || url.hash) throw new HttpError(400, 'A URL de retorno não pode ter parâmetros nem âncora.');
  return url.origin + url.pathname;
}

export async function onRequestPost({ request, env }) {
  try {
    const { sessao, negado } = await exigirPlataforma(request, env);
    if (negado) return negado;
    await exigirCsrf(request, sessao);
    // Com a trava externa ativa não se cria acesso novo para cliente algum,
    // nem pelo painel do proprietário. Suspender e revogar seguem liberados.
    await exigirExternoLiberado(env, { acao: 'criar instalação' });

    const corpo = await readJson(request, 4_096);
    const companyId = integer(corpo.company_id, { min: 1, max: 1_000_000 });
    const nome = text(corpo.nome, { required: true, min: 2, max: 120 });
    const ambiente = corpo.ambiente === 'producao' ? 'producao' : 'teste';
    const retorno = urlHttps(corpo.retorno_url);

    const empresa = await env.DB.prepare(`SELECT id, nome FROM hub_companies WHERE id = ?`).bind(companyId).first();
    if (!empresa) throw new HttpError(404, 'Empresa não encontrada.');

    const criada = await env.DB.prepare(
      `INSERT INTO hub_installations (company_id, nome, ambiente, retorno_url, criado_por)
       VALUES (?, ?, ?, ?, ?) RETURNING id`
    ).bind(companyId, nome, ambiente, retorno, sessao.email).first();

    await registrarAuditoria(env, {
      ator: sessao.email, acao: 'criar_instalacao', instalacao: criada.id,
      companyId, detalhe: `${nome} (${ambiente})`,
    });
    return json({
      ok: true,
      instalacao: { id: criada.id, company_id: companyId, nome, ambiente, retorno_url: retorno, status: 'ativa' },
      aviso: 'Instalação criada. Emita a credencial para o backend do CRM poder falar com o Hub.',
    });
  } catch (erro) { return errorResponse(erro); }
}

export async function onRequestPut({ request, env }) {
  try {
    const { sessao, negado } = await exigirPlataforma(request, env);
    if (negado) return negado;
    await exigirCsrf(request, sessao);
    // Com a trava externa ativa não se cria acesso novo para cliente algum,
    // nem pelo painel do proprietário. Suspender e revogar seguem liberados.
    await exigirExternoLiberado(env, { acao: 'emitir credencial' });

    const corpo = await readJson(request, 4_096);
    const id = integer(corpo.id, { min: 1, max: 1_000_000 });
    const instalacao = await env.DB.prepare(`SELECT id, company_id, status FROM hub_installations WHERE id = ?`).bind(id).first();
    if (!instalacao) throw new HttpError(404, 'Instalação não encontrada.');

    // Revogada é definitivo: não volta a ativa, emite-se outra.
    if (instalacao.status === 'revogada') throw new HttpError(409, 'Esta instalação foi revogada. Crie outra.');

    const nome = text(corpo.nome, { required: true, min: 2, max: 120 });
    const retorno = urlHttps(corpo.retorno_url);
    const status = STATUS.includes(corpo.status) ? corpo.status : instalacao.status;
    const retencao = integer(corpo.retencao_eventos_dias, { min: 1, max: 90, fallback: 7 });

    await env.DB.prepare(
      `UPDATE hub_installations
          SET nome = ?, retorno_url = ?, status = ?, retencao_eventos_dias = ?, atualizado_em = datetime('now')
        WHERE id = ?`
    ).bind(nome, retorno, status, retencao, id).run();

    // Revogar derruba também o que estava em andamento.
    if (status === 'revogada') {
      await env.DB.prepare(
        `UPDATE hub_connect_transactions SET status = 'cancelada', motivo = 'instalacao revogada'
          WHERE installation_id = ? AND status IN ('iniciada', 'aberta', 'autorizada', 'resgatada')`
      ).bind(id).run();
    }

    await registrarAuditoria(env, {
      ator: sessao.email, acao: 'editar_instalacao', instalacao: id,
      companyId: instalacao.company_id, detalhe: status,
    });
    return json({ ok: true, status });
  } catch (erro) { return errorResponse(erro); }
}

/** Emite ou rotaciona a credencial. O segredo volta UMA vez só. */
export async function onRequestPatch({ request, env }) {
  try {
    const { sessao, negado } = await exigirPlataforma(request, env);
    if (negado) return negado;
    await exigirCsrf(request, sessao);

    const corpo = await readJson(request, 1_024);
    const id = integer(corpo.id, { min: 1, max: 1_000_000 });
    const instalacao = await env.DB.prepare(
      `SELECT id, company_id, nome, ambiente, status, credencial_emitida_em FROM hub_installations WHERE id = ?`
    ).bind(id).first();
    if (!instalacao) throw new HttpError(404, 'Instalação não encontrada.');
    if (instalacao.status === 'revogada') throw new HttpError(409, 'Esta instalação foi revogada.');
    if (instalacao.ambiente !== ambienteAtual(env)) {
      throw new HttpError(409, 'Esta instalação é de outro ambiente. Troque o ambiente do Hub para emitir a credencial dela.');
    }

    const credencial = await emitirCredencial();
    await env.DB.prepare(
      `UPDATE hub_installations
          SET credencial_hash = ?, credencial_prefixo = ?, credencial_emitida_em = datetime('now'),
              credencial_emitida_por = ?, atualizado_em = datetime('now')
        WHERE id = ?`
    ).bind(credencial.hash, credencial.prefixo, sessao.email, id).run();

    await registrarAuditoria(env, {
      ator: sessao.email,
      acao: instalacao.credencial_emitida_em ? 'rotacionar_credencial' : 'emitir_credencial',
      instalacao: id, companyId: instalacao.company_id,
    });

    return json({
      ok: true,
      // Única vez que este valor existe fora do cofre do CRM.
      credencial: credencial.segredo,
      prefixo: credencial.prefixo,
      substituiu: Boolean(instalacao.credencial_emitida_em),
      aviso: instalacao.credencial_emitida_em
        ? 'Credencial rotacionada. A anterior parou de funcionar agora — atualize o cofre do CRM antes de fechar esta tela.'
        : 'Copie agora: esta credencial não será mostrada de novo. Guarde no cofre do backend do CRM, nunca no navegador.',
    });
  } catch (erro) { return errorResponse(erro); }
}
