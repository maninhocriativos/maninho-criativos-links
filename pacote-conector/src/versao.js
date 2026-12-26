// Versão do pacote e faixa da API do Hub que ele entende.
//
// Toda instalação verifica isto na subida. É o que permite entregar o MESMO
// pacote para vários CRMs e atualizar sem adivinhação: se o Hub subir para uma
// API que este pacote não conhece, a instalação recusa em vez de falhar no meio
// de um atendimento.

export const VERSAO = '1.0.0';

/** Versões da API do Hub que este pacote sabe conversar. */
export const API_SUPORTADA = ['v1'];

/** Migrações que precisam estar aplicadas no banco do CRM. */
export const SCHEMA_MINIMO = 3;

export class ErroDeCompatibilidade extends Error {
  constructor(mensagem, detalhe = {}) {
    super(mensagem);
    this.name = 'ErroDeCompatibilidade';
    this.detalhe = detalhe;
  }
}

/**
 * Confere se este pacote pode operar contra o Hub informado.
 * @param {{api?: string, ambiente?: string, schema?: number}} info
 */
export function verificarCompatibilidade(info = {}) {
  const api = String(info.api || 'v1');
  if (!API_SUPORTADA.includes(api)) {
    throw new ErroDeCompatibilidade(
      `Este conector (${VERSAO}) fala ${API_SUPORTADA.join(', ')}; o Hub respondeu ${api}.`,
      { api, suportadas: API_SUPORTADA },
    );
  }
  const schema = Number(info.schema || 0);
  if (schema && schema < SCHEMA_MINIMO) {
    throw new ErroDeCompatibilidade(
      `O banco do CRM está no schema ${schema}; este conector exige ${SCHEMA_MINIMO}. Rode o instalador.`,
      { schema, minimo: SCHEMA_MINIMO },
    );
  }
  return { versao: VERSAO, api, schema: schema || SCHEMA_MINIMO };
}
