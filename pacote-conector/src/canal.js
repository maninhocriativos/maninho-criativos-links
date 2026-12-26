// Canais do chat e as regras que impedem uma mensagem de sair pelo caminho
// errado.
//
// A regra central: a conversa é identificada por empresa + canal + conta que
// RECEBEU + identificador externo do interlocutor. Nunca por nome, foto, @ ou
// telefone parecido — unir histórico por semelhança mistura clientes.

export const CANAIS = Object.freeze({
  WHATSAPP: 'whatsapp',
  INSTAGRAM: 'instagram',
});

export const CANAIS_VALIDOS = Object.freeze(Object.values(CANAIS));

export class ErroDeEnvio extends Error {
  constructor(mensagem, codigo = 'envio_bloqueado') {
    super(mensagem);
    this.name = 'ErroDeEnvio';
    this.codigo = codigo;
  }
}

/**
 * Chave estável de uma conversa. É isto, e só isto, que liga uma mensagem
 * nova a uma conversa que já existe.
 */
export function chaveDaConversa({ empresa, canal, contaReceptora, externoId }) {
  const partes = [empresa, canal, contaReceptora, externoId].map(parte => String(parte || '').trim());
  if (partes.some(parte => parte === '')) {
    throw new ErroDeEnvio('Conversa sem empresa, canal, conta receptora ou identificador externo.', 'conversa_incompleta');
  }
  if (!CANAIS_VALIDOS.includes(partes[1])) {
    throw new ErroDeEnvio(`Canal desconhecido: ${partes[1]}`, 'canal_desconhecido');
  }
  return partes.join('|');
}

/**
 * Decide por onde uma resposta sai. Nunca escolhe o outro canal como
 * alternativa: origem ambígua ou incompatível é bloqueio, não tentativa.
 *
 * @param {object} conversa conversa carregada do banco do CRM
 * @param {{canaisHabilitados?: string[], agora?: Date}} contexto
 */
export function resolverEnvio(conversa, { canaisHabilitados = CANAIS_VALIDOS, agora = new Date() } = {}) {
  if (!conversa) throw new ErroDeEnvio('Conversa não encontrada.', 'conversa_ausente');
  const canal = String(conversa.canal || '').trim();
  if (!CANAIS_VALIDOS.includes(canal)) {
    throw new ErroDeEnvio('Conversa sem canal reconhecido.', 'canal_desconhecido');
  }
  if (!canaisHabilitados.includes(canal)) {
    throw new ErroDeEnvio(`O canal ${canal} não está habilitado para esta empresa.`, 'canal_desabilitado');
  }
  if (!String(conversa.conta_receptora || '').trim()) {
    throw new ErroDeEnvio('Conversa sem conta de origem definida: envio bloqueado.', 'origem_ambigua');
  }

  if (canal === CANAIS.INSTAGRAM) {
    const janela = janelaDeResposta(conversa.ultima_entrada_em, agora);
    if (!janela.permitido) throw new ErroDeEnvio(janela.motivo, 'janela_fechada');
    return { canal, via: 'hub', contaReceptora: conversa.conta_receptora, janela };
  }
  return { canal, via: 'zapi', instancia: conversa.conta_receptora, janela: { permitido: true, motivo: '' } };
}

const VINTE_E_QUATRO_HORAS = 24 * 60 * 60 * 1000;

/**
 * Janela de resposta da Meta, conferida no servidor. A interface também
 * mostra, mas quem decide é aqui — inclusive para envio que saiu de uma fila.
 */
export function janelaDeResposta(ultimaEntradaEm, agora = new Date()) {
  if (!ultimaEntradaEm) {
    return { permitido: false, motivo: 'Só é possível responder depois que o cliente escrever.', restanteMs: 0 };
  }
  const marca = new Date(String(ultimaEntradaEm).replace(' ', 'T') + (String(ultimaEntradaEm).endsWith('Z') ? '' : 'Z'));
  const restante = VINTE_E_QUATRO_HORAS - (agora.getTime() - marca.getTime());
  if (!Number.isFinite(restante) || restante <= 0) {
    return { permitido: false, motivo: 'A janela de 24 horas da Meta fechou para esta conversa.', restanteMs: 0 };
  }
  return { permitido: true, motivo: '', restanteMs: restante };
}

/** Rótulo curto do canal, para lista e cabeçalho. */
export function rotuloDoCanal(canal) {
  if (canal === CANAIS.INSTAGRAM) return 'Instagram';
  if (canal === CANAIS.WHATSAPP) return 'WhatsApp';
  return 'Canal desconhecido';
}
