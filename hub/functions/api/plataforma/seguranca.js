// Central de Segurança: estado real da trava, pausas e limites.
//
// Só o proprietário, conferido no servidor. Nenhuma operação aqui aceita
// identificador de empresa ou perfil vindo do navegador como autorização: a
// sessão é que manda, e o alvo é conferido contra o banco.

import { HttpError, errorResponse, integer, json, readJson, text } from '../../../../functions/api/_utils.js';
import { ambienteAtual, exigirCsrf, exigirPlataforma } from '../_hub.js';
import { registrarAuditoria } from '../_instalacoes.js';
import { FLAG_EXTERNO, externoLiberado, liberarPausa, pausar } from '../_seguranca.js';

const ESCOPOS = ['geral', 'empresa', 'perfil'];

/** Estado para a tela. Só sinais observados — nada de nota de risco inventada. */
export async function onRequestGet({ request, env }) {
  try {
    const { sessao, negado } = await exigirPlataforma(request, env);
    if (negado) return negado;

    const trava = await externoLiberado(env);
    const flag = await env.DB.prepare('SELECT valor, motivo, alterado_por, alterado_em FROM hub_flags WHERE chave = ?')
      .bind(FLAG_EXTERNO).first().catch(() => null);

    const pausas = await env.DB.prepare(
      `SELECT escopo, referencia, motivo, criado_por, criado_em FROM hub_envio_pausas
        WHERE liberado_em IS NULL ORDER BY criado_em DESC LIMIT 50`
    ).all().catch(() => ({ results: [] }));

    const externas = await env.DB.prepare(
      `SELECT
         (SELECT COUNT(*) FROM hub_companies WHERE slug <> ?) AS empresas_externas,
         (SELECT COUNT(*) FROM hub_installations) AS instalacoes,
         (SELECT COUNT(*) FROM hub_installations WHERE status = 'ativa') AS instalacoes_ativas,
         (SELECT COUNT(*) FROM hub_connect_transactions WHERE status NOT IN ('confirmada','expirada')) AS conexoes_pendentes`
    ).bind(String(env.HUB_EMPRESA_INTERNA || 'maninho-criativos')).first().catch(() => null);

    const bloqueios = await env.DB.prepare(
      `SELECT motivo, COUNT(*) AS total, MAX(criado_em) AS ultimo
         FROM hub_envio_bloqueios WHERE criado_em > datetime('now', '-7 days')
        GROUP BY motivo ORDER BY total DESC LIMIT 20`
    ).all().catch(() => ({ results: [] }));

    const perfis = await env.DB.prepare(
      `SELECT ig.id, ig.username, ig.status, ig.ambiente, emp.nome AS empresa,
              CASE WHEN ig.assinado_em IS NULL OR ig.assinado_em = '' THEN 0 ELSE 1 END AS webhook,
              ig.ultima_atividade_em, ig.ultimo_erro,
              (SELECT COUNT(*) FROM hub_envio_recuo r WHERE r.ig_account_id = ig.id AND r.definitivo = 1) AS interrompido
         FROM hub_ig_accounts ig JOIN hub_companies emp ON emp.id = ig.company_id
        WHERE ig.status <> 'desconectado' ORDER BY ig.id`
    ).all().catch(() => ({ results: [] }));

    return json({
      ambiente: ambienteAtual(env),
      integracao_externa: {
        liberada: trava.liberado,
        motivo: trava.motivo,
        // As duas condições, separadas: a tela não pode confundir "não tem
        // cliente" com "a porta está trancada".
        variavel_ambiente: String(env.HUB_EXTERNO || '').trim().toLowerCase() === 'ligado',
        decisao_no_banco: String(flag?.valor || 'desligado'),
        alterado_por: flag?.alterado_por || '',
        alterado_em: flag?.alterado_em || '',
      },
      clientes_externos: externas || { empresas_externas: 0, instalacoes: 0, instalacoes_ativas: 0, conexoes_pendentes: 0 },
      pausas: pausas.results || [],
      bloqueios_7_dias: bloqueios.results || [],
      perfis: perfis.results || [],
      verificado_em: new Date().toISOString().replace('T', ' ').slice(0, 19),
    });
  } catch (erro) { return errorResponse(erro); }
}

/** Liga ou desliga uma pausa de envio. */
export async function onRequestPost({ request, env }) {
  try {
    const { sessao, negado } = await exigirPlataforma(request, env);
    if (negado) return negado;
    await exigirCsrf(request, sessao);

    const corpo = await readJson(request, 2_048);
    const escopo = String(corpo.escopo || '');
    if (!ESCOPOS.includes(escopo)) throw new HttpError(400, 'Escopo inválido.');
    const acao = corpo.acao === 'liberar' ? 'liberar' : 'pausar';
    const referencia = escopo === 'geral' ? 0 : integer(corpo.referencia, { min: 1, max: 1_000_000 });

    // O alvo existe mesmo? Um id solto do navegador não vira pausa.
    if (escopo === 'empresa') {
      const existe = await env.DB.prepare('SELECT id FROM hub_companies WHERE id = ?').bind(referencia).first();
      if (!existe) throw new HttpError(404, 'Empresa não encontrada.');
    }
    if (escopo === 'perfil') {
      const existe = await env.DB.prepare('SELECT id FROM hub_ig_accounts WHERE id = ?').bind(referencia).first();
      if (!existe) throw new HttpError(404, 'Perfil não encontrado.');
    }

    if (acao === 'pausar') {
      const motivo = text(corpo.motivo, { required: false, max: 200 }) || 'Pausa manual do proprietário.';
      await pausar(env, { escopo, referencia, motivo, por: sessao.email });
    } else {
      // Liberar NÃO dispara nada acumulado: quem voltar a enviar passa pela
      // validação inteira de novo, janela incluída.
      await liberarPausa(env, { escopo, referencia, por: sessao.email });
    }

    await registrarAuditoria(env, {
      ator: sessao.email, acao: `envio_${acao}`, companyId: escopo === 'empresa' ? referencia : null,
      resultado: 'ok', detalhe: `escopo=${escopo} referencia=${referencia}`,
    });
    return json({ ok: true, escopo, referencia, acao });
  } catch (erro) { return errorResponse(erro); }
}
