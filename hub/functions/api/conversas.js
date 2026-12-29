// Caixa de entrada da empresa ativa.
//
// A empresa vem da sessão; as conversas vêm das contas daquela empresa. Trocar
// de empresa muda a lista inteira — e a interface limpa o que estava em tela.

import { errorResponse, json } from '../../../functions/api/_utils.js';
import { ambienteAtual, configMeta, exigirCaixaInterna, exigirSessao } from './_hub.js';
import { ROTULOS } from './_instagram.js';
import { arrobaDeExibicao, atualizarPerfis, fotoDeExibicao, nomeDeExibicao } from './_perfis.js';
import { JANELA_PADRAO_HORAS, dentroDaJanela } from './_meta.js';

const ROTULO_MIDIA = { audio: 'Mensagem de voz', imagem: 'Foto', video: 'Vídeo', arquivo: 'Arquivo' };

/** O que aparece embaixo do nome na lista. */
function previaDe(linha) {
  if (linha.previa_midia) return ROTULO_MIDIA[linha.previa_midia] || 'Anexo';
  if (linha.previa_tipo === 'texto') return linha.previa || '';
  return linha.previa_aviso || 'Conteúdo não exibido aqui';
}

export async function onRequestGet(contexto) {
  const { request, env } = contexto;
  try {
    const { sessao, negado } = await exigirSessao(request, env);
    if (negado) return negado;
    // Caixa interna: só o proprietário, e só na empresa da Maninho.
    const empresa = await exigirCaixaInterna(env, sessao);
    const ambiente = ambienteAtual(env);

    // Filtro por perfil: muda o que aparece, NUNCA quem envia. O remetente
    // sai sempre da conversa, no servidor.
    const perfilFiltro = Number(new URL(request.url).searchParams.get('perfil_id') || 0) || 0;

    const linhas = await env.DB.prepare(
      `SELECT c.id, c.participante_id, c.participante_nome, c.participante_username,
              c.participante_foto, c.foto_chave, c.perfil_atualizado_em, c.ultima_mensagem_em, c.ultima_entrada_em,
              c.nao_lidas, (SELECT COALESCE(NULLIF(e.titulo, ''), 'sem título') FROM hub_ad_entradas e WHERE e.conversation_id = c.id ORDER BY e.id DESC LIMIT 1) AS anuncio, ig.id AS conta_id, ig.username, ig.ig_user_id, ig.status AS conta_status,
              (SELECT texto FROM hub_messages m WHERE m.conversation_id = c.id ORDER BY m.ocorrido_em DESC, m.id DESC LIMIT 1) AS previa,
              (SELECT tipo FROM hub_messages m WHERE m.conversation_id = c.id ORDER BY m.ocorrido_em DESC, m.id DESC LIMIT 1) AS previa_tipo,
              (SELECT aviso FROM hub_messages m WHERE m.conversation_id = c.id ORDER BY m.ocorrido_em DESC, m.id DESC LIMIT 1) AS previa_aviso,
              (SELECT midia_tipo FROM hub_messages m WHERE m.conversation_id = c.id ORDER BY m.ocorrido_em DESC, m.id DESC LIMIT 1) AS previa_midia,
              (SELECT direcao FROM hub_messages m WHERE m.conversation_id = c.id ORDER BY m.ocorrido_em DESC, m.id DESC LIMIT 1) AS previa_direcao
         FROM hub_conversations c
         JOIN hub_ig_accounts ig ON ig.id = c.ig_account_id
        WHERE c.company_id = ? AND ig.ambiente = ? AND ig.status <> 'desconectado'
          AND (? = 0 OR ig.id = ?)
        ORDER BY c.ultima_mensagem_em DESC NULLS LAST, c.id DESC
        LIMIT 100`
    ).bind(empresa.id, ambiente, perfilFiltro, perfilFiltro).all();

    // Todos os perfis ligados, mesmo os que ainda não receberam nada: são as abas da tela.
    const { results: perfis } = await env.DB.prepare(
      `SELECT ig.id, ig.username, ig.ig_user_id FROM hub_ig_accounts ig
        WHERE ig.company_id = ? AND ig.ambiente = ? AND ig.status <> 'desconectado' ORDER BY ig.id`
    ).bind(empresa.id, ambiente).all();

    const conversas = (linhas.results || []).map(linha => {
      const janela = dentroDaJanela(linha.ultima_entrada_em);
      return {
        id: linha.id,
        canal: 'instagram',
        conta: { id: linha.conta_id, username: linha.username, ig_user_id: linha.ig_user_id, status: linha.conta_status, status_rotulo: ROTULOS[linha.conta_status] },
        participante: nomeDeExibicao(linha),
        contato: {
          nome: nomeDeExibicao(linha),
          arroba: arrobaDeExibicao(linha),
          username: linha.participante_username || '',
          foto: fotoDeExibicao(linha),
          identificado: Boolean(linha.participante_nome || linha.participante_username),
        },
        ultima_mensagem_em: linha.ultima_mensagem_em,
        nao_lidas: linha.nao_lidas,
        anuncio: linha.anuncio || '',
        previa: previaDe(linha),
        previa_midia: linha.previa_midia || '',
        previa_sua: linha.previa_direcao === 'saida',
        pode_responder: janela.permitido,
        motivo_bloqueio: janela.permitido ? '' : janela.motivo,
      };
    });

    const resposta = json({
      empresa: { id: empresa.id, nome: empresa.nome, papel: empresa.papel },
      ambiente,
      janela_horas: JANELA_PADRAO_HORAS,
      perfis: perfis || [],
      conversas,
    });

    // Resolver o IGSID em nome, @ e foto é uma chamada por contato. Fica FORA
    // do caminho da resposta: a lista aparece agora e os perfis entram na
    // próxima atualização da tela.
    const config = await configMeta(env);
    const tarefa = atualizarPerfis(env, {
      companyId: empresa.id, ambiente, graphVersion: config.graph_version, limite: 8,
    });
    if (typeof contexto.waitUntil === 'function') contexto.waitUntil(tarefa);
    else await tarefa;

    return resposta;
  } catch (erro) { return errorResponse(erro); }
}
