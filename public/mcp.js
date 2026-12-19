// Tela "Assistente (MCP)": define a senha que o Worker maninho-mcp valida.
// Usa a mesma sessão do painel; sem sessão, volta para o login.

const campo = id => document.getElementById(id);
const flash = campo('flash');

function aviso(mensagem, tipo = 'bad') {
  flash.textContent = mensagem;
  flash.className = `flash ${tipo}`;
  if (tipo === 'good') flash.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

async function pedir(metodo, corpo) {
  const resposta = await fetch('/api/admin/mcp-access', {
    method: metodo,
    headers: corpo ? { 'Content-Type': 'application/json' } : undefined,
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  if (resposta.status === 401) {
    window.location.href = 'login.html';
    throw new Error('sem sessão');
  }
  const dados = await resposta.json().catch(() => ({}));
  if (!resposta.ok) throw new Error(dados.error || `Erro ${resposta.status}`);
  return dados;
}

function mostrarEstado(dados) {
  campo('email').textContent = dados.email || '—';
  const estado = campo('estado');
  if (dados.configurada) {
    estado.textContent = 'definida';
    estado.className = 'tag on';
    campo('salvar').textContent = 'Trocar senha';
  } else {
    estado.textContent = 'não definida';
    estado.className = 'tag off';
    campo('salvar').textContent = 'Salvar senha';
  }
  if (dados.senha_minima) {
    campo('dica').textContent = `Mínimo de ${dados.senha_minima} caracteres.`;
    campo('senha').minLength = dados.senha_minima;
    campo('senha2').minLength = dados.senha_minima;
  }
  if (dados.mcp_url) campo('url').textContent = dados.mcp_url;
  if (dados.aprovacoes_url) campo('aprovacoes').href = dados.aprovacoes_url;
}

campo('form').addEventListener('submit', async evento => {
  evento.preventDefault();
  const senha = campo('senha').value;
  const senha2 = campo('senha2').value;
  if (senha !== senha2) return aviso('As duas senhas não são iguais.');
  const botao = campo('salvar');
  botao.disabled = true;
  document.body.setAttribute('aria-busy', 'true');
  try {
    const dados = await pedir('POST', { senha, senha_confirmacao: senha2 });
    campo('senha').value = '';
    campo('senha2').value = '';
    aviso('Senha salva. Agora é só conectar o ChatGPT com este e-mail e esta senha.', 'good');
    mostrarEstado({ ...dados, configurada: true, senha_minima: 10 });
  } catch (erro) {
    aviso(erro.message || 'Não foi possível salvar a senha.');
  } finally {
    botao.disabled = false;
    document.body.removeAttribute('aria-busy');
  }
});

campo('copiar').addEventListener('click', async () => {
  const texto = campo('url').textContent.trim();
  try {
    await navigator.clipboard.writeText(texto);
    campo('copiar').textContent = 'Copiado';
    setTimeout(() => { campo('copiar').textContent = 'Copiar'; }, 1800);
  } catch {
    aviso('Não consegui copiar; selecione o endereço e copie manualmente.');
  }
});

pedir('GET').then(mostrarEstado).catch(erro => {
  if (erro.message !== 'sem sessão') aviso(erro.message);
});
