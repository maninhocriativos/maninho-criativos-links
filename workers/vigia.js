/**
 * Acorda o servidor de WhatsApp.
 *
 * O gateway (`maninhos-whatsapp-gateway`) roda no plano gratuito do Render, que
 * DESLIGA o serviço depois de uns 15 minutos sem requisição. Com ele desligado
 * o WhatsApp cai e as mensagens agendadas não saem.
 *
 * O gateway já chama a si mesmo a cada 10 minutos — mas isso só funciona
 * enquanto ele está acordado. Dormindo, não há quem rode o relógio dele. É para
 * esse caso que este vigia existe: ele vem de fora.
 *
 * Três tentativas porque a primeira chamada a um serviço que dormiu costuma
 * passar de um minuto: ele precisa subir o processo inteiro antes de responder.
 * Falhar no fim é de propósito — assim a execução aparece como erro no painel
 * da Cloudflare, em vez de o problema passar despercebido.
 *
 * Num plano pago do Render, este Worker pode ser apagado.
 */
export default {
  async scheduled(_evento, env) {
    for (let vez = 1; vez <= 3; vez++) {
      try {
        const r = await fetch(env.ENDERECO, { signal: AbortSignal.timeout(60000) });
        // Sem ler o corpo, a conexão fica pendurada.
        await r.body?.cancel();
        if (r.ok) return console.log('servidor acordado');
        console.log('resposta', r.status);
      } catch (e) {
        console.log('sem resposta', String(e));
      }
    }
    throw new Error('O servidor de WhatsApp não respondeu.');
  },
};
