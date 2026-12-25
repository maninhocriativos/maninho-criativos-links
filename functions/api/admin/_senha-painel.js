// Acesso do proprietário por variável de ambiente: só o painel de links guarda
// essa senha. Os outros sistemas (CRM, Hub, MCP) perguntam ao painel em vez de
// guardar cópia, para nenhuma senha antiga ficar valendo depois de uma troca.

const PAINEL = 'https://links.maninhocriativos.com.br/api/admin/login';

export async function senhaDoPainel(env, email, password) {
  const dono = (env.ADMIN_EMAIL || '').trim().toLowerCase();
  if (!dono || !password || String(email || '').trim().toLowerCase() !== dono) return false;
  try {
    const resposta = await fetch(PAINEL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: dono, password }),
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
    });
    if (resposta.status !== 200) return false;
    return (await resposta.json().catch(() => null))?.ok === true;
  } catch { return false; }
}
