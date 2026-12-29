// Empresas e integrações — área do administrador da plataforma.
//
// É aqui que uma empresa cliente passa a existir no Hub e que o CRM dela ganha
// uma instalação. Só o administrador da plataforma entra: um gestor de empresa
// administra os perfis dela, nunca as credenciais.

import { HttpError, errorResponse, integer, json, readJson, text } from '../../../../functions/api/_utils.js';
import { ambienteAtual, empresaInterna, exigirCsrf, exigirPlataforma } from '../_hub.js';
import { ROTULOS } from '../_instagram.js';
import { registrarAuditoria } from '../_instalacoes.js';
import { RECURSOS, mudarRecurso, recursosDaEmpresa } from '../_recursos.js';
import { exigirExternoLiberado } from '../_seguranca.js';

function slugDe(nome) {
  return String(nome || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

export async function onRequestGet({ request, env }) {
  try {
    const { negado } = await exigirPlataforma(request, env);
    if (negado) return negado;
    const ambiente = ambienteAtual(env);

    const empresas = await env.DB.prepare(
      `SELECT id, nome, slug, status, retencao_mensagens, criado_em FROM hub_companies ORDER BY nome`
    ).all();

    const saida = [];
    for (const empresa of empresas.results || []) {
      const instalacoes = await env.DB.prepare(
        `SELECT id, nome, ambiente, retorno_url, status, credencial_prefixo, credencial_emitida_em,
                credencial_emitida_por, ultima_chamada_em, retencao_eventos_dias
           FROM hub_installations WHERE company_id = ? ORDER BY id`
      ).bind(empresa.id).all();

      const perfis = await env.DB.prepare(
        `SELECT c.id, c.ig_user_id, c.username, c.status, c.assinado_em, c.ultima_atividade_em, c.ultimo_erro,
                a.origem_fluxo, a.client_business_id
           FROM hub_ig_accounts c
           JOIN hub_authorizations a ON a.id = c.authorization_id
          WHERE c.company_id = ? AND c.ambiente = ? AND c.status <> 'desconectado'
          ORDER BY c.username`
      ).bind(empresa.id, ambiente).all();

      const numeros = await env.DB.prepare(
        `SELECT COUNT(*) AS conversas, COALESCE(MAX(ultima_mensagem_em), '') AS ultima
           FROM hub_conversations WHERE company_id = ?`
      ).bind(empresa.id).first();

      saida.push({
        ...empresa,
        interna: String(empresa.slug).toLowerCase() === empresaInterna(env),
        recursos: await recursosDaEmpresa(env, empresa.id),
        instalacoes: (instalacoes.results || []).map(linha => ({
          ...linha,
          credencial_emitida: Boolean(linha.credencial_emitida_em),
        })),
        perfis: (perfis.results || []).map(perfil => ({
          ...perfil,
          status_rotulo: ROTULOS[perfil.status] || perfil.status,
          webhook: perfil.assinado_em ? 'assinado' : 'pendente',
        })),
        conversas: numeros?.conversas || 0,
        ultima_atividade_em: numeros?.ultima || null,
      });
    }

    return json({ ambiente, empresas: saida, recursos: Object.entries(RECURSOS).map(([chave, r]) => ({ chave, nome: r.nome, grupo: r.grupo, precisa: r.precisa || '' })) });
  } catch (erro) { return errorResponse(erro); }
}

export async function onRequestPost({ request, env }) {
  try {
    const { sessao, negado } = await exigirPlataforma(request, env);
    if (negado) return negado;
    await exigirCsrf(request, sessao);
    // Empresa nova é ativação de cliente: barrada com a trava externa. A
    // empresa interna da Maninho já existe e não depende disto.
    await exigirExternoLiberado(env, { acao: 'criar empresa' });

    const corpo = await readJson(request, 2_048);
    const nome = text(corpo.nome, { required: true, min: 2, max: 120 });
    const slug = slugDe(corpo.slug || nome);
    if (!slug) throw new HttpError(400, 'Informe um nome válido para a empresa.');
    // Empresa com CRM próprio não guarda histórico aqui: o padrão da tela é
    // encaminhar, porque é esse o caso de um cliente novo.
    const retencao = corpo.retencao_mensagens === 'historico' ? 'historico' : 'encaminhar';

    const existente = await env.DB.prepare(`SELECT id FROM hub_companies WHERE slug = ?`).bind(slug).first();
    if (existente) throw new HttpError(409, 'Já existe uma empresa com esse identificador.');

    const criada = await env.DB.prepare(
      `INSERT INTO hub_companies (nome, slug, retencao_mensagens) VALUES (?, ?, ?) RETURNING id`
    ).bind(nome, slug, retencao).first();

    await registrarAuditoria(env, { ator: sessao.email, acao: 'criar_empresa', companyId: criada.id, detalhe: slug });
    return json({ ok: true, empresa: { id: criada.id, nome, slug, retencao_mensagens: retencao } });
  } catch (erro) { return errorResponse(erro); }
}

/** Um interruptor de uma empresa cliente. Vale na próxima chamada dela. */
export async function onRequestPatch({ request, env }) {
  try {
    const { sessao, negado } = await exigirPlataforma(request, env);
    if (negado) return negado;
    await exigirCsrf(request, sessao);
    const corpo = await readJson(request, 1_024);
    const id = integer(corpo.id, { min: 1, max: 1_000_000 });
    if (typeof corpo.ligado !== 'boolean') throw new HttpError(400, 'Diga se é para ligar ou desligar.');
    const empresa = await env.DB.prepare('SELECT slug FROM hub_companies WHERE id = ?').bind(id).first();
    if (!empresa) throw new HttpError(404, 'Empresa não encontrada.');
    if (String(empresa.slug).toLowerCase() === empresaInterna(env)) throw new HttpError(400, 'A empresa interna tem tudo liberado.');
    const recurso = String(corpo.recurso || '');
    const recursos = await mudarRecurso(env, { companyId: id, recurso, ligado: corpo.ligado, por: sessao.email });
    await registrarAuditoria(env, { ator: sessao.email, acao: 'mudar_recurso', companyId: id, detalhe: `${recurso}: ${corpo.ligado ? 'ligado' : 'desligado'}` });
    return json({ ok: true, recursos });
  } catch (erro) { return errorResponse(erro); }
}

export async function onRequestPut({ request, env }) {
  try {
    const { sessao, negado } = await exigirPlataforma(request, env);
    if (negado) return negado;
    await exigirCsrf(request, sessao);

    const corpo = await readJson(request, 2_048);
    const id = integer(corpo.id, { min: 1, max: 1_000_000 });
    const nome = text(corpo.nome, { required: true, min: 2, max: 120 });
    const status = corpo.status === 'inativa' ? 'inativa' : 'ativa';
    const retencao = corpo.retencao_mensagens === 'historico' ? 'historico' : 'encaminhar';

    const alterado = await env.DB.prepare(
      `UPDATE hub_companies SET nome = ?, status = ?, retencao_mensagens = ? WHERE id = ?`
    ).bind(nome, status, retencao, id).run();
    if (!alterado?.meta?.changes) throw new HttpError(404, 'Empresa não encontrada.');

    await registrarAuditoria(env, { ator: sessao.email, acao: 'editar_empresa', companyId: id, detalhe: `${status}/${retencao}` });
    return json({ ok: true });
  } catch (erro) { return errorResponse(erro); }
}
