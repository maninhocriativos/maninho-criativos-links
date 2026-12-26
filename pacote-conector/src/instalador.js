// Instalador: uma base compartilhada, habilitada por empresa.
//
// Roda na subida do CRM e em toda atualização. É reproduzível: aplicar duas
// vezes não muda nada (as migrações são idempotentes e ficam registradas).

import { MIGRACOES, SCHEMA_ALVO } from './migracoes.js';
import { validarAdaptador } from './adaptador.js';
import { verificarCompatibilidade, VERSAO } from './versao.js';
import { CANAIS_VALIDOS } from './canal.js';

/**
 * @param {{adaptador: object, executarSql: Function, schemaAtual?: Function, registrarSchema?: Function, info?: object, registrar?: Function}} opcoes
 */
export async function instalar({ adaptador, executarSql, schemaAtual, registrarSchema, info = {}, registrar = () => {} }) {
  const identidade = validarAdaptador(adaptador);
  if (typeof executarSql !== 'function') throw new Error('O instalador exige executarSql.');

  const atual = typeof schemaAtual === 'function' ? Number(await schemaAtual()) || 0 : 0;
  const aplicadas = [];
  for (const migracao of MIGRACOES) {
    if (migracao.numero <= atual) continue;
    await executarSql(migracao.sql);
    if (typeof registrarSchema === 'function') await registrarSchema(migracao);
    aplicadas.push(migracao.nome);
    registrar({ nivel: 'info', escopo: 'conector:instalador', mensagem: `migração ${migracao.numero} (${migracao.nome}) aplicada` });
  }

  const compat = verificarCompatibilidade({ ...info, schema: SCHEMA_ALVO });
  return {
    versao: VERSAO, adaptador: identidade.nome, opcionais: identidade.opcionais,
    schema: SCHEMA_ALVO, migracoes_aplicadas: aplicadas, api: compat.api,
  };
}

/**
 * Habilita canais para uma empresa. É isto que torna "ativar mais um cliente"
 * configuração, e não desenvolvimento.
 *
 * Suspender o Instagram NÃO toca no WhatsApp nem no histórico local: só tira
 * o canal da lista de habilitados.
 */
export function plano({ canais = ['whatsapp'] } = {}) {
  const habilitados = canais.filter(canal => CANAIS_VALIDOS.includes(canal));
  return {
    canais: habilitados,
    habilitado(canal) { return habilitados.includes(canal); },
    comInstagram() { return plano({ canais: [...new Set([...habilitados, 'instagram'])] }); },
    semInstagram() { return plano({ canais: habilitados.filter(canal => canal !== 'instagram') }); },
  };
}
