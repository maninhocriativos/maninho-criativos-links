// Casca das rotas da API v1 (backend de CRM → Hub).
//
// Toda rota passa por aqui: autentica a credencial da instalação, aplica o
// limite daquela instalação, marca atividade e devolve erro no formato único
// { erro: { codigo, mensagem } }.
//
// A empresa SEMPRE sai da credencial. Nenhuma rota aceita um identificador de
// empresa vindo do cliente como autorização.

import { contextoDaInstalacao, respostaDeErro } from '../_instalacoes.js';
import { exigirRecurso } from '../_recursos.js';
import { exigirExternoLiberado, registrarBloqueio } from '../_seguranca.js';

export function rotaDaInstalacao(manipulador, opcoes = {}) {
  return async function (contexto) {
    try {
      // A credencial é conferida ANTES da trava: sem isso, uma chamada sem
      // credencial descobriria o estado da trava.
      const instalacao = await contextoDaInstalacao(contexto.request, contexto.env, opcoes);

      // Trava externa. Vale inclusive para credencial válida e sessão aberta
      // antes de a trava subir — é conferida a cada chamada, não no começo.
      //
      // `revogacao: true` passa de propósito: fechar a porta não pode prender
      // ninguém dentro. Desconectar um perfil e atender pedido de exclusão
      // continuam funcionando com a trava ativa.
      if (!opcoes.revogacao) {
        try {
          await exigirExternoLiberado(contexto.env, { acao: opcoes.escopo || 'externo' });
        } catch (erro) {
          await registrarBloqueio(contexto.env, {
            companyId: instalacao.company_id, instalacaoId: instalacao.id,
            origem: 'api_v1', motivo: 'trava externa ativa', correlacao: opcoes.escopo || '',
          });
          throw erro;
        }
      }

      // Interruptor desta empresa, também conferido a cada chamada.
      if (opcoes.recurso) await exigirRecurso(contexto.env, instalacao.company_id, opcoes.recurso);

      return await manipulador({ ...contexto, instalacao });
    } catch (erro) {
      return respostaDeErro(erro);
    }
  };
}

/** Empresa no formato que a instalação enxerga. */
export function empresaDaInstalacao(instalacao) {
  return {
    id: instalacao.company_id,
    nome: instalacao.empresa_nome,
    slug: instalacao.empresa_slug,
    papel: 'gestor',
  };
}

/** Paginação por cursor simples: ?depois_de=&limite= */
export function paginacao(url, { padrao = 50, maximo = 200 } = {}) {
  const depoisDe = Number(url.searchParams.get('depois_de') || 0);
  const limite = Number(url.searchParams.get('limite') || padrao);
  return {
    depoisDe: Number.isFinite(depoisDe) && depoisDe > 0 ? Math.floor(depoisDe) : 0,
    limite: Math.min(Math.max(Number.isFinite(limite) ? Math.floor(limite) : padrao, 1), maximo),
  };
}
