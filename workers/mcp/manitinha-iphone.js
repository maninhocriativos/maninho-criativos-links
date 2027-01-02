// O que o Thiago disse em voz alta ao iPhone ("E ai, Manitinha"). O CRM abre o pedido (functions/api/_lib/falaDoIphone.ts) e ela
// responde no WhatsApp dele. Nao ha como saber quem falou: por isso nada vale na hora, e o "sim" so conta na conversa.

const json = v => { try { return typeof v === 'string' ? JSON.parse(v) : v || null; } catch { return null; } };
export const VOZ_IPHONE = 'voz_iphone';
/** A frase, ou vazio quando o pedido nao veio do iPhone. */
export const falaDoIphone = pedido => { const i = pedido?.do_dono ? json(pedido.iniciativa) : null; return i?.tipo === VOZ_IPHONE ? String(i.fala || '').slice(0, 300) : ''; };

export const NO_IPHONE = {
  conversa: 'com o Thiago, seu dono', quem_fala_agora: 'Thiago, em voz alta, pelo iPhone',
  orientacao: 'Ele acabou de falar com você pelo iPhone, e o que disse está em falou_no_iphone. Você já disse em voz alta "deixa comigo, já te respondo no WhatsApp": agora responda a isso aqui, com o mesmo carinho de sempre, sem repetir essa frase. É fala transcrita: pode vir com palavra trocada, então entenda pelo sentido. Pediu uma ação (post, recado, cobrança, lembrete): prepare normalmente, e ele confirma aqui na conversa. Faltou arquivo, legenda ou horário: pergunte tudo de uma vez. Foi conversa: se couber, responda com fala. As mensagens da conversa são o contexto de antes.',
};
