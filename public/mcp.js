// Painel do assistente: aprovações, permissões, histórico e conexão.
// Usa a mesma sessão do painel; sem sessão, volta para o login.

const campo = id => document.getElementById(id);
const flash = campo('flash');
const ABAS = ['aprovacoes', 'permissoes', 'historico', 'conexao'];

function aviso(mensagem, tipo = 'bad') {
  flash.textContent = mensagem;
  flash.className = `flash ${tipo}`;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function limparAviso() {
  flash.textContent = '';
  flash.className = 'flash';
}

function abrirAba(nome) {
  for (const aba of ABAS) {
    campo(`painel-${aba}`).hidden = aba !== nome;
    campo(`aba-${aba}`).setAttribute('aria-selected', String(aba === nome));
  }
  if (nome === 'permissoes') carregarPermissoes();
  if (nome === 'historico' || nome === 'aprovacoes') carregarAcoes();
  if (nome === 'conexao') carregarConexao();
}
window.abrirAba = abrirAba;

async function pedir(rota, metodo = 'GET', corpo) {
  const resposta = await fetch(rota, {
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

const escapar = texto => String(texto ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const SENSIVEIS = new Set(['codigo.commit', 'deploy.publicar']);

function cartaoPendente(acao) {
  const sensivel = SENSIVEIS.has(acao.tool);
  return `<article class="card${sensivel ? ' alerta' : ''}">
    <h3>${escapar(acao.title)}</h3>
    <p class="meta">${escapar(acao.tool)} · pedido em ${escapar(String(acao.created_at).slice(0, 16))}
      · expira ${escapar(String(acao.expires_at).slice(0, 16))}</p>
    ${sensivel ? '<p class="muted"><b>Atenção:</b> esta ação mexe no site em produção.</p>' : ''}
    <p class="muted">${escapar(acao.summary)}</p>
    ${acao.preview ? `<pre>${escapar(acao.preview)}</pre>` : ''}
    <div class="linha">
      <button class="acao ok" data-decidir="aprovar" data-id="${escapar(acao.id)}">Aprovar e executar</button>
      <button class="acao no" data-decidir="recusar" data-id="${escapar(acao.id)}">Recusar</button>
    </div>
  </article>`;
}

function linhaHistorico(acao) {
  return `<tr>
    <td>${escapar(String(acao.decided_at || acao.created_at || '').slice(0, 16))}</td>
    <td>${escapar(acao.title)}
      ${acao.auto_executed ? '<span class="tag auto">autorizado antes</span>' : ''}</td>
    <td><span class="tag ${escapar(acao.status)}">${escapar(acao.status)}</span></td>
    <td>${escapar(String(acao.result || '').slice(0, 180))}</td>
  </tr>`;
}

async function carregarAcoes() {
  try {
    const dados = await pedir('/api/admin/mcp-actions');
    const pendentes = dados.pendentes || [];
    campo('contador-pendentes').textContent = pendentes.length ? `(${pendentes.length})` : '';
    campo('lista-pendentes').innerHTML = pendentes.length
      ? pendentes.map(cartaoPendente).join('')
      : '<div class="card vazio">Nenhum pedido esperando por você. Quando ela quiser mudar alguma coisa, aparece aqui.</div>';
    for (const botao of campo('lista-pendentes').querySelectorAll('[data-decidir]')) {
      botao.addEventListener('click', () => decidir(botao.dataset.id, botao.dataset.decidir, botao));
    }
    const historico = dados.historico || [];
    campo('lista-historico').innerHTML = historico.length
      ? `<table><tr><th>Quando</th><th>Ação</th><th>Situação</th><th>Resultado</th></tr>
         ${historico.map(linhaHistorico).join('')}</table>`
      : '<p class="muted" style="margin:0">Nada decidido ainda.</p>';
  } catch (erro) {
    if (erro.message !== 'sem sessão') aviso(erro.message);
  }
}
window.carregarAcoes = carregarAcoes;

async function decidir(id, decisao, botao) {
  const cartao = botao.closest('.card');
  for (const b of cartao.querySelectorAll('button')) b.disabled = true;
  limparAviso();
  try {
    const dados = await pedir('/api/admin/mcp-actions', 'POST', { id, decisao });
    aviso(decisao === 'aprovar' ? (dados.resultado || 'Feito.') : 'Pedido recusado.', 'good');
    await carregarAcoes();
  } catch (erro) {
    aviso(erro.message);
    for (const b of cartao.querySelectorAll('button')) b.disabled = false;
  }
}

function blocoPermissao(acao) {
  const perigo = SENSIVEIS.has(acao.tool) ? ' perigo' : '';
  return `<div class="perm">
    <div class="texto">
      <b>${escapar(acao.rotulo)}</b>
      <span>${escapar(acao.tool)}${acao.sensivel ? ' · mexe no site no ar' : ''}</span>
    </div>
    <div class="switch">
      <button type="button" data-tool="${escapar(acao.tool)}" data-mode="aprovacao"
        aria-pressed="${acao.mode === 'aprovacao'}">Pedir aprovação</button>
      <button type="button" class="perigo${perigo ? '' : ''}" data-tool="${escapar(acao.tool)}" data-mode="automatico"
        aria-pressed="${acao.mode === 'automatico'}">Pode fazer direto</button>
    </div>
  </div>`;
}

async function carregarPermissoes() {
  try {
    const { acoes } = await pedir('/api/admin/mcp-policy');
    const porArea = new Map();
    for (const acao of acoes) {
      if (!porArea.has(acao.area)) porArea.set(acao.area, []);
      porArea.get(acao.area).push(acao);
    }
    campo('lista-permissoes').innerHTML = [...porArea.entries()]
      .map(([area, itens]) => `<p class="area">${escapar(area)}</p>${itens.map(blocoPermissao).join('')}`)
      .join('');
    for (const botao of campo('lista-permissoes').querySelectorAll('[data-tool]')) {
      botao.addEventListener('click', () => trocarPermissao(botao.dataset.tool, botao.dataset.mode));
    }
  } catch (erro) {
    if (erro.message !== 'sem sessão') aviso(erro.message);
  }
}

async function trocarPermissao(tool, mode) {
  limparAviso();
  try {
    await pedir('/api/admin/mcp-policy', 'PUT', { tool, mode });
    aviso(mode === 'automatico'
      ? 'Autorizado: ela passa a fazer isso na hora, sem te perguntar.'
      : 'Voltou a pedir sua aprovação para esta ação.', 'good');
    await carregarPermissoes();
  } catch (erro) {
    aviso(erro.message);
  }
}

async function carregarConexao() {
  try {
    const dados = await pedir('/api/admin/mcp-access');
    campo('email').textContent = dados.email || '—';
    campo('conta').textContent = dados.email || '';
    const estado = campo('estado-senha');
    estado.textContent = dados.configurada ? 'definida' : 'não definida';
    estado.className = dados.configurada ? 'tag on' : 'tag off';
    campo('salvar').textContent = dados.configurada ? 'Trocar senha' : 'Salvar senha';
    if (dados.senha_minima) {
      campo('dica').textContent = `Mínimo de ${dados.senha_minima} caracteres.`;
      campo('senha').minLength = dados.senha_minima;
      campo('senha2').minLength = dados.senha_minima;
    }
    if (dados.mcp_url) campo('url').textContent = dados.mcp_url;
  } catch (erro) {
    if (erro.message !== 'sem sessão') aviso(erro.message);
  }
}

campo('form-senha').addEventListener('submit', async evento => {
  evento.preventDefault();
  const senha = campo('senha').value;
  const senha2 = campo('senha2').value;
  if (senha !== senha2) return aviso('As duas senhas não são iguais.');
  const botao = campo('salvar');
  botao.disabled = true;
  try {
    await pedir('/api/admin/mcp-access', 'POST', { senha, senha_confirmacao: senha2 });
    campo('senha').value = '';
    campo('senha2').value = '';
    aviso('Senha salva. Agora é só conectar o ChatGPT com este e-mail e esta senha.', 'good');
    await carregarConexao();
  } catch (erro) {
    aviso(erro.message || 'Não foi possível salvar a senha.');
  } finally {
    botao.disabled = false;
  }
});

campo('copiar').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(campo('url').textContent.trim());
    campo('copiar').textContent = 'Copiado';
    setTimeout(() => { campo('copiar').textContent = 'Copiar'; }, 1800);
  } catch {
    aviso('Não consegui copiar; selecione o endereço e copie manualmente.');
  }
});

carregarConexao();
carregarAcoes();
