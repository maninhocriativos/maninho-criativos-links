// WhatsApp pela Z-API — SIMULADO.
//
// Leia isto antes de comparar resultados: este arquivo NÃO fala com a Z-API.
// Ele existe porque o CRM real já tem um chat de WhatsApp funcionando, e o
// ponto do exemplo é mostrar que o Instagram entra AO LADO dele, sem tocar em
// endpoint, credencial, instância, payload, fila, envio, recebimento, anexo
// ou automação que já existam.
//
// O que é real neste repositório: o envio de cobrança por Z-API em
// `workers/billing-reminders.js`, que não foi alterado. Um chat de WhatsApp
// com recebimento, conversas e histórico NÃO existe aqui — por isso é
// simulado, e os resultados dele são simulados.
//
// O ponto de integração que só pode ser validado no primeiro CRM real está
// marcado abaixo com "PONTO A VALIDAR".

import { CANAIS, chaveDaConversa } from '../pacote-conector/src/index.js';

/** Conversas de WhatsApp que o CRM "já tinha" antes do Instagram. */
const HISTORICO_SIMULADO = [
  [
    {
      instancia: 'zapi-instancia-1', telefone: '559299990001', nome: 'Joana Ribeiro',
      mensagens: [
        { direcao: 'entrada', texto: 'Oi! Vocês entregam no mesmo dia?', minutosAtras: 180 },
        { direcao: 'saida', texto: 'Oi Joana! Entregamos sim, até as 18h.', minutosAtras: 176 },
        { direcao: 'entrada', texto: 'Perfeito, vou fechar o pedido então.', minutosAtras: 170 },
      ],
    },
    {
      instancia: 'zapi-instancia-1', telefone: '559299990002', nome: 'Marcos Lima',
      mensagens: [
        { direcao: 'entrada', texto: 'Bom dia, queria o orçamento das camisas.', minutosAtras: 90 },
      ],
    },
  ],
  [
    {
      instancia: 'zapi-instancia-2', telefone: '559288880001', nome: 'Clara Nunes',
      mensagens: [
        { direcao: 'entrada', texto: 'Preciso remarcar a visita técnica.', minutosAtras: 45 },
        { direcao: 'saida', texto: 'Claro, qual dia fica melhor?', minutosAtras: 40 },
      ],
    },
  ],
];

function marcaDe(minutosAtras) {
  return new Date(Date.now() - minutosAtras * 60000).toISOString().slice(0, 19).replace('T', ' ');
}

/**
 * Interpretação específica do provedor. Num CRM real este é o código que já
 * existe: ele traduz o payload da Z-API para o formato interno do chat. O
 * conector entra DEPOIS disso, no mesmo serviço interno que grava e apresenta.
 */
export function interpretarPayloadZapi(payload) {
  return {
    canal: CANAIS.WHATSAPP,
    contaReceptora: payload.instanceId || payload.instancia,
    externoId: String(payload.phone || payload.telefone || '').replace(/\D/g, ''),
    nome: payload.senderName || payload.nome || '',
    direcao: payload.fromMe ? 'saida' : 'entrada',
    texto: payload.text?.message || payload.texto || '',
    mid: payload.messageId || payload.mid,
    ocorridoEm: payload.ocorridoEm || marcaDe(0),
  };
}

/**
 * Semeia o chat "que já existia". Idempotente: rodar de novo não duplica,
 * porque a chave da conversa e o identificador externo da mensagem mandam.
 */
export function semearWhatsapp(adaptador, empresa, indice = 0) {
  // Cada empresa recebe um conjunto próprio: nada de histórico compartilhado.
  const conversas = HISTORICO_SIMULADO[indice % HISTORICO_SIMULADO.length] || [];
  let gravadas = 0;
  for (const fio of conversas) {
    const chave = chaveDaConversa({
      empresa, canal: CANAIS.WHATSAPP,
      contaReceptora: fio.instancia, externoId: fio.telefone,
    });
    const conversa = adaptador.registrarConversa(empresa, {
      chave, canal: CANAIS.WHATSAPP, contaReceptora: fio.instancia,
      contaArroba: fio.instancia, externoId: fio.telefone, hubConversaId: 0,
    });
    adaptador.atualizarContato(empresa, { conversaLocalId: conversa.id, nome: fio.nome, arroba: fio.telefone, foto: '' });
    for (const [indice, mensagem] of fio.mensagens.entries()) {
      const resultado = adaptador.registrarMensagem(empresa, {
        conversaLocalId: conversa.id, canal: CANAIS.WHATSAPP,
        direcao: mensagem.direcao,
        externoId: `zapi-sim-${fio.telefone}-${indice}`,
        texto: mensagem.texto, ocorridoEm: marcaDe(mensagem.minutosAtras),
      });
      if (resultado.novo) gravadas += 1;
    }
  }
  return gravadas;
}

/**
 * Envio pelo WhatsApp. PONTO A VALIDAR NO PRIMEIRO CRM REAL: aqui entra a
 * chamada que o CRM já faz à Z-API (endpoint, instância e token dele). Não
 * troque esse caminho e não mande Instagram por aqui — o `resolverEnvio` do
 * pacote já bloqueia isso antes de chegar neste ponto.
 */
export async function enviarPorZapi({ instancia, telefone, texto }) {
  if (!instancia || !telefone) throw new Error('Envio de WhatsApp sem instância ou telefone.');
  return {
    simulado: true,
    mid: `zapi-sim-saida-${Date.now()}`,
    ocorridoEm: marcaDe(0),
    detalhe: `SIMULADO: o CRM real chamaria a Z-API da instância ${instancia} para ${texto.length} caractere(s).`,
  };
}
