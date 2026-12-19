// Mostra no menu do painel quantos pedidos do assistente esperam decisão,
// para não ser preciso abrir a aba para descobrir que tem algo parado.

(() => {
  const selo = document.getElementById('snav-assistente-badge');
  if (!selo) return;

  async function atualizar() {
    try {
      const resposta = await fetch('/api/admin/mcp-actions');
      if (!resposta.ok) return;
      const dados = await resposta.json();
      const quantidade = (dados.pendentes || []).length;
      selo.textContent = quantidade ? String(quantidade) : '';
      selo.hidden = quantidade === 0;
    } catch {
      // Sem conexão ou sem sessão: o menu continua funcionando sem o selo.
    }
  }

  atualizar();
  setInterval(atualizar, 60_000);
})();
