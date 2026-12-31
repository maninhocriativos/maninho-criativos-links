// Caixa do Messenger, no mesmo formato da do Instagram, para a tela ser uma só. POST liga as Páginas.

import { errorResponse, json } from '../../../../functions/api/_utils.js';
import { ambienteAtual, exigirCaixaInterna, exigirCsrf, exigirSessao, registrar } from '../_hub.js';
import { conversasDoMessenger, ligarPaginas } from '../_facebook.js';
import { dentroDaJanela } from '../_meta.js';

const MIDIA = { audio: 'Mensagem de voz', imagem: 'Foto', video: 'Vídeo', arquivo: 'Arquivo' };
const paginasLigadas = async env => (await env.DB.prepare('SELECT id, perfil AS username, nome, recebendo, ultimo_erro AS erro FROM hub_fb_paginas WHERE ambiente = ? ORDER BY id').bind(ambienteAtual(env)).all()).results || [];

export async function onRequestGet({ request, env }) {
  try {
    const { sessao, negado } = await exigirSessao(request, env);
    if (negado) return negado;
    await exigirCaixaInterna(env, sessao);
    const [perfis, linhas] = await Promise.all([paginasLigadas(env), conversasDoMessenger(env)]);
    return json({
      perfis,
      conversas: linhas.map(c => {
        const u = JSON.parse(c.ultima || '{}'), janela = dentroDaJanela(c.ultima_entrada_em), nome = c.nome || 'Pessoa do Messenger';
        return {
          id: c.id, canal: 'facebook', conta: { id: c.pagina_ref, username: c.perfil, nome: c.pagina }, participante: nome, contato: { nome, username: '', foto: '' },
          ultima_mensagem_em: c.ultima_mensagem_em, nao_lidas: c.nao_lidas, previa: MIDIA[u.midia] || u.texto || u.aviso || '', previa_midia: u.midia || '', previa_sua: u.direcao === 'saida',
          pode_responder: janela.permitido, motivo_bloqueio: janela.motivo || '',
        };
      }),
    });
  } catch (erro) { return errorResponse(erro); }
}

export async function onRequestPost({ request, env }) {
  try {
    const { sessao, negado } = await exigirSessao(request, env);
    if (negado) return negado;
    await exigirCsrf(request, sessao);
    const empresa = await exigirCaixaInterna(env, sessao);
    const paginas = await ligarPaginas(env);
    await registrar(env, { ator: sessao.email, acao: 'ligar_facebook', companyId: empresa.id, resultado: paginas.every(p => p.recebendo) ? 'ok' : 'erro', detalhe: paginas.map(p => `${p.perfil}: ${p.erro || 'recebendo'}`).join(' | ').slice(0, 400) });
    return json({ paginas });
  } catch (erro) { return errorResponse(erro); }
}
