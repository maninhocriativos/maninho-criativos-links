/* Maninho Hub — interface da central de integrações.
 *
 * Sem HTML interpolado com dado vindo do servidor: texto entra por textContent.
 * A política de segurança desta página não permite script embutido, então todo
 * comportamento é ligado aqui por addEventListener.
 */
'use strict';

const estado = {
  sessao: null,
  empresaAtiva: null,
  aba: '/',
  canal: '',
  apps: [],
  resumo: null,
  conversas: [],
  conversaAberta: null,
  filtro: '',
  perfis: [],
  perfilFiltro: 0,
  // Mensagens da conversa aberta, por id: a atualização acrescenta sem apagar o histórico já carregado.
  mensagens: new Map(),
  desenhada: '',
  janelaAberta: null,
  temMais: false,
  carregandoAntigas: false,
  relogio: null,
  csrf: '',
};

const $ = seletor => document.querySelector(seletor);

function el(tag, propriedades = {}, filhos = []) {
  const no = document.createElement(tag);
  for (const [chave, valor] of Object.entries(propriedades)) {
    if (chave === 'class') no.className = valor;
    else if (chave === 'texto') no.textContent = valor;
    else if (chave === 'html') no.innerHTML = valor; // só com literal nosso
    else if (chave.startsWith('on')) no.addEventListener(chave.slice(2), valor);
    else if (valor !== null && valor !== undefined && valor !== false) no.setAttribute(chave, valor === true ? '' : valor);
  }
  for (const filho of [].concat(filhos)) {
    if (filho) no.appendChild(typeof filho === 'string' ? document.createTextNode(filho) : filho);
  }
  return no;
}

const GLIFOS = {
  facebook: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z"/></svg>',
  enviada: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="Enviada"><path d="M18 6 7 17l-5-5"/><path d="m22 10-7.5 7.5L13 16"/></svg>',
  enviar: '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4z"/></svg>',
  fechar: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  documento: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h6"/></svg>',
  instagram: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none"/></svg>',
  anuncios: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M3 11v2a1 1 0 001 1h3l4 4V6L7 10H4a1 1 0 00-1 1z"/><path d="M16 9a4 4 0 010 6"/></svg>',
  app: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
  grade: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
  engrenagem: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.6 1.6 0 00-1.8-.3 1.6 1.6 0 00-1 1.5V21a2 2 0 11-4 0v-.1A1.6 1.6 0 008 19.4a1.6 1.6 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.6 1.6 0 00.3-1.8 1.6 1.6 0 00-1.5-1H2a2 2 0 110-4h.1A1.6 1.6 0 004.6 8a1.6 1.6 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.6 1.6 0 001.8.3H9a1.6 1.6 0 001-1.5V2a2 2 0 114 0v.1a1.6 1.6 0 001 1.5 1.6 1.6 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.6 1.6 0 00-.3 1.8V9a1.6 1.6 0 001.5 1H22a2 2 0 110 4h-.1a1.6 1.6 0 00-1.5 1z"/></svg>',
  balao: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 01-9 8.4 9.5 9.5 0 01-3.6-.7L3 21l1.8-5a8.1 8.1 0 01-.8-3.5 8.4 8.4 0 018.5-8.4 8.4 8.4 0 018.5 8.4z"/></svg>',
  seta: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>',
  clipe: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21.4 11.1 12.3 20a5.5 5.5 0 1 1-7.8-7.8l9.2-9.2a3.7 3.7 0 1 1 5.2 5.2l-9.2 9.2a1.8 1.8 0 1 1-2.6-2.6l8.5-8.5"/></svg>',
  microfone: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0"/><path d="M12 18v4M8 22h8"/></svg>',
  parar: '<svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>',
  tocar: '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>',
  pausar: '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>',
  baixar: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/><path d="m7 11 5 5 5-5"/><path d="M5 21h14"/></svg>',
  predio: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 21V5a1 1 0 011-1h7a1 1 0 011 1v16"/><path d="M13 10h6a1 1 0 011 1v10"/><path d="M7 8h2M7 12h2M7 16h2M16 14h1M16 18h1"/><path d="M2 21h20"/></svg>',
};

function lerCookie(nome) {
  for (const parte of document.cookie.split(';')) {
    const [chave, ...valor] = parte.trim().split('=');
    if (chave === nome) return decodeURIComponent(valor.join('='));
  }
  return '';
}

function paraData(valor) {
  if (!valor) return null;
  const texto = String(valor);
  const data = new Date(texto.replace(' ', 'T') + (texto.endsWith('Z') ? '' : 'Z'));
  return Number.isNaN(data.getTime()) ? null : data;
}

/** Hora no padrão do Direct: só a hora se for hoje, senão a data curta. */
function horaCurta(valor) {
  const data = paraData(valor);
  if (!data) return '';
  const agora = new Date();
  const mesmoDia = data.toDateString() === agora.toDateString();
  return data.toLocaleString('pt-BR', mesmoDia
    ? { timeZone: 'America/Manaus', hour: '2-digit', minute: '2-digit' }
    : { timeZone: 'America/Manaus', day: '2-digit', month: '2-digit' });
}

const horaDe = valor => paraData(valor)?.toLocaleTimeString('pt-BR', { timeZone: 'America/Manaus', hour: '2-digit', minute: '2-digit' }) || '';

function quando(valor) {
  const data = paraData(valor);
  if (!data) return '—';
  return data.toLocaleString('pt-BR', { timeZone: 'America/Manaus', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function diaDe(valor) {
  const data = paraData(valor);
  if (!data) return '';
  const hoje = new Date();
  const ontem = new Date(hoje.getTime() - 86_400_000);
  if (data.toDateString() === hoje.toDateString()) return 'Hoje';
  if (data.toDateString() === ontem.toDateString()) return 'Ontem';
  return data.toLocaleDateString('pt-BR', { timeZone: 'America/Manaus', day: '2-digit', month: '2-digit', year: 'numeric' });
}

function iniciais(texto) {
  return String(texto || '').replace(/^@/, '').trim().charAt(0) || '?';
}

/**
 * Avatar do contato. As iniciais ficam no elemento e a foto entra por cima.
 * A URL da foto vem da Meta e EXPIRA: se falhar ao carregar, a imagem é
 * removida e as iniciais, que já estavam ali atrás, reaparecem sozinhas.
 */
function avatarDe(contato, classe = 'avatar') {
  const no = el('span', { class: classe, 'aria-hidden': 'true' });
  no.textContent = iniciais(contato?.nome || contato?.username || '?');
  const url = contato?.foto;
  if (url) {
    const foto = el('img', { src: url, alt: '', loading: 'lazy', decoding: 'async' });
    foto.addEventListener('error', () => foto.remove());
    no.appendChild(foto);
  }
  no.appendChild(el('span', { class: `selo-ig${canal().glifo === 'facebook' ? ' fb' : ''}`, html: GLIFOS[canal().glifo] }));
  return no;
}

function classeDoEstado(situacao) {
  if (situacao === 'ativo') return 'ok';
  if (situacao === 'pronto_para_teste' || situacao === 'autorizado') return 'info';
  if (situacao === 'reconexao_necessaria') return 'ruim';
  if (situacao === 'em_breve') return 'neutro';
  return 'atencao';
}

// ──────────────────────────────────────────────
// Rede
// ──────────────────────────────────────────────
function mostrarErro(mensagem) {
  const banner = $('#banner-erro');
  banner.textContent = mensagem;
  banner.hidden = !mensagem;
  if (mensagem) banner.scrollIntoView({ block: 'nearest' });
}

/** Aviso de que algo deu certo ou pede atenção. Um lugar só, para todas as telas. */
function avisar(texto, tipo = 'ok') {
  const banner = $('#aviso');
  banner.className = `banner ${tipo}`;
  banner.textContent = texto;
  banner.hidden = !texto;
  if (texto) banner.scrollIntoView({ block: 'nearest' });
}

async function api(caminho, { metodo = 'GET', corpo = null } = {}) {
  const cabecalhos = {};
  if (corpo) cabecalhos['Content-Type'] = 'application/json';
  if (metodo !== 'GET') {
    estado.csrf = estado.csrf || lerCookie('mh_csrf');
    if (estado.csrf) cabecalhos['X-Hub-CSRF'] = estado.csrf;
  }
  let resposta;
  try {
    resposta = await fetch(caminho, {
      method: metodo, headers: cabecalhos,
      body: corpo ? JSON.stringify(corpo) : undefined,
      credentials: 'same-origin',
    });
  } catch {
    throw new Error('Sem resposta do servidor. Confira a conexão e tente de novo.');
  }
  let dados = null;
  try { dados = await resposta.json(); } catch { dados = null; }
  // Recusa do próprio login não é sessão vencida: mostra o motivo que o servidor deu.
  if (resposta.status === 401 && !(caminho === '/api/sessao' && metodo === 'POST')) {
    estado.sessao = null;
    pararRelogio();
    mostrarLogin();
    throw new Error('Sua sessão expirou. Entre de novo.');
  }
  if (!resposta.ok) throw new Error(dados?.error || `Falha na requisição (${resposta.status}).`);
  return dados || {};
}

/**
 * Sobe um arquivo. Vai cru, com o Content-Type do próprio arquivo: multipart
 * só traria parsing para nada, já que é sempre um arquivo por vez.
 */
async function enviarArquivo(caminho, arquivo, { duracao = 0 } = {}) {
  estado.csrf = estado.csrf || lerCookie('mh_csrf');
  const resposta = await fetch(caminho, {
    method: 'POST',
    headers: {
      'Content-Type': arquivo.type || 'application/octet-stream',
      'X-Midia-Duracao': String(Math.round(duracao) || 0),
      ...(estado.csrf ? { 'X-Hub-CSRF': estado.csrf } : {}),
    },
    body: arquivo,
    credentials: 'same-origin',
  });
  const dados = await resposta.json().catch(() => null);
  if (!resposta.ok) throw new Error(dados?.error || `Falha ao enviar (${resposta.status}).`);
  return dados || {};
}

async function comEspera(no, tarefa) {
  if (no) no.setAttribute('aria-busy', 'true');
  try { return await tarefa(); } finally { if (no) no.removeAttribute('aria-busy'); }
}

/**
 * replaceChildren não ignora null: ele insere o texto "null" na tela. Toda
 * lista com item condicional passa por aqui antes.
 */
function trocarFilhos(no, filhos) {
  no.replaceChildren(...[].concat(filhos).filter(Boolean));
}

function vazio(titulo, texto, glifo = GLIFOS.balao) {
  return el('div', { class: 'vazio' }, [
    el('span', { class: 'glifo-vazio', 'aria-hidden': 'true', html: glifo }),
    el('strong', { texto: titulo }),
    el('p', { texto }),
  ]);
}

// ──────────────────────────────────────────────
// Entrada
// ──────────────────────────────────────────────
function mostrarLogin() {
  $('#carregando').hidden = true;
  $('#app').hidden = true;
  $('#tela-login').hidden = false;
  $('#login-email').focus();
}

$('#form-login').addEventListener('submit', async evento => {
  evento.preventDefault();
  const botao = $('#botao-entrar');
  const erro = $('#erro-login');
  erro.hidden = true;
  botao.disabled = true;
  botao.textContent = 'Entrando…';
  try {
    const dados = await api('/api/sessao', {
      metodo: 'POST',
      corpo: { email: $('#login-email').value, senha: $('#login-senha').value },
    });
    $('#login-senha').value = '';
    estado.csrf = lerCookie('mh_csrf');
    aplicarSessao(dados);
  } catch (falha) {
    erro.textContent = falha.message;
    erro.hidden = false;
  } finally {
    botao.disabled = false;
    botao.textContent = 'Entrar';
  }
});

$('#ver-senha').addEventListener('click', () => {
  const campo = $('#login-senha');
  const mostrar = campo.type === 'password';
  campo.type = mostrar ? 'text' : 'password';
  $('#ver-senha').textContent = mostrar ? 'Esconder' : 'Mostrar';
  $('#ver-senha').setAttribute('aria-pressed', String(mostrar));
  campo.focus();
});

for (const botao of document.querySelectorAll('[data-sair]')) botao.addEventListener('click', async () => {
  pararRelogio();
  try { await api('/api/sessao', { metodo: 'DELETE' }); } catch { /* sair sempre funciona */ }
  estado.sessao = null;
  estado.csrf = '';
  mostrarLogin();
});

// ──────────────────────────────────────────────
// Navegação
// ──────────────────────────────────────────────
const ABAS = {
  '/': { secao: '#v-inicio', titulo: 'Início', glifo: GLIFOS.grade, grupo: 'Visão geral' },
  '/instagram': { secao: '#v-instagram', titulo: 'Conversas', glifo: GLIFOS.balao, grupo: 'Atendimento', cheia: true },
  '/facebook': { secao: '#v-instagram', titulo: 'Facebook', glifo: GLIFOS.facebook, grupo: 'Atendimento', cheia: true },
  '/perfis': { secao: '#v-perfis', titulo: 'Perfis do Instagram', glifo: GLIFOS.instagram, grupo: 'Integrações' },
  '/anuncios': { secao: '#v-anuncios', titulo: 'Anúncios', glifo: GLIFOS.anuncios, grupo: 'Atendimento' },
  '/empresas': { secao: '#v-empresas', titulo: 'Empresas', glifo: GLIFOS.predio, grupo: 'Sistema', soPlataforma: true },
  '/configuracoes': { secao: '#v-configuracoes', titulo: 'Configurações', glifo: GLIFOS.engrenagem, grupo: 'Sistema' },
};

function ehPlataforma() {
  return estado.sessao?.usuario?.papel_plataforma === 'plataforma';
}

function montarMenu() {
  const grupos = new Map();
  const naoLidas = estado.resumo?.nao_lidas || 0;
  for (const [rota, aba] of Object.entries(ABAS)) {
    if (aba.soPlataforma && !ehPlataforma()) continue;
    if (!grupos.has(aba.grupo)) grupos.set(aba.grupo, el('div', { class: 'menu-grupo' }, [el('p', { class: 'menu-rotulo', texto: aba.grupo })]));
    grupos.get(aba.grupo).appendChild(el('button', {
      type: 'button', class: 'menu-item', 'data-rota': rota,
      'aria-current': rota === estado.aba ? 'page' : null,
      onclick: () => irPara(rota),
    }, [
      el('span', { class: 'ponto', 'aria-hidden': 'true', html: aba.glifo }),
      el('span', { class: 'nome', texto: aba.titulo }),
      aba.marcador ? el('span', { class: 'marcador', texto: aba.marcador }) : null,
      rota === '/instagram' && naoLidas
        ? el('span', { class: 'conta-nao-lidas', texto: naoLidas > 99 ? '99+' : String(naoLidas), title: 'Mensagens sem resposta' })
        : null,
    ]));
  }
  $('#menu').replaceChildren(...grupos.values());
}

function irPara(rota, { substituir = false } = {}) {
  if (!ABAS[rota]) rota = '/';
  estado.aba = rota;
  if (substituir) history.replaceState({ rota }, '', rota);
  else history.pushState({ rota }, '', rota);
  renderAba();
}

function renderAba() {
  pararRelogio();
  $('#app').classList.toggle('tela-cheia', Boolean(ABAS[estado.aba].cheia));
  // Duas rotas usam a mesma seção: esconde tudo e mostra só a da aba.
  for (const info of Object.values(ABAS)) $(info.secao).hidden = true;
  $(ABAS[estado.aba].secao).hidden = false;
  for (const botao of document.querySelectorAll('.menu-item')) {
    if (botao.dataset.rota === estado.aba) botao.setAttribute('aria-current', 'page');
    else botao.removeAttribute('aria-current');
  }
  document.title = `${ABAS[estado.aba].titulo} — Maninho Hub`;
  fecharMenu();
  mostrarErro('');
  avisar('');
  window.scrollTo({ top: 0 });

  if (estado.aba === '/') carregarVisaoGeral();
  if (CANAIS[estado.aba]) carregarCaixa();
  if (estado.aba === '/perfis') carregarPerfis();
  if (estado.aba === '/anuncios') carregarAnuncios();
  if (estado.aba === '/empresas') carregarEmpresas();
  if (estado.aba === '/configuracoes') carregarConfiguracoes();
}

window.addEventListener('popstate', () => {
  estado.aba = ABAS[location.pathname] ? location.pathname : '/';
  renderAba();
});

for (const botao of document.querySelectorAll('[data-ir]')) botao.addEventListener('click', () => irPara(botao.dataset.ir));

$('#tema').addEventListener('click', () => {
  const escuro = document.documentElement.classList.toggle('dark');
  try { localStorage.setItem('tema', escuro ? 'escuro' : 'claro'); } catch { /* sem armazenamento: vale só agora */ }
});

function fecharMenu() {
  $('#app').classList.remove('menu-aberto');
  $('#fundo-menu').hidden = true;
  $('#abrir-menu').setAttribute('aria-expanded', 'false');
}
$('#abrir-menu').addEventListener('click', () => {
  const aberto = $('#app').classList.toggle('menu-aberto');
  $('#fundo-menu').hidden = !aberto;
  $('#abrir-menu').setAttribute('aria-expanded', String(aberto));
});
$('#fundo-menu').addEventListener('click', fecharMenu);
document.addEventListener('keydown', evento => { if (evento.key === 'Escape') fecharMenu(); });
$('#atualizar').addEventListener('click', () => renderAba());

// ──────────────────────────────────────────────
// Sessão e empresa ativa
// ──────────────────────────────────────────────
function aplicarSessao(dados) {
  estado.sessao = dados;
  estado.empresaAtiva = dados.empresa_ativa;
  estado.csrf = estado.csrf || lerCookie('mh_csrf');

  $('#carregando').hidden = true;
  $('#tela-login').hidden = true;
  $('#app').hidden = false;

  $('#usuario-nome').textContent = dados.usuario.nome || dados.usuario.email;
  $('#usuario-papel').textContent = ehPlataforma() ? 'Administrador' : 'Operador';

  const selo = $('#selo-ambiente');
  selo.textContent = dados.ambiente === 'producao' ? 'Produção' : 'Teste';
  selo.className = `selo ${dados.ambiente === 'producao' ? 'ok' : 'atencao'}`;
  selo.title = dados.ambiente === 'producao'
    ? 'Ambiente de produção'
    : 'Ambiente de teste: credenciais e autorizações são separadas das de produção';

  montarSeletorEmpresa(dados.empresas);
  mostrarPendencias(dados.pendencias);

  estado.aba = ABAS[location.pathname] ? location.pathname : '/';
  montarMenu();
  renderAba();
  tratarRetornoDaMeta();
  // O número de mensagens sem resposta do menu vem do catálogo.
  carregarCatalogo().then(montarMenu).catch(() => {});
}

async function carregarCatalogo() {
  const dados = await api('/api/aplicativos');
  estado.apps = dados.aplicativos || [];
  estado.resumo = dados.resumo || null;
  return dados;
}

function montarSeletorEmpresa(empresas) {
  const seletor = $('#seletor-empresa');
  seletor.replaceChildren();
  if (!empresas.length) {
    seletor.appendChild(el('option', { texto: 'Nenhuma empresa autorizada', value: '' }));
    seletor.disabled = true;
    return;
  }
  seletor.disabled = false;
  if (!estado.empresaAtiva) seletor.appendChild(el('option', { texto: 'Escolha a empresa…', value: '' }));
  for (const empresa of empresas) {
    const opcao = el('option', { value: String(empresa.id), texto: empresa.nome });
    if (empresa.id === estado.empresaAtiva) opcao.selected = true;
    seletor.appendChild(opcao);
  }
}

$('#seletor-empresa').addEventListener('change', async evento => {
  const id = Number(evento.target.value);
  if (!id || id === estado.empresaAtiva) return;
  // Limpa dados, caches e o acompanhamento em tempo real da empresa anterior
  // ANTES de pedir a troca: nada da empresa antiga sobra na tela.
  limparDadosDaEmpresa();
  try {
    const dados = await api('/api/empresas', { metodo: 'PUT', corpo: { empresa_id: id } });
    estado.empresaAtiva = dados.empresa_ativa;
    aplicarSessao(await api('/api/sessao'));
  } catch (falha) {
    mostrarErro(falha.message);
    montarSeletorEmpresa(estado.sessao?.empresas || []);
  }
});

function limparDadosDaEmpresa() {
  pararRelogio();
  estado.conversas = [];
  estado.conversaAberta = null;
  estado.perfilFiltro = 0;
  estado.mensagens = new Map();
  estado.resumo = null;
  anuncios.conta = 0;
  $('#ad-conteudo').replaceChildren();
  estado.filtro = '';
  $('#busca-conversa').value = '';
  $('#estatisticas').replaceChildren();
  $('#cards-apps').replaceChildren();
  $('#passos').replaceChildren();
  $('#ig-perfis').replaceChildren();
  $('#lista-conversas').replaceChildren();
  $('#conversa').replaceChildren();
  $('#direct').classList.remove('com-conversa');
  $('#ig-confirmar').hidden = true;
  avisar('');
  $('#config-conteudo').replaceChildren();
  mostrarErro('');
}

function pararRelogio() {
  if (estado.relogio) { clearInterval(estado.relogio); estado.relogio = null; }
  clearTimeout(anuncios.espera);
}

function mostrarPendencias(pendencias) {
  const caixa = $('#pendencias');
  caixa.replaceChildren();
  if (!pendencias || !pendencias.length) { caixa.hidden = true; return; }
  caixa.appendChild(el('strong', { texto: pendencias.length === 1 ? 'Falta 1 ajuste para o Hub funcionar' : `Faltam ${pendencias.length} ajustes para o Hub funcionar` }));
  caixa.appendChild(el('ul', {}, pendencias.map(item => el('li', { texto: item }))));
  caixa.hidden = false;
}

// ──────────────────────────────────────────────
// Visão geral
// ──────────────────────────────────────────────
async function carregarVisaoGeral() {
  const area = $('#cards-apps');
  area.replaceChildren(el('p', { class: 'carregando-linha', texto: 'Carregando aplicativos…' }));
  try {
    const dados = await comEspera(area, carregarCatalogo);
    montarMenu();
    $('#inicio-apoio').textContent = dados.resumo?.ultima_atividade
      ? `${dados.empresa_ativa?.nome || ''} · última mensagem em ${quando(dados.resumo.ultima_atividade)}`
      : dados.empresa_ativa?.nome || 'Escolha a empresa no menu.';
    montarEstatisticas(dados);
    montarCardsApps(dados);
    montarPassos(dados);
  } catch (falha) {
    area.replaceChildren();
    mostrarErro(falha.message);
  }
}

function montarEstatisticas(dados) {
  const resumo = dados.resumo || { perfis: 0, perfis_ativos: 0, conversas: 0, nao_lidas: 0, janelas_abertas: 0 };
  const tiles = [
    {
      rotulo: 'Perfis conectados', numero: resumo.perfis,
      nota: resumo.perfis ? `${resumo.perfis_ativos} recebendo mensagem` : 'Conecte o primeiro perfil',
      tom: resumo.perfis ? (resumo.perfis_ativos ? 'ok' : 'atencao') : 'neutro',
    },
    {
      rotulo: 'Conversas', numero: resumo.conversas,
      nota: resumo.conversas ? 'Que chegaram no Direct' : 'Nenhuma ainda',
      tom: 'neutro',
    },
    {
      rotulo: 'Sem resposta', numero: resumo.nao_lidas,
      nota: resumo.nao_lidas ? 'Esperando você' : 'Tudo respondido',
      tom: resumo.nao_lidas ? 'atencao' : 'ok',
    },
    {
      rotulo: 'Podem ser respondidas', numero: resumo.janelas_abertas,
      nota: resumo.janelas_abertas ? 'Dentro das 24 horas' : 'Nenhuma no prazo de 24 horas',
      tom: resumo.janelas_abertas ? 'ok' : 'neutro',
    },
  ];
  $('#estatisticas').replaceChildren(...tiles.map(tile => el('article', { class: `cartao estatistica ${tile.tom}` }, [
    el('span', { class: 'rotulo', texto: tile.rotulo }),
    el('span', { class: 'numero', texto: String(tile.numero) }),
    el('span', { class: 'nota', texto: tile.nota }),
  ])));
}

function montarCardsApps(dados) {
  const area = $('#cards-apps');
  area.replaceChildren();
  if (!dados.empresa_ativa) {
    area.appendChild(vazio('Escolha a empresa', 'Selecione a empresa no menu para ver os aplicativos e as conexões dela.', GLIFOS.grade));
    return;
  }
  for (const app of dados.aplicativos) {
    const ehInstagram = app.slug === 'instagram-direct';
    area.appendChild(el('article', { class: 'cartao card-app' }, [
      el('header', {}, [
        el('span', { class: `glifo${ehInstagram ? ' ig' : ''}`, 'aria-hidden': 'true', html: GLIFOS[app.icone] || GLIFOS.app }),
        el('h2', { texto: app.nome }),
        el('span', { class: `selo ${classeDoEstado(app.conexao)}`, texto: app.conexao_rotulo }),
      ]),
      el('p', { class: 'apoio', texto: app.finalidade }),
      el('footer', {}, [
        el('button', { class: 'botao', type: 'button', onclick: () => irPara(!ehInstagram ? '/anuncios' : app.perfis ? '/instagram' : '/perfis') },
          !app.perfis ? app.acao_rotulo : ehInstagram ? 'Abrir conversas' : 'Ver anúncios'),
      ]),
    ]));
  }
}

function montarPassos(dados) {
  const app = estado.sessao?.app_meta || {};
  const resumo = dados.resumo || {};
  const passos = [
    { feito: Boolean(app.app_id && app.config_id), titulo: 'Cadastrar o aplicativo da Meta', texto: 'ID do app e ID da configuração do Login Unificado, em Configurações.', rota: '/configuracoes' },
    { feito: Boolean(app.app_secret_cadastrado), titulo: 'Gravar o App Secret', texto: 'Fica cifrado no servidor e nunca volta para o navegador.', rota: '/configuracoes' },
    { feito: Boolean(app.verify_token_cadastrado), titulo: 'Gerar o token de verificação', texto: 'Ele aparece uma única vez e vai no webhook do painel da Meta.', rota: '/configuracoes' },
    { feito: resumo.perfis > 0, titulo: 'Conectar o perfil do Instagram', texto: 'O cliente autoriza na tela da Meta; a senha dele nunca passa por aqui.', rota: '/perfis' },
    { feito: resumo.perfis_ativos > 0, titulo: 'Inscrever o perfil no webhook', texto: 'Só depois disso as mensagens do Direct começam a chegar.', rota: '/perfis' },
  ];
  // Tudo pronto: a lista já cumpriu o papel dela.
  $('#bloco-passos').hidden = passos.every(passo => passo.feito);
  $('#passos').replaceChildren(...passos.map((passo, indice) => el('li', { class: `passo${passo.feito ? ' feito' : ''}` }, [
    el('span', { class: 'num', texto: passo.feito ? '✓' : String(indice + 1) }),
    el('span', { class: 'texto' }, [el('strong', { texto: passo.titulo }), el('span', { texto: passo.texto })]),
    passo.feito
      ? el('span', { class: 'selo ok', texto: 'Feito' })
      : el('button', { class: 'botao pequeno', type: 'button', onclick: () => irPara(passo.rota) }, 'Ir'),
  ])));
}

// ──────────────────────────────────────────────
// Instagram Direct
// ──────────────────────────────────────────────
const MOTIVOS = {
  state_ausente: 'O retorno da Meta veio sem identificação. Comece a conexão de novo por aqui.',
  state_invalido: 'O retorno da Meta não confere com nenhum pedido em aberto. Comece de novo.',
  state_reutilizado: 'Esse retorno da Meta já tinha sido usado. Comece a conexão de novo.',
  state_expirado: 'O pedido de conexão expirou. Comece de novo — ele vale por 10 minutos.',
  sessao_diferente: 'Esse retorno pertence a outra sessão ou outra aba. Comece a conexão nesta aba.',
  sem_codigo: 'A Meta não devolveu o código de autorização. Tente novamente.',
  conta_em_outra_empresa: 'Esse perfil já está vinculado a outra empresa neste aplicativo. Desconecte-o lá antes de trazê-lo para cá.',
  falha_na_troca: 'Não foi possível concluir a autorização com a Meta. Confira as credenciais em Configurações e tente de novo.',
};

function tratarRetornoDaMeta() {
  const parametros = new URLSearchParams(location.search);
  const conexao = parametros.get('conexao');
  if (!conexao) return;
  const daTelaDeAnuncios = location.pathname === '/anuncios';
  irPara(daTelaDeAnuncios ? '/anuncios' : '/perfis', { substituir: true });
  if (daTelaDeAnuncios && conexao === 'selecionar') { avisar('Autorização recebida. Se houver conta nova, ela aparece abaixo para você marcar.', 'ok'); return; }
  if (conexao === 'sem_contas') { avisar('Autorização guardada. A Meta não mandou a lista de contas: informe abaixo o número da sua.', 'aviso'); return; }

  if (conexao === 'ok') avisar('Perfil conectado. Agora toque em Ligar recebimento para as mensagens começarem a chegar.', 'ok');
  // Quais perfis faltam confirmar só se sabe depois de carregar a lista: carregarPerfis avisa.
  else if (conexao === 'selecionar') estado.voltouDaMeta = true;
  else if (conexao === 'sem_perfis') avisar('O login funcionou, mas nenhuma conta do Instagram está atribuída a este portfólio. Atribua a conta no portfólio da Meta e reconecte.', 'aviso');
  else if (conexao === 'cancelado') avisar('Você cancelou o login na Meta. Nada foi alterado.', 'aviso');
  else avisar(MOTIVOS[parametros.get('motivo')] || 'Não foi possível concluir a conexão.', 'erro');
}

async function carregarPerfis() {
  const area = $('#ig-perfis');
  area.replaceChildren(el('p', { class: 'carregando-linha', texto: 'Carregando perfis…' }));
  try {
    const dados = await comEspera(area, () => api('/api/integracoes/instagram/contas'));
    const ehGestor = dados.empresa.papel === 'gestor';
    $('#conectar-instagram').disabled = !ehGestor;
    $('#ig-dica').textContent = !ehGestor
      ? 'Só o gestor desta empresa pode ligar perfis.'
      : dados.webhook_configurado
        ? 'A senha do Instagram é digitada só na tela da Meta, nunca aqui.'
        : 'Antes de ligar um perfil, gere o token de verificação em Configurações.';
    montarConfirmacao(dados.aguardando_confirmacao, ehGestor);
    montarPerfis(dados.perfis, ehGestor);
    if (estado.voltouDaMeta) {
      estado.voltouDaMeta = false;
      if (dados.aguardando_confirmacao.length) avisar('Confirme abaixo quais perfis pertencem a esta empresa.', 'aviso');
      else avisar('Autorização renovada. Todos os perfis já estão ligados.', 'ok');
    }
  } catch (falha) {
    area.replaceChildren();
    mostrarErro(falha.message);
  }
}

function montarConfirmacao(pendentes, ehGestor) {
  const caixa = $('#ig-confirmar');
  const lista = $('#ig-confirmar-lista');
  lista.replaceChildren();
  if (!pendentes.length || !ehGestor) { caixa.hidden = true; return; }

  for (const grupo of pendentes) {
    lista.appendChild(el('p', { class: 'dica', texto: `Portfólio ${grupo.portfolio}` }));
    for (const perfil of grupo.perfis) {
      const id = `perfil-${grupo.autorizacao_id}-${perfil.ig_user_id}`;
      lista.appendChild(el('div', { class: 'escolha' }, [
        el('input', { type: 'checkbox', id, value: perfil.ig_user_id, 'data-autorizacao': String(grupo.autorizacao_id) }),
        avatarDe(perfil),
        el('label', { for: id, texto: perfil.username ? `@${perfil.username}` : `ID ${perfil.ig_user_id}` }),
      ]));
    }
  }
  caixa.hidden = false;
}

$('#ig-confirmar-botao').addEventListener('click', async () => {
  const marcados = [...document.querySelectorAll('#ig-confirmar-lista input:checked')];
  if (!marcados.length) { avisar('Marque pelo menos um perfil.', 'aviso'); return; }
  const autorizacaoId = Number(marcados[0].dataset.autorizacao);
  const ids = marcados.filter(item => Number(item.dataset.autorizacao) === autorizacaoId).map(item => item.value);
  try {
    const dados = await comEspera($('#ig-confirmar'), () => api('/api/integracoes/instagram/contas', {
      metodo: 'POST', corpo: { autorizacao_id: autorizacaoId, ig_user_ids: ids },
    }));
    const recusados = dados.recusados || [];
    avisar(
      recusados.length
        ? `Perfis ligados: ${dados.vinculados}. Recusados: ${recusados.map(item => `${item.ig_user_id} (${item.motivo})`).join('; ')}.`
        : `Perfis ligados: ${dados.vinculados}. Agora toque em Ligar recebimento em cada um.`,
      recusados.length ? 'aviso' : 'ok',
    );
    carregarPerfis();
  } catch (falha) { mostrarErro(falha.message); }
});

function montarPerfis(perfis, ehGestor) {
  const area = $('#ig-perfis');
  area.replaceChildren();
  if (!perfis.length) {
    area.appendChild(vazio('Nenhum perfil ligado', 'Toque em Conectar Instagram. A autorização acontece na tela da Meta, e você escolhe quais perfis entram.', GLIFOS.instagram));
    return;
  }
  for (const perfil of perfis) {
    const nome = perfil.username ? `@${perfil.username}` : `ID ${perfil.ig_user_id}`;
    area.appendChild(el('article', { class: 'cartao perfil' }, [
      el('div', { class: 'perfil-topo' }, [
        avatarDe(perfil),
        el('div', {}, [
          el('p', { class: 'arroba', texto: nome }),
          el('p', { class: 'dica', texto: perfil.ultima_atividade_em ? `Última atividade em ${quando(perfil.ultima_atividade_em)}` : 'Ainda sem atividade' }),
        ]),
      ]),
      el('div', { class: 'selos' }, [
        el('span', { class: `selo ${classeDoEstado(perfil.status)}`, texto: perfil.status_rotulo }),
        el('span', { class: `selo ${perfil.webhook === 'assinado' ? 'ok' : 'atencao'}`, texto: perfil.webhook === 'assinado' ? 'Recebendo mensagens' : 'Falta ligar o recebimento' }),
      ]),
      perfil.ultimo_erro ? el('p', { class: 'erro', texto: perfil.ultimo_erro }) : null,
      ehGestor ? el('div', { class: 'acoes' }, [
        el('button', { class: `botao pequeno${perfil.webhook === 'assinado' ? '' : ' primario'}`, type: 'button', onclick: () => acaoPerfil(perfil.id, 'assinar') }, perfil.webhook === 'assinado' ? 'Ligar de novo' : 'Ligar recebimento'),
        el('button', { class: 'botao pequeno', type: 'button', onclick: () => acaoPerfil(perfil.id, 'testar') }, 'Testar conexão'),
        el('button', { class: 'botao pequeno', type: 'button', onclick: () => iniciarConexao() }, 'Reconectar'),
        el('button', { class: 'botao pequeno perigo', type: 'button', onclick: () => desconectar(perfil) }, 'Desconectar'),
      ]) : el('p', { class: 'dica', texto: 'Só o gestor muda este perfil.' }),
      el('p', { class: 'dica', texto: `Portfólio ${perfil.portfolio}` }),
    ]));
  }
}

async function acaoPerfil(contaId, acao) {
  try {
    const dados = await comEspera($('#ig-perfis'), () => api('/api/integracoes/instagram/contas', {
      metodo: 'PUT', corpo: { conta_id: contaId, acao },
    }));
    avisar(dados.resultado || 'Pronto.', 'ok');
    montarPerfis(dados.perfis, dados.empresa.papel === 'gestor');
  } catch (falha) { mostrarErro(falha.message); }
}

async function desconectar(perfil) {
  const nome = perfil.username ? `@${perfil.username}` : `ID ${perfil.ig_user_id}`;
  if (!window.confirm(`Desconectar ${nome}? As conversas já recebidas continuam no Hub, mas este perfil para de receber e de responder.`)) return;
  try {
    const dados = await comEspera($('#ig-perfis'), () => api('/api/integracoes/instagram/contas', {
      metodo: 'DELETE', corpo: { conta_id: perfil.id },
    }));
    avisar(dados.token_eliminado
      ? 'Perfil desconectado. Era o último da autorização, então o token foi eliminado.'
      : 'Perfil desconectado. Os demais perfis da mesma autorização continuam ativos.', 'ok');
    montarPerfis(dados.perfis, dados.empresa.papel === 'gestor');
  } catch (falha) { mostrarErro(falha.message); }
}

$('#conectar-instagram').addEventListener('click', () => iniciarConexao());

async function iniciarConexao() {
  const botao = $('#conectar-instagram');
  botao.disabled = true;
  try {
    const dados = await api('/api/integracoes/instagram/iniciar', { metodo: 'POST', corpo: { retorno: '/perfis' } });
    avisar(dados.aviso, 'ok');
    // Tela oficial da Meta, na mesma aba: nada de popup para ser bloqueado.
    window.location.assign(dados.url);
  } catch (falha) {
    mostrarErro(falha.message);
    botao.disabled = false;
  }
}

// ──────────────────────────────────────────────
// Caixa de entrada
// ──────────────────────────────────────────────
$('#busca-conversa').addEventListener('input', evento => {
  estado.filtro = evento.target.value.trim();
  desenharConversas();
});

/** O chat é um só; muda de onde ele lê, para onde responde e como chama as coisas. Um canal nunca vê o outro. */
const CANAIS = {
  '/instagram': { base: '/api', titulo: 'Conversas', nome: 'Direct', limite: 1000, bytes: true, glifo: 'instagram' },
  '/facebook': { base: '/api/facebook', titulo: 'Messenger', nome: 'Messenger', limite: 2000, bytes: false, glifo: 'facebook' },
};
const canal = () => CANAIS[estado.canal] || CANAIS['/instagram'];

async function carregarCaixa() {
  if (estado.canal !== estado.aba) {
    estado.canal = estado.aba;
    Object.assign(estado, { conversas: [], perfis: [], perfilFiltro: 0, conversaAberta: null, filtro: '' });
    $('#busca-conversa').value = '';
    $('#busca-conversa').placeholder = estado.aba === '/facebook' ? 'Buscar pelo nome' : 'Buscar pelo nome ou @';
    $('#t-instagram').textContent = canal().titulo;
    $('#direct').classList.remove('com-conversa');
    desenharFiltro();
  }
  if (!estado.conversaAberta) mostrarThreadVazia();
  await carregarConversas();
  if (!CANAIS[estado.aba]) return;
  pararRelogio();
  estado.relogio = setInterval(() => { if (!document.hidden) carregarConversas({ silencioso: true }); }, 10_000);
}

async function carregarConversas({ silencioso = false } = {}) {
  const lista = $('#lista-conversas');
  if (!silencioso) lista.replaceChildren(el('p', { class: 'carregando-linha', texto: 'Buscando as conversas…' }));
  try {
    const deQual = estado.canal;
    const { conversas = [], perfis = [] } = await api(`${canal().base}/conversas`);
    if (estado.canal !== deQual) return; // trocou de tela enquanto buscava
    // Nada mudou: não redesenha, para a lista não piscar nem perder o foco.
    if (!silencioso || JSON.stringify([conversas, perfis]) !== JSON.stringify([estado.conversas, estado.perfis])) {
      estado.conversas = conversas;
      estado.perfis = perfis;
      desenharFiltro();
      desenharConversas();
      if (!estado.conversaAberta) mostrarThreadVazia();
    }
    if (estado.conversaAberta) await atualizarConversa(estado.conversaAberta);
  } catch (falha) {
    if (!silencioso) { lista.replaceChildren(); mostrarErro(falha.message); }
  }
}

/** Situação de cada Página e o botão que liga o recebimento. */
function situacaoDoFacebook() {
  const paginas = estado.perfis, certo = paginas.length > 0 && paginas.every(p => p.recebendo);
  const botao = el('button', { type: 'button', class: `botao ${certo ? 'pequeno' : 'primario'}` }, certo ? 'Conferir de novo' : paginas.length ? 'Tentar de novo' : 'Ligar o Facebook');
  botao.addEventListener('click', async () => {
    botao.disabled = true; botao.textContent = 'Conferindo com a Meta…'; mostrarErro('');
    try { await api('/api/facebook/conversas', { metodo: 'POST', corpo: {} }); await carregarConversas({ silencioso: true }); } catch (falha) { mostrarErro(falha.message); }
    if (estado.canal === '/facebook' && !estado.conversaAberta) mostrarThreadVazia();
  });
  return el('div', { class: 'pilha', style: 'margin:auto;max-width:420px;padding:24px;text-align:center' }, [
    vazio(paginas.length ? 'Escolha uma conversa' : 'Facebook ainda não ligado', paginas.length ? 'As mensagens do Messenger aparecem aqui.' : 'Depois de trocar a chave em Anúncios, ligue aqui o recebimento das duas Páginas.', GLIFOS.facebook),
    ...paginas.map(p => el('p', { class: 'dica', texto: `${p.nome}: ${p.recebendo ? 'recebendo mensagens' : p.erro || 'ainda não recebe mensagens'}` })),
    el('div', {}, [botao]),
  ]);
}

function mostrarThreadVazia() {
  if (estado.canal === '/facebook') { $('#conversa').replaceChildren(situacaoDoFacebook()); return; }
  $('#conversa').replaceChildren(vazio('Escolha uma conversa', 'As mensagens do Direct aparecem aqui, com foto, áudio, vídeo e documento.'));
}

/** Nome curto nas abas, para caberem numa linha só, como no CRM. Perfil fora da lista aparece pelo @. */
const NOME_CURTO = { maninhocriativos: 'Maninho', manitinhaa: 'Manitinha', thiagosilvaaut: 'Thiago' };

/** Com mais de um perfil, dá para ver só o que chegou em um deles. Quem envia continua sendo o servidor que decide. */
function desenharFiltro() {
  const perfis = new Map(estado.perfis.map(perfil => [perfil.id, perfil.username || perfil.ig_user_id]));
  if (!perfis.has(estado.perfilFiltro)) estado.perfilFiltro = 0;
  const caixa = $('#filtro-perfis');
  caixa.hidden = perfis.size < 2;
  caixa.replaceChildren(...[[0, ''], ...perfis].map(([id, arroba]) => {
    const novas = estado.conversas.filter(conversa => conversa.nao_lidas && (!id || conversa.conta.id === id)).length;
    return el('button', {
      type: 'button', 'aria-pressed': String(id === estado.perfilFiltro), title: id ? `@${arroba}` : 'Todos os perfis',
      onclick: () => { estado.perfilFiltro = id; desenharFiltro(); desenharConversas(); },
    }, [
      el('span', { class: 'nome-aba', texto: id ? NOME_CURTO[arroba.toLowerCase()] || `@${arroba}` : 'Todos' }),
      novas ? el('span', { class: 'conta-nao-lidas', texto: novas > 99 ? '99+' : String(novas) }) : null,
    ]);
  }));
}

const semAcento = texto => String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function desenharConversas() {
  const lista = $('#lista-conversas');
  const termo = semAcento(estado.filtro).replace(/^@/, '');
  const visiveis = estado.conversas.filter(conversa => (!estado.perfilFiltro || conversa.conta.id === estado.perfilFiltro)
    && semAcento(`${conversa.participante} ${conversa.contato?.username} ${conversa.previa}`).includes(termo));

  if (!visiveis.length) {
    const perfil = estado.perfis.find(item => item.id === estado.perfilFiltro);
    lista.replaceChildren(vazio(
      termo ? 'Nada encontrado' : 'Nenhuma mensagem ainda',
      termo ? 'Nenhuma conversa bate com essa busca.' : `O que chegar no ${canal().nome} ${perfil ? `de @${perfil.username || perfil.ig_user_id}` : canal().nome === 'Direct' ? 'dos perfis ligados' : 'das Páginas'} aparece aqui.`,
      GLIFOS[canal().glifo],
    ));
    return;
  }
  lista.replaceChildren(...visiveis.map(conversa => {
    const contato = conversa.contato || { nome: conversa.participante };
    return el('button', {
      type: 'button',
      class: `item-conversa${conversa.nao_lidas ? ' nao-lida' : ''}`,
      'aria-current': conversa.id === estado.conversaAberta ? 'true' : null,
      onclick: () => abrirConversa(conversa.id),
    }, [
      avatarDe(contato),
      el('span', { class: 'corpo' }, [
        el('span', { class: 'linha' }, [
          el('span', { class: 'quem', texto: contato.nome || conversa.participante }),
          el('span', { class: 'hora', texto: horaCurta(conversa.ultima_mensagem_em) }),
        ]),
        el('span', { class: 'linha' }, [
          conversa.previa_sua ? el('span', { class: 'enviada', title: 'Enviada', html: GLIFOS.enviada }) : null,
          el('span', { class: 'previa', texto: conversa.previa || 'Sem texto' }),
          conversa.nao_lidas ? el('span', { class: 'conta-nao-lidas', texto: conversa.nao_lidas > 99 ? '99+' : String(conversa.nao_lidas) }) : null,
        ]),
        el('span', { class: 'perfil-dela', texto: `Em ${conversa.conta.nome || `@${conversa.conta.username || conversa.conta.ig_user_id}`}${conversa.anuncio ? `, veio do anúncio ${conversa.anuncio}` : ''}` }),
      ]),
    ]);
  }));
}

async function abrirConversa(id) {
  estado.conversaAberta = id;
  estado.mensagens = new Map();
  estado.desenhada = '';
  estado.janelaAberta = null;
  estado.noFim = true;
  estado.temMais = false;
  $('#direct').classList.add('com-conversa');
  $('#conversa').replaceChildren(el('p', { class: 'carregando-linha', texto: 'Abrindo a conversa…' }));
  desenharConversas();
  try { await atualizarConversa(id); } catch (falha) {
    if (estado.conversaAberta === id) { fecharConversa(); mostrarErro(falha.message); }
  }
}

function fecharConversa() {
  estado.conversaAberta = null;
  $('#direct').classList.remove('com-conversa');
  mostrarThreadVazia();
  desenharConversas();
}

/** Traz o que há de novo sem mexer no que a pessoa está escrevendo, ouvindo ou lendo. */
async function atualizarConversa(id) {
  const deQual = estado.canal;
  const dados = await api(`${canal().base}/conversas/${id}/mensagens?limite=40`);
  // Outra conversa foi aberta enquanto esta carregava.
  if (estado.conversaAberta !== id || estado.canal !== deQual || estado.aba !== deQual) return;
  const primeira = !estado.mensagens.size;
  if (primeira) estado.temMais = Boolean(dados.tem_mais);
  for (const mensagem of dados.mensagens || []) estado.mensagens.set(mensagem.id, mensagem);

  const topo = montarTopoThread(dados);
  if (!$('#mensagens')) {
    const caixa = el('div', { class: 'mensagens', id: 'mensagens' });
    caixa.addEventListener('scroll', () => {
      estado.noFim = caixa.scrollHeight - caixa.clientHeight - caixa.scrollTop < 80;
      if (caixa.scrollTop < 100) carregarAntigas(id);
    });
    // Foto que termina de abrir empurra o fim da conversa: quem estava nele continua nele.
    caixa.addEventListener('load', () => { if (estado.noFim) caixa.scrollTop = caixa.scrollHeight; }, true);
    $('#conversa').replaceChildren(topo, caixa);
  } else {
    const atual = $('#conversa .thread-topo');
    if (atual.textContent !== topo.textContent || atual.querySelector('img')?.getAttribute('src') !== topo.querySelector('img')?.getAttribute('src')) atual.replaceWith(topo);
  }
  // O campo de resposta só é trocado quando o prazo abre ou fecha: o rascunho não some.
  if (estado.janelaAberta !== dados.janela.permitido) {
    estado.janelaAberta = dados.janela.permitido;
    $('#conversa .responder, #conversa .janela-fechada')?.remove();
    $('#conversa').appendChild(montarResposta(id, dados));
  }
  desenharMensagens();
}

function desenharMensagens() {
  const caixa = $('#mensagens');
  if (!caixa) return;
  // Redesenhar cortaria o áudio ou o vídeo que está tocando: fica para a próxima volta.
  if ([...caixa.querySelectorAll('audio, video')].some(midia => !midia.paused)) return;
  const mensagens = [...estado.mensagens.values()].sort((a, b) => a.id - b.id);
  const agora = `${estado.temMais}${JSON.stringify(mensagens)}`;
  if (agora === estado.desenhada) return;
  estado.desenhada = agora;
  const doFim = caixa.scrollHeight - caixa.scrollTop;
  trocarFilhos(caixa, [
    mensagens.length ? el('p', { class: 'inicio-conversa', texto: estado.temMais ? 'Suba para ver as anteriores' : 'Começo da conversa' }) : null,
    ...montarCorpoThread(mensagens),
  ]);
  caixa.scrollTop = estado.noFim ? caixa.scrollHeight : caixa.scrollHeight - doFim;
}

/** Rolar para cima traz o trecho anterior, sem tirar do lugar quem está lendo. */
async function carregarAntigas(id) {
  if (!estado.temMais || estado.carregandoAntigas || !estado.mensagens.size) return;
  estado.carregandoAntigas = true;
  try {
    const deQual = estado.canal;
    const dados = await api(`${canal().base}/conversas/${id}/mensagens?limite=40&antes_de=${Math.min(...estado.mensagens.keys())}`);
    if (estado.conversaAberta !== id || estado.canal !== deQual) return;
    for (const mensagem of dados.mensagens || []) estado.mensagens.set(mensagem.id, mensagem);
    estado.temMais = Boolean(dados.tem_mais);
    desenharMensagens();
  } catch { /* a próxima rolagem tenta de novo */ } finally {
    estado.carregandoAntigas = false;
  }
}

function montarTopoThread(dados) {
  const contato = dados.contato || { nome: dados.participante };
  const nome = contato.nome || dados.participante;
  const arroba = contato.username && nome !== `@${contato.username}` ? `@${contato.username} · ` : '';
  return el('header', { class: 'thread-topo' }, [
    el('button', { class: 'icone voltar', type: 'button', 'aria-label': 'Voltar às conversas', html: GLIFOS.seta, onclick: fecharConversa }),
    avatarDe(contato),
    el('div', { class: 'thread-identidade' }, [
      el('p', { class: 'quem', texto: nome }),
      // De qual perfil a resposta sai, sempre à vista.
      el('p', { class: 'contexto', texto: `${arroba}Recebida em ${dados.conta.nome || `@${dados.conta.username || dados.conta.ig_user_id}`}` }),
    ]),
    contato.username
      ? el('a', { class: 'botao pequeno so-amplo', href: `https://www.instagram.com/${encodeURIComponent(contato.username)}/`, target: '_blank', rel: 'noopener noreferrer' }, 'Ver perfil')
      : null,
  ]);
}

function montarCorpoThread(mensagens) {
  if (!mensagens.length) {
    return [vazio('Sem mensagens', 'Esta conversa ainda não tem mensagens guardadas no Hub.')];
  }
  const nos = [];
  let diaAnterior = '';
  for (let indice = 0; indice < mensagens.length; indice++) {
    const mensagem = mensagens[indice];
    const dia = diaDe(mensagem.ocorrido_em);
    const trocouDia = dia && dia !== diaAnterior;
    if (trocouDia) {
      nos.push(el('span', { class: 'dia-marca', texto: dia }));
      diaAnterior = dia;
    }
    nos.push(montarMensagem(mensagem, {
      continua: mesmoGrupo(trocouDia ? null : mensagens[indice - 1], mensagem),
      fechaGrupo: !mesmoGrupo(mensagem, mensagens[indice + 1]),
    }));
  }
  return nos;
}

/** Duas mensagens seguidas, do mesmo lado e perto no tempo, viram um bloco. */
function mesmoGrupo(a, b) {
  if (!a || !b) return false;
  if (a.direcao !== b.direcao) return false;
  if ((a.tipo === 'texto') !== (b.tipo === 'texto')) return false;
  if (diaDe(a.ocorrido_em) !== diaDe(b.ocorrido_em)) return false;
  const ta = paraData(a.ocorrido_em)?.getTime();
  const tb = paraData(b.ocorrido_em)?.getTime();
  if (!ta || !tb) return false;
  return Math.abs(tb - ta) <= 5 * 60_000;
}

function segundosLegiveis(total) {
  const inteiro = Math.max(0, Math.round(Number(total) || 0));
  return `${Math.floor(inteiro / 60)}:${String(inteiro % 60).padStart(2, '0')}`;
}

/** Player de áudio: tocar, pausar, progresso e duração. */
function playerDeAudio(mensagem) {
  const fonte = `${canal().base}/midia/${mensagem.id}`;
  const audio = el('audio', { preload: 'none', src: fonte });
  const botao = el('button', { class: 'audio-botao', type: 'button', 'aria-label': 'Tocar', html: GLIFOS.tocar });
  const barra = el('div', { class: 'audio-barra' }, [el('span', { class: 'audio-progresso' })]);
  const tempo = el('span', { class: 'audio-tempo', texto: mensagem.midia_duracao ? segundosLegiveis(mensagem.midia_duracao) : '--:--' });
  const progresso = barra.firstChild;

  botao.addEventListener('click', () => {
    if (audio.paused) {
      // Um áudio por vez, como num aplicativo de mensagem.
      for (const outro of document.querySelectorAll('.msg audio')) if (outro !== audio) outro.pause();
      audio.play().catch(() => { tempo.textContent = 'indisponível'; });
    } else audio.pause();
  });
  audio.addEventListener('play', () => { botao.innerHTML = GLIFOS.pausar; botao.setAttribute('aria-label', 'Pausar'); });
  audio.addEventListener('pause', () => { botao.innerHTML = GLIFOS.tocar; botao.setAttribute('aria-label', 'Tocar'); });
  audio.addEventListener('loadedmetadata', () => {
    if (Number.isFinite(audio.duration)) tempo.textContent = segundosLegiveis(audio.duration);
  });
  audio.addEventListener('timeupdate', () => {
    const total = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : (mensagem.midia_duracao || 0);
    if (total > 0) progresso.style.width = `${Math.min(100, (audio.currentTime / total) * 100)}%`;
    if (Number.isFinite(audio.duration)) tempo.textContent = segundosLegiveis(audio.duration - audio.currentTime);
  });
  audio.addEventListener('ended', () => { progresso.style.width = '0%'; tempo.textContent = segundosLegiveis(audio.duration || mensagem.midia_duracao); });
  audio.addEventListener('error', () => { tempo.textContent = 'indisponível'; botao.disabled = true; });

  barra.addEventListener('click', evento => {
    const caixa = barra.getBoundingClientRect();
    const fracao = Math.min(1, Math.max(0, (evento.clientX - caixa.left) / caixa.width));
    if (Number.isFinite(audio.duration)) audio.currentTime = audio.duration * fracao;
  });

  return el('div', { class: 'audio-player' }, [botao, barra, tempo, audio]);
}

/** Imagem com miniatura e visualização ampliada. */
function imagemDaMensagem(mensagem) {
  const fonte = `${canal().base}/midia/${mensagem.id}`;
  const figura = el('button', { class: 'midia-imagem', type: 'button', 'aria-label': 'Abrir imagem' });
  const img = el('img', { src: fonte, alt: `Imagem recebida no ${canal().nome}`, loading: 'lazy', decoding: 'async' });
  img.addEventListener('error', () => {
    figura.replaceChildren(el('span', { class: 'midia-falhou', texto: 'Imagem indisponível' }));
    figura.disabled = true;
  });
  figura.appendChild(img);
  figura.addEventListener('click', () => abrirLightbox(fonte));
  return figura;
}

function videoDaMensagem(mensagem) {
  const video = el('video', { controls: true, preload: 'metadata', class: 'midia-video', src: `${canal().base}/midia/${mensagem.id}` });
  return video;
}

function abrirLightbox(fonte, baixar = true) {
  const fundo = el('div', { class: 'lightbox', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Imagem ampliada' });
  const fechar = () => { fundo.remove(); document.removeEventListener('keydown', aoTeclar); };
  const aoTeclar = evento => { if (evento.key === 'Escape') fechar(); };
  fundo.appendChild(el('img', { src: fonte, alt: '' }));
  if (baixar) fundo.appendChild(el('a', { class: 'icone lightbox-baixar', 'aria-label': 'Baixar', href: fonte, download: '', html: GLIFOS.baixar }));
  fundo.appendChild(el('button', { class: 'icone', type: 'button', 'aria-label': 'Fechar', html: GLIFOS.fechar, onclick: fechar }));
  fundo.addEventListener('click', evento => { if (evento.target === fundo) fechar(); });
  document.addEventListener('keydown', aoTeclar);
  document.body.appendChild(fundo);
}

/** O que cada compartilhado é, para não perguntar de novo quando a conversa é redesenhada. */
const previasVistas = new Map();

/** Story, reel ou publicação, ao vivo do Instagram. Nada fica guardado: saiu do ar lá, some daqui. */
function previaDoInstagram(mensagem) {
  const fonte = `/api/midia/previa/${mensagem.id}`;
  const link = /^https:\/\//.test(mensagem.midia_link || '') ? mensagem.midia_link : '';
  const caixa = el('div', { class: 'previa' });
  const titulo = mensagem.midia_tipo ? '' : mensagem.midia_nome || '';
  // Em resposta a story, o título é o próprio rótulo; nos outros é a legenda que a Meta manda.
  const deStory = /^(Respondeu ao seu|Resposta a um) story$/.test(titulo);
  const rotulo = deStory ? titulo : mensagem.tipo !== 'texto' && !mensagem.midia_tipo && mensagem.aviso || 'Do Instagram';
  const por = (...itens) => caixa.replaceChildren(...itens.filter(Boolean));

  const pe = (nome, detalhe, endereco) => el(endereco ? 'a' : 'div', { class: 'previa-pe', ...(endereco ? { href: endereco, target: '_blank', rel: 'noopener noreferrer', title: 'Abrir no Instagram' } : {}) }, [
    el('span', { 'aria-hidden': 'true', html: GLIFOS.instagram }),
    el('span', { class: 'nome' }, [nome, detalhe ? el('small', { texto: detalhe }) : null]),
  ]);
  const legenda = texto => {
    if (!texto) return null;
    const botao = el('button', { class: 'previa-legenda', type: 'button', title: 'Ver a legenda inteira', texto });
    botao.addEventListener('click', () => botao.classList.toggle('aberta'));
    return botao;
  };
  const semConteudo = motivo => por(pe(rotulo, motivo, link), legenda(deStory ? '' : titulo));

  const porAqui = endereco => `${fonte}?arquivo=${encodeURIComponent(endereco)}`;
  const publicacao = dados => {
    const nome = dados.autor ? `@${dados.autor}` : dados.reel ? 'Reel' : 'Publicação';
    const detalhe = dados.autor ? (dados.reel ? 'Reel' : 'Publicação') : 'Abrir no Instagram';
    const resto = [pe(nome, detalhe, dados.abrir), legenda(titulo || dados.legenda)];
    // Sem o arquivo, mas o Instagram deixa tocar: o player oficial entra no nosso cartão.
    if (dados.quadro && !dados.video) {
      return por(el('div', { class: 'previa-capa previa-player' }, [el('iframe', { src: dados.quadro, title: 'Vídeo do Instagram', loading: 'lazy', scrolling: 'no', allow: 'autoplay; encrypted-media; fullscreen', allowfullscreen: true, sandbox: 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox' })]), ...resto);
    }
    if (!dados.imagem && !dados.video) return por(...resto);
    const formato = `aspect-ratio: ${dados.proporcao || (dados.reel ? 9 / 16 : 4 / 5)}`;
    const temVideo = Boolean(dados.video);
    const capa = el(temVideo || !dados.reel ? 'button' : 'a', {
      class: 'previa-capa', style: formato,
      ...(temVideo || !dados.reel ? { type: 'button' } : { href: dados.abrir, target: '_blank', rel: 'noopener noreferrer' }),
      'aria-label': temVideo ? 'Tocar o vídeo' : dados.reel ? 'Assistir no Instagram' : 'Ampliar a imagem',
    }, [
      dados.imagem ? el('img', { src: porAqui(dados.imagem), alt: '', decoding: 'async' }) : null,
      temVideo ? el('span', { class: 'previa-play', 'aria-hidden': 'true' }, [el('span', { html: GLIFOS.tocar })]) : null,
      !temVideo && dados.reel ? el('span', { class: 'previa-la' }, ['O Instagram não deixa este vídeo tocar fora dele.', el('b', { texto: 'Assistir no Instagram' })]) : null,
    ]);
    capa.querySelector('img')?.addEventListener('error', evento => evento.target.remove());
    if (temVideo) capa.addEventListener('click', () => {
      const video = el('video', { src: porAqui(dados.video), controls: true, playsinline: true, autoplay: true });
      const quadro = el('div', { class: 'previa-capa', style: formato }, [video]);
      // O endereço do vídeo vence: volta a capa, e o clique leva ao Instagram.
      video.addEventListener('error', () => { previasVistas.delete(mensagem.id); publicacao({ ...dados, video: '', reel: true }); });
      capa.replaceWith(quadro);
    });
    else if (!dados.reel) capa.addEventListener('click', () => abrirLightbox(porAqui(dados.imagem), false));
    por(capa, ...resto);
  };

  const mostrar = dados => {
    const ver = `${fonte}?ver=${dados.tipo}`;
    const falhou = () => { previasVistas.delete(mensagem.id); semConteudo('Não abriu agora'); };
    const resto = [pe(rotulo, '', ''), legenda(deStory ? '' : titulo)];
    if (dados.tipo === 'imagem') {
      const img = el('img', { src: ver, alt: 'Imagem compartilhada no Direct', decoding: 'async' });
      img.addEventListener('error', falhou);
      por(el('button', { class: 'midia-imagem', type: 'button', 'aria-label': 'Abrir imagem', onclick: () => abrirLightbox(ver, false) }, [img]), ...resto);
    } else if (dados.tipo === 'video') {
      const video = el('video', { controls: true, playsinline: true, preload: 'metadata', class: 'midia-video', src: ver });
      video.addEventListener('error', falhou);
      por(video, ...resto);
    } else if (dados.tipo === 'publicacao') publicacao(dados);
    else if (dados.tipo === 'falhou') falhou();
    else semConteudo('Não está mais disponível');
  };
  const buscar = async () => {
    let dados = { tipo: 'falhou' };
    try {
      const resposta = await fetch(fonte, { credentials: 'same-origin' });
      if (resposta.ok) dados = await resposta.json();
    } catch { /* fica como falhou */ }
    if (dados.tipo !== 'falhou') previasVistas.set(mensagem.id, dados);
    mostrar(dados);
  };

  if (previasVistas.has(mensagem.id)) { mostrar(previasVistas.get(mensagem.id)); return caixa; }
  por(el('p', { class: 'previa-abrindo', role: 'status', texto: 'Abrindo do Instagram…' }));
  // Só busca o que está perto de aparecer na tela.
  const olho = new IntersectionObserver(vistos => {
    if (!vistos.some(v => v.isIntersecting)) return;
    olho.disconnect();
    buscar();
  }, { rootMargin: '300px' });
  olho.observe(caixa);
  return caixa;
}

function corpoDaMensagem(mensagem) {
  // Página guardada no lugar do arquivo, de antes de 2026-12-29: a prévia já mostra a publicação.
  if (mensagem.midia_mime === 'text/html') return null;
  if (mensagem.midia_tipo) {
    if (mensagem.midia_status === 'pendente') return el('p', { class: 'midia-estado', texto: 'O arquivo ainda está chegando.' });
    if (mensagem.midia_status !== 'guardada') return el('p', { class: 'midia-estado', texto: mensagem.aviso || `Este arquivo só abre no ${canal().nome === 'Direct' ? 'Instagram' : 'Messenger'}.` });
    if (mensagem.midia_tipo === 'audio') return playerDeAudio(mensagem);
    if (mensagem.midia_tipo === 'imagem') return imagemDaMensagem(mensagem);
    if (mensagem.midia_tipo === 'video') return videoDaMensagem(mensagem);
    return cartaoDeArquivo(`${canal().base}/midia/${mensagem.id}`, mensagem.midia_nome || 'Documento', tamanhoLegivel(mensagem.midia_bytes), true);
  }

  return null;
}

const tamanhoLegivel = bytes => (bytes >= 1_048_576 ? `${(bytes / 1_048_576).toFixed(1).replace('.', ',')} MB` : bytes ? `${Math.max(1, Math.round(bytes / 1024))} KB` : '');

function cartaoDeArquivo(endereco, nome, detalhe, baixar) {
  return el('a', { class: 'midia-arquivo', href: endereco, ...(baixar ? { download: nome } : { target: '_blank', rel: 'noopener noreferrer' }) }, [
    el('span', { 'aria-hidden': 'true', html: baixar ? GLIFOS.documento : GLIFOS.instagram }),
    el('span', { class: 'nome' }, [nome, detalhe ? el('small', { texto: detalhe }) : null]),
    baixar ? el('span', { 'aria-hidden': 'true', html: GLIFOS.baixar }) : null,
  ]);
}

function montarMensagem(mensagem, { continua = false, fechaGrupo = true } = {}) {
  const ehMidia = Boolean(mensagem.midia_tipo);
  const classes = ['msg', mensagem.direcao];
  if (ehMidia || mensagem.previa) classes.push('com-midia');
  if (continua) classes.push('continua');
  // Com arquivo que não abriu, o aviso já aparece no lugar dele.
  const aviso = !ehMidia && !mensagem.previa && mensagem.tipo !== 'texto' ? mensagem.aviso || (mensagem.texto ? '' : 'Este conteúdo só abre no Instagram.') : '';
  const comEstado = mensagem.direcao === 'saida' && mensagem.status !== 'enviada';

  return el('div', { class: classes.join(' ') }, [
    mensagem.previa ? previaDoInstagram(mensagem) : null,
    corpoDaMensagem(mensagem),
    aviso ? el('p', { class: 'aviso-msg', texto: aviso }) : null,
    // A legenda vem no mesmo evento do anexo.
    mensagem.texto ? el('p', { class: 'texto-msg', texto: mensagem.texto }) : null,
    // Só a última do bloco mostra a hora, mas falha de envio aparece sempre.
    fechaGrupo || comEstado ? el('p', { class: 'rodape' }, [
      horaDe(mensagem.ocorrido_em),
      comEstado ? el('span', { class: mensagem.status, texto: ` · ${mensagem.status === 'falhou' ? 'não enviada' : 'enviando'}` }) : null,
    ]) : null,
  ]);
}

function montarResposta(id, dados) {
  if (!dados.janela.permitido) {
    return el('p', { class: 'janela-fechada', texto: dados.janela.motivo });
  }
  const { base, limite, bytes } = canal();
  const comoPerfil = dados.conta.nome || `@${dados.conta.username || dados.conta.ig_user_id}`;
  const campo = el('textarea', {
    id: 'campo-resposta', rows: '1',
    'aria-label': `Responder a ${dados.participante} por ${comoPerfil}`,
    placeholder: 'Mensagem',
  });
  const botao = el('button', { class: 'icone enviar', type: 'button', 'aria-label': 'Enviar', disabled: true, html: GLIFOS.enviar });
  const resta = el('span', { class: 'resta', role: 'status', hidden: true });
  let enviando = false;
  // Cresce com o texto e avisa perto do limite do canal.
  const conferir = () => {
    campo.style.height = 'auto';
    campo.style.height = `${Math.min(campo.scrollHeight + 2, 128)}px`;
    // O do Instagram é em bytes (letra com acento conta duas vezes); o do Messenger, em letras.
    const sobra = limite - (bytes ? new TextEncoder().encode(campo.value.trim()).length : campo.value.trim().length);
    resta.hidden = sobra >= 100;
    resta.textContent = String(sobra);
    resta.classList.toggle('passou', sobra < 0);
    botao.disabled = enviando || !campo.value.trim() || sobra < 0;
  };

  const aposEnviar = async () => {
    estado.noFim = true;
    await carregarConversas({ silencioso: true });
  };

  // Anexo: imagem, áudio ou vídeo.
  const seletor = el('input', { type: 'file', accept: 'image/*,audio/*,video/*', hidden: true });
  const anexar = el('button', { class: 'icone', type: 'button', 'aria-label': 'Anexar arquivo', html: GLIFOS.clipe });
  anexar.addEventListener('click', () => seletor.click());
  seletor.addEventListener('change', async () => {
    const arquivo = seletor.files?.[0];
    if (!arquivo) return;
    anexar.disabled = true;
    try {
      await enviarArquivo(`${base}/conversas/${id}/midia`, arquivo);
      await aposEnviar();
    } catch (falha) { mostrarErro(falha.message); }
    finally { anexar.disabled = false; seletor.value = ''; }
  });

  // Áudio gravado na hora.
  const gravar = el('button', { class: 'icone', type: 'button', 'aria-label': 'Gravar áudio', html: GLIFOS.microfone });
  const cronometro = el('span', { class: 'gravando', hidden: true });
  let gravador = null;
  let comecouEm = 0;
  let relogioGravacao = null;

  const pararGravacao = () => {
    if (gravador && gravador.state !== 'inactive') gravador.stop();
  };

  gravar.addEventListener('click', async () => {
    if (gravador && gravador.state === 'recording') { pararGravacao(); return; }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      mostrarErro('Este navegador não grava áudio. Anexe um arquivo pelo clipe.');
      return;
    }
    let trilha;
    try {
      trilha = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      mostrarErro('Não consegui acessar o microfone. Confira a permissão do navegador.');
      return;
    }
    // Preferimos mp4/aac, que a Meta aceita melhor; webm fica de reserva.
    const formato = ['audio/mp4', 'audio/aac', 'audio/webm;codecs=opus', 'audio/webm']
      .find(tipo => MediaRecorder.isTypeSupported?.(tipo)) || '';
    gravador = new MediaRecorder(trilha, formato ? { mimeType: formato } : undefined);
    const pedacos = [];
    comecouEm = Date.now();
    gravador.addEventListener('dataavailable', evento => { if (evento.data?.size) pedacos.push(evento.data); });
    gravador.addEventListener('stop', async () => {
      clearInterval(relogioGravacao);
      cronometro.hidden = true;
      gravar.innerHTML = GLIFOS.microfone;
      gravar.setAttribute('aria-label', 'Gravar áudio');
      for (const faixa of trilha.getTracks()) faixa.stop();
      const duracao = (Date.now() - comecouEm) / 1000;
      gravador = null;
      if (!pedacos.length || duracao < 0.4) return;
      const arquivo = new Blob(pedacos, { type: formato || 'audio/webm' });
      gravar.disabled = true;
      try {
        await enviarArquivo(`${base}/conversas/${id}/midia`, arquivo, { duracao });
        await aposEnviar();
      } catch (falha) { mostrarErro(falha.message); }
      finally { gravar.disabled = false; }
    });
    gravador.start();
    gravar.innerHTML = GLIFOS.parar;
    gravar.setAttribute('aria-label', 'Parar e enviar');
    cronometro.hidden = false;
    relogioGravacao = setInterval(() => {
      cronometro.textContent = segundosLegiveis((Date.now() - comecouEm) / 1000);
    }, 200);
  });

  const enviar = async () => {
    const texto = campo.value.trim();
    if (botao.disabled || !texto) return;
    enviando = true;
    campo.value = '';
    conferir();
    mostrarErro('');
    try {
      await api(`${base}/conversas/${id}/mensagens`, { metodo: 'POST', corpo: { texto } });
    } catch (falha) {
      mostrarErro(falha.message);
      // Não saiu: o texto volta para o campo, sem apagar o que já foi escrito depois.
      campo.value = [texto, campo.value].filter(Boolean).join('\n');
    }
    enviando = false;
    conferir();
    await aposEnviar();
  };

  botao.addEventListener('click', enviar);
  campo.addEventListener('keydown', evento => {
    if (evento.key === 'Enter' && !evento.shiftKey && !evento.isComposing) { evento.preventDefault(); enviar(); }
  });
  campo.addEventListener('input', conferir);

  return el('div', { class: 'responder' }, [seletor, anexar, gravar, cronometro, campo, resta, botao]);
}

// ──────────────────────────────────────────────
// Configurações
// ──────────────────────────────────────────────
/** Um campo do formulário: rótulo, controle e ajuda, juntos numa célula. */
function campoForm(idCampo, rotulo, controle, ajuda = '', largo = false) {
  return el('div', { class: `campo${largo ? ' largo' : ''}` }, [
    el('label', { for: idCampo, texto: rotulo }),
    controle,
    ajuda ? el('p', { class: 'ajuda', texto: ajuda }) : null,
  ]);
}

function campoSomenteLeitura(rotulo, valor, idCampo) {
  const entrada = el('input', { type: 'text', readonly: true, id: idCampo, value: valor || '(origem HTTPS não configurada no servidor)' });
  const copiar = el('button', { class: 'botao pequeno', type: 'button' }, 'Copiar');
  copiar.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(entrada.value);
      copiar.textContent = 'Copiado';
      setTimeout(() => { copiar.textContent = 'Copiar'; }, 1600);
    } catch {
      entrada.select();
      copiar.textContent = 'Selecionado';
    }
  });
  return el('div', { class: 'campo-leitura' }, [
    el('label', { for: idCampo, texto: rotulo }),
    el('div', { class: 'campo-copia' }, [entrada, copiar]),
  ]);
}

function selo(cadastrado, rotuloOk = 'Cadastrado', rotuloFalta = 'Ausente') {
  return el('span', { class: `selo ${cadastrado ? 'ok' : 'ruim'}`, texto: cadastrado ? rotuloOk : rotuloFalta });
}

async function carregarConfiguracoes() {
  const area = $('#config-conteudo');
  area.replaceChildren(el('p', { class: 'carregando-linha', texto: 'Carregando configurações…' }));
  try {
    const dados = await comEspera(area, () => api('/api/configuracoes'));
    montarChipsConfig(dados);
    area.replaceChildren(
      cardAplicativo(dados),
      cardAppSecret(dados),
      cardEnderecos(dados),
      cardVerifyToken(dados),
      cardConexoes(dados),
      cardPermissoes(dados),
    );
  } catch (falha) {
    area.replaceChildren();
    mostrarErro(falha.message);
  }
}

function montarChipsConfig(dados) {
  const prontos = [dados.app_meta.app_id && dados.app_meta.config_id, dados.app_secret.cadastrado, dados.verify_token.cadastrado].filter(Boolean).length;
  $('#config-chips').replaceChildren(
    el('span', { class: `selo ${prontos === 3 ? 'ok' : 'atencao'}`, texto: `${prontos} de 3 credenciais` }),
    el('span', { class: `selo ${dados.chave_criptografia ? 'ok' : 'ruim'}`, texto: dados.chave_criptografia ? 'Segredos cifrados' : 'Falta a chave de criptografia' }),
    el('span', { class: 'selo', texto: dados.conexoes.length === 1 ? '1 conexão' : `${dados.conexoes.length} conexões` }),
  );
}

/** O que o Hub usa. O que a Meta concede de fato só se confere no painel dela. */
function cardPermissoes(dados) {
  return el('article', { class: 'cartao col-12' }, [
    el('h2', { texto: 'O que o Hub usa do Instagram' }),
    el('p', { class: 'ajuda', texto: 'Cada item precisa estar marcado na configuração do Login Unificado, no painel da Meta. Marcou um novo? Reconecte o perfil.' }),
    el('div', { class: 'permissoes' }, dados.usos.map(uso => el('div', { class: 'permissao' }, [
      el('h3', { texto: uso.titulo }),
      el('p', { class: 'ajuda', texto: uso.para }),
      el('code', { texto: uso.permissao }),
    ]))),
  ]);
}

function cardAplicativo(dados) {
  const pode = dados.pode_editar_app;
  const nome = el('input', { type: 'text', id: 'cfg-nome', value: dados.app_meta.nome, maxlength: '80', disabled: !pode });
  const appId = el('input', { type: 'text', id: 'cfg-app-id', value: dados.app_meta.app_id, inputmode: 'numeric', maxlength: '64', disabled: !pode, placeholder: 'Ex.: 1234567890123456' });
  const configId = el('input', { type: 'text', id: 'cfg-config-id', value: dados.app_meta.config_id, inputmode: 'numeric', maxlength: '64', disabled: !pode, placeholder: 'Ex.: 9876543210987654' });
  const configAnuncios = el('input', { type: 'text', id: 'cfg-config-anuncios', value: dados.app_meta.config_id_anuncios, inputmode: 'numeric', maxlength: '64', disabled: !pode });
  const versao = el('input', { type: 'text', id: 'cfg-versao', value: dados.app_meta.graph_version, maxlength: '8', disabled: !pode });
  const dialogo = el('input', { type: 'text', id: 'cfg-dialogo', value: dados.app_meta.dialogo_url, maxlength: '1024', disabled: !pode, placeholder: 'https://… (opcional)' });
  const salvar = el('button', { class: 'botao primario', type: 'button', disabled: !pode }, 'Salvar');

  salvar.addEventListener('click', async () => {
    salvar.disabled = true;
    try {
      await api('/api/configuracoes', {
        metodo: 'PUT',
        corpo: { nome: nome.value, app_id: appId.value, config_id: configId.value, config_id_anuncios: configAnuncios.value, graph_version: versao.value, dialogo_url: dialogo.value },
      });
      mostrarErro('');
      const sessao = await api('/api/sessao');
      estado.sessao = sessao;
      mostrarPendencias(sessao.pendencias);
      await carregarConfiguracoes();
    } catch (falha) { mostrarErro(falha.message); }
    finally { salvar.disabled = false; }
  });

  return el('article', { class: 'cartao col-7' }, [
    el('div', { class: 'cabecalho-cartao' }, [
      el('h2', { texto: 'Aplicativo Meta' }),
      selo(Boolean(dados.app_meta.app_id && dados.app_meta.config_id), 'Completo', 'Incompleto'),
    ]),
    el('p', { class: 'ajuda', texto: `Ambiente ${dados.ambiente === 'producao' ? 'de produção' : 'de teste'}. Estes dados são da plataforma e valem para todas as empresas.` }),
    el('div', { class: 'form-grade' }, [
      campoForm('cfg-nome', 'Nome do aplicativo', nome),
      campoForm('cfg-versao', 'Versão da Graph API', versao),
      campoForm('cfg-app-id', 'ID do app da Meta', appId, 'Só números. É diferente do ID da configuração.'),
      campoForm('cfg-config-id', 'ID da configuração do Login Unificado', configId, 'O “Configuration ID” da configuração de login.'),
      campoForm('cfg-config-anuncios', 'ID da configuração de login dos anúncios', configAnuncios, 'Pode ser a mesma do Instagram, desde que tenha as permissões de anúncios. A Meta mantém uma conexão só por empresa.', true),
      campoForm('cfg-dialogo', 'URL do diálogo gerada pelo painel (opcional)', dialogo,
        'Se o painel da Meta gerar a URL de login, cole aqui. Sem ela o Hub monta o diálogo com client_id e config_id.', true),
    ]),
    el('div', { class: 'acoes-cartao' }, [
      pode ? salvar : el('p', { class: 'ajuda', texto: 'Somente o administrador da plataforma edita estes campos.' }),
    ]),
  ]);
}

function cardAppSecret(dados) {
  const doCofre = dados.app_secret.gerenciado_pelo_servidor;
  const campo = el('input', { type: 'password', id: 'cfg-secret', autocomplete: 'new-password', maxlength: '256', disabled: doCofre || !dados.pode_editar_app, placeholder: 'Deixe vazio para manter o atual' });
  const salvar = el('button', { class: 'botao primario', type: 'button', disabled: doCofre || !dados.pode_editar_app }, 'Gravar segredo');

  salvar.addEventListener('click', async () => {
    if (!campo.value.trim()) { mostrarErro('Informe o App Secret para substituir o atual.'); return; }
    salvar.disabled = true;
    try {
      await api('/api/configuracoes/app-secret', { metodo: 'PUT', corpo: { app_secret: campo.value } });
      campo.value = ''; // limpa o campo após o envio
      mostrarErro('');
      await carregarConfiguracoes();
    } catch (falha) { mostrarErro(falha.message); }
    finally { salvar.disabled = false; }
  });

  return el('article', { class: 'cartao col-5' }, [
    el('div', { class: 'cabecalho-cartao' }, [el('h2', { texto: 'App Secret' }), selo(dados.app_secret.cadastrado)]),
    el('p', { class: 'ajuda', texto: `Origem: ${doCofre ? 'cofre do servidor' : (dados.app_secret.origem === 'banco' ? 'banco, cifrado' : '—')}. Atualizado em ${quando(dados.app_secret.atualizado_em)}.` }),
    doCofre
      ? el('p', { class: 'ajuda', texto: 'Este segredo vem do cofre do servidor. Troque-o lá; esta tela não o altera e nunca o exibe.' })
      : el('p', { class: 'ajuda', texto: 'O valor salvo nunca volta para o navegador. Campo vazio preserva o que já está gravado.' }),
    campoForm('cfg-secret', 'Novo App Secret', campo),
    !dados.chave_criptografia ? el('p', { class: 'erro', texto: 'A chave de criptografia do servidor não está configurada. Sem ela a gravação fica bloqueada.' }) : null,
    el('div', { class: 'acoes-cartao' }, [salvar]),
  ]);
}

function cardEnderecos(dados) {
  return el('article', { class: 'cartao col-7' }, [
    el('div', { class: 'cabecalho-cartao' }, [el('h2', { texto: 'Endereços da integração' }), selo(dados.enderecos.definida, 'Prontos', 'Sem origem')]),
    el('p', { class: 'ajuda', texto: 'Copie cada um para o campo correspondente no painel da Meta. São montados a partir da origem HTTPS configurada no servidor, nunca do endereço do navegador.' }),
    campoSomenteLeitura('URL de redirecionamento do OAuth', dados.enderecos.redirecionamento, 'cfg-redirect'),
    el('p', { class: 'ajuda', texto: 'Login do Facebook para Empresas → Configurações → “URIs de redirecionamento do OAuth válidos”.' }),
    campoSomenteLeitura('URL de callback do webhook', dados.enderecos.webhook, 'cfg-webhook'),
    el('p', { class: 'ajuda', texto: 'Webhooks → Instagram → “Callback URL”, junto com o token de verificação ao lado. Assine o campo messages.' }),
    !dados.enderecos.definida
      ? el('p', { class: 'erro', texto: `A origem HTTPS do Hub não está definida no servidor. Os caminhos são ${dados.enderecos.caminho_redirecionamento} e ${dados.enderecos.caminho_webhook}.` })
      : null,
  ]);
}

function cardVerifyToken(dados) {
  const pode = dados.pode_editar_app;
  const saida = el('div', { class: 'valor-unico', hidden: true });
  const gerar = el('button', { class: 'botao primario', type: 'button', disabled: !pode }, dados.verify_token.cadastrado ? 'Gerar novo valor' : 'Gerar valor');
  const proprio = el('input', { type: 'password', id: 'cfg-verify', autocomplete: 'new-password', maxlength: '200', disabled: !pode, placeholder: 'Ou informe um valor próprio' });
  const salvarProprio = el('button', { class: 'botao pequeno', type: 'button', disabled: !pode }, 'Usar este valor');

  gerar.addEventListener('click', async () => {
    if (dados.verify_token.cadastrado && !window.confirm('Gerar um valor novo invalida o atual. A verificação do webhook vai falhar até você atualizar o valor no painel da Meta. Continuar?')) return;
    gerar.disabled = true;
    try {
      const resposta = await api('/api/configuracoes/webhook-token', { metodo: 'POST' });
      saida.replaceChildren(el('p', { texto: resposta.verify_token }), el('p', { class: 'ajuda', texto: resposta.aviso }));
      saida.hidden = false;
      mostrarErro('');
    } catch (falha) { mostrarErro(falha.message); }
    finally { gerar.disabled = false; }
  });

  salvarProprio.addEventListener('click', async () => {
    if (!proprio.value.trim()) { mostrarErro('Informe o valor do token de verificação.'); return; }
    salvarProprio.disabled = true;
    try {
      const resposta = await api('/api/configuracoes/webhook-token', { metodo: 'PUT', corpo: { verify_token: proprio.value } });
      proprio.value = '';
      saida.replaceChildren(el('p', { class: 'ajuda', texto: resposta.aviso }));
      saida.hidden = false;
      await carregarConfiguracoes();
    } catch (falha) { mostrarErro(falha.message); }
    finally { salvarProprio.disabled = false; }
  });

  return el('article', { class: 'cartao col-5' }, [
    el('div', { class: 'cabecalho-cartao' }, [el('h2', { texto: 'Verificação do webhook' }), selo(dados.verify_token.cadastrado)]),
    el('p', { class: 'ajuda', texto: `Atualizado em ${quando(dados.verify_token.atualizado_em)}. O valor gerado aparece uma única vez; depois existe só cifrado, para comparação no handshake.` }),
    saida,
    // O que fazer com o valor, já que ele só aparece uma vez.
    el('ol', { class: 'mini-passos' }, [
      el('li', { texto: 'Gere o valor aqui e copie na hora.' }),
      el('li', { texto: 'No painel da Meta, vá em Webhooks → Instagram e cole a URL de callback ao lado junto com este valor.' }),
      el('li', { texto: 'Assine o campo messages e volte aqui para inscrever cada perfil.' }),
    ]),
    campoForm('cfg-verify', 'Valor próprio (mínimo 12 caracteres, sem espaços)', proprio,
      'Opcional: use se preferir definir o valor você mesmo em vez de deixar o Hub sortear.'),
    el('div', { class: 'acoes-cartao' }, [gerar, salvarProprio]),
  ]);
}

function cardConexoes(dados) {
  const corpo = [];
  if (!dados.conexoes.length) {
    corpo.push(vazio('Nenhuma conexão ainda', 'Cada empresa autoriza o próprio perfil na tela Perfis do Instagram. O token fica cifrado e separado por empresa.'));
  } else {
    const linhas = dados.conexoes.map(conexao => el('tr', {}, [
      el('td', {}, [el('strong', { texto: conexao.empresa }), el('p', { class: 'ajuda', texto: `Portfólio ${conexao.portfolio}` })]),
      el('td', {}, conexao.contas.length
        ? conexao.contas.map(conta => el('p', {}, [
            el('span', { texto: conta.username ? `@${conta.username}` : conta.ig_user_id }),
            ' ',
            el('span', { class: `selo ${classeDoEstado(conta.status)}`, texto: conta.status_rotulo }),
          ]))
        : [el('span', { class: 'ajuda', texto: 'Nenhum perfil confirmado' })]),
      el('td', { texto: conexao.origem }),
      el('td', { texto: typeof conexao.validade === 'string' ? conexao.validade : quando(conexao.validade) }),
      el('td', { texto: quando(conexao.validado_em) }),
      el('td', {}, [
        el('span', { class: `selo ${conexao.status === 'autorizado' ? 'ok' : 'ruim'}`, texto: conexao.status === 'autorizado' ? 'Autorizada' : 'Reconexão necessária' }),
        conexao.pode_reconectar ? el('button', { class: 'botao pequeno', type: 'button', onclick: () => irPara('/perfis') }, 'Abrir') : null,
      ]),
    ]));
    corpo.push(el('div', { class: 'rola' }, [el('table', { class: 'tabela-conexoes' }, [
      el('thead', {}, [el('tr', {}, ['Empresa', 'Contas associadas', 'Origem', 'Validade', 'Última validação', 'Situação'].map(titulo => el('th', { texto: titulo })))]),
      el('tbody', {}, linhas),
    ])]));
  }

  // Token de teste: só no ambiente de teste e só para a plataforma.
  if (dados.ambiente === 'teste' && dados.pode_editar_app) {
    const empresa = el('select', { id: 'cfg-token-empresa' });
    for (const item of (estado.sessao?.empresas || [])) {
      empresa.appendChild(el('option', { value: String(item.id), texto: item.nome }));
    }
    const token = el('input', { type: 'password', id: 'cfg-token-teste', autocomplete: 'new-password', maxlength: '2048', placeholder: 'Token de teste da Meta' });
    const validar = el('button', { class: 'botao pequeno', type: 'button' }, 'Validar e associar');
    validar.addEventListener('click', async () => {
      if (!token.value.trim()) { mostrarErro('Cole o token de teste.'); return; }
      validar.disabled = true;
      try {
        const resposta = await api('/api/configuracoes/token-teste', {
          metodo: 'POST', corpo: { empresa_id: Number(empresa.value), token: token.value },
        });
        token.value = '';
        mostrarErro('');
        await carregarConfiguracoes();
        avisar(resposta.aviso, 'ok');
      } catch (falha) { mostrarErro(falha.message); }
      finally { validar.disabled = false; }
    });
    corpo.push(
      el('h3', { style: 'margin-top:18px', texto: 'Token de teste' }),
      el('p', { class: 'ajuda', texto: 'Só no ambiente de teste. O token é validado na Meta antes de ser associado e nunca substitui uma autorização criada por login.' }),
      el('div', { class: 'form-grade' }, [
        campoForm('cfg-token-empresa', 'Empresa', empresa),
        campoForm('cfg-token-teste', 'Token', token),
      ]),
      el('div', { class: 'acoes-cartao' }, [validar]),
    );
  }

  return el('article', { class: 'cartao col-12' }, [
    el('div', { class: 'cabecalho-cartao' }, [
      el('h2', { texto: 'Conexões e tokens' }),
    ]),
    el('p', { class: 'ajuda', texto: 'Uma autorização por portfólio da Meta, por empresa. O token é decifrado só na hora de usar e nunca sai do servidor.' }),
    ...corpo,
  ]);
}

// ──────────────────────────────────────────────
// Anúncios
// ──────────────────────────────────────────────
const anuncios = { dias: 30, conta: 0, agrupar: 'anuncio', dados: null, espera: null, campanhas: null, abertas: new Set() };
const inteiro = valor => Number(valor || 0).toLocaleString('pt-BR');
const parte = (valor, de) => (de ? `${(valor / de * 100).toLocaleString('pt-BR', { maximumFractionDigits: valor / de < 0.1 ? 1 : 0 })}%` : '');
const plural = (n, um, varios) => `${inteiro(n)} ${n === 1 ? um : varios}`;

function dinheiroDe(moeda) {
  const formato = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: moeda || 'BRL' });
  return centavos => (centavos === null || centavos === undefined ? '—' : formato.format(centavos / 100));
}

const SITUACAO_ANUNCIO = {
  ACTIVE: ['ok', 'No ar'], PAUSED: ['neutro', 'Pausado'], ADSET_PAUSED: ['neutro', 'Pausado'], CAMPAIGN_PAUSED: ['neutro', 'Pausado'], ARCHIVED: ['neutro', 'Encerrado'], DELETED: ['neutro', 'Encerrado'],
  PENDING_REVIEW: ['atencao', 'Em análise'], IN_PROCESS: ['atencao', 'Em análise'], PREAPPROVED: ['atencao', 'Em análise'], DISAPPROVED: ['ruim', 'Reprovado'], WITH_ISSUES: ['ruim', 'Com problema'], PENDING_BILLING_INFO: ['ruim', 'Falta pagamento'],
};

async function carregarAnuncios({ silencioso = false } = {}) {
  clearTimeout(anuncios.espera);
  const area = $('#ad-conteudo');
  if (!silencioso) area.replaceChildren(el('p', { class: 'carregando-linha', texto: 'Carregando anúncios…' }));
  try {
    const dados = await api(`/api/anuncios?dias=${anuncios.dias}${anuncios.conta ? `&conta=${anuncios.conta}` : ''}`);
    if (estado.aba !== '/anuncios') return;
    // Nada mudou: não redesenha, para a página não pular.
    if (!silencioso || JSON.stringify(dados) !== JSON.stringify(anuncios.dados)) { anuncios.dados = dados; desenharAnuncios(); }
    if (!silencioso && dados.conta_id) carregarCampanhas(dados.conta_id);
    // A Meta está sendo lida por fora: a tela confere de novo sozinha.
    if (dados.lendo) anuncios.espera = setTimeout(() => carregarAnuncios({ silencioso: true }), 6_000);
  } catch (falha) {
    if (!silencioso) { area.replaceChildren(); mostrarErro(falha.message); }
  }
}

function desenharAnuncios() {
  const d = anuncios.dados;
  const conta = d.contas.find(c => c.id === d.conta_id);
  const veioAlguem = d.direct.chegaram + d.whatsapp.chegaram > 0;
  $('#ad-apoio').textContent = !conta ? 'Gasto, cliques e as conversas que vieram de cada anúncio.'
    : d.lendo ? 'Buscando os números na Meta. A tela se atualiza sozinha.'
      : conta.atualizado_em ? `Números da Meta lidos em ${quando(conta.atualizado_em)}` : 'Ainda sem números desta conta.';
  trocarFilhos($('#ad-acoes'), [
    conta && !conta.reconectar ? el('button', { type: 'button', class: 'botao', disabled: d.lendo, onclick: lerAnunciosAgora }, d.lendo ? 'Lendo…' : 'Atualizar números') : null,
    d.pode.conectar && (!conta || conta.reconectar) ? el('button', { type: 'button', class: 'botao primario', disabled: !d.pronto, onclick: conectarAnuncios }, conta ? 'Reconectar' : 'Conectar anúncios') : null,
  ]);
  trocarFilhos($('#ad-conteudo'), [
    !d.pronto ? el('div', { class: 'banner aviso', style: 'margin:0', texto: 'Falta cadastrar em Configurações o ID da configuração de login dos anúncios.' }) : null,
    conta?.reconectar ? el('div', { class: 'banner aviso', style: 'margin:0', texto: 'A Meta deixou de aceitar esta autorização. Toque em Reconectar para voltar a atualizar.' }) : null,
    conta?.erro && !conta.reconectar ? el('div', { class: 'banner erro', style: 'margin:0', texto: `A última leitura falhou: ${conta.erro}` }) : null,
    d.escolher.length ? escolherContas(d.escolher) : d.pode.conectar && (conta?.reconectar || (d.autorizado && !conta)) ? informarConta() : null,
    conta && !conta.reconectar && d.pode.conectar && anuncios.trocarChave ? trocarChave() : null,
    conta ? cartaoDeCampanhas(conta) : null,
    conta || veioAlguem ? filtrosDeAnuncio(d) : null,
    conta ? numerosDeAnuncio(d, conta) : null,
    conta || veioAlguem ? caminhoDaPessoa(d, Boolean(conta)) : null,
    conta ? el('div', { class: 'ad-duas' }, [
      cartaoDeBarras('Onde tocaram no link', 'Toques por lugar em que o anúncio apareceu.', d.locais.filter(l => l.cliques_link).slice(0, 8).map(l => ({ nome: l.nome, valor: l.cliques_link, nota: parte(l.cliques_link, d.total.cliques_link) }))),
      cartaoDeBarras('O que fizeram no anúncio', 'A mesma pessoa pode ter feito mais de uma coisa.', d.acoes.slice().sort((x, y) => y.total - x.total).map(a => ({ nome: a.nome, valor: a.total }))),
    ]) : null,
    conta ? gastoPorDia(d, conta) : null,
    conta ? tabelaDeAnuncios(d, conta) : null,
    veioAlguem ? conversasDeAnuncio(d) : null,
    conta ? el('p', { class: 'dica' }, [`${conta.nome}, conta ${conta.conta_id}. `, d.pode.conectar && !anuncios.trocarChave && el('button', { type: 'button', class: 'link-perigo', style: 'color:inherit;margin-right:12px', onclick: () => { anuncios.trocarChave = true; desenharAnuncios(); $('#ad-chave')?.focus(); } }, 'Trocar a chave'), d.pode.conectar && el('button', { type: 'button', class: 'link-perigo', onclick: () => desligarAnuncios(conta) }, 'Desligar esta conta')])
      : d.escolher.length || d.autorizado || veioAlguem ? null
        : el('div', { class: 'cartao' }, vazio('Nenhuma conta de anúncios ligada', 'Toque em Conectar anúncios. Nada muda na Meta sem você confirmar aqui.', GLIFOS.anuncios)),
  ]);
}

function filtrosDeAnuncio(d) {
  const contas = el('select', { 'aria-label': 'Conta de anúncios', onchange: evento => { anuncios.conta = Number(evento.target.value); carregarAnuncios(); } },
    d.contas.map(c => el('option', { value: String(c.id), selected: c.id === d.conta_id, texto: c.nome })));
  return el('div', { class: 'ad-filtros' }, [
    alternar('Período', [[7, '7 dias'], [30, '30 dias'], [90, '90 dias']], anuncios.dias, dias => { anuncios.dias = dias; carregarAnuncios(); }),
    d.contas.length > 1 ? contas : null,
  ]);
}

function alternar(rotulo, opcoes, atual, aoTrocar) {
  return el('div', { class: 'filtro-perfis', role: 'group', 'aria-label': rotulo }, opcoes.map(([valor, nome]) =>
    el('button', { type: 'button', 'aria-pressed': String(valor === atual), onclick: () => aoTrocar(valor) }, nome)));
}

function numerosDeAnuncio(d, conta) {
  const dinheiro = dinheiroDe(conta.moeda), t = d.total, m = d.melhor;
  const cartoes = [
    ['Gasto', dinheiro(t.gasto), plural(d.anuncios.length, 'anúncio no período', 'anúncios no período')],
    ['Toques no link', inteiro(t.cliques_link), t.cliques_link ? `${dinheiro(Math.round(t.gasto / t.cliques_link))} por toque` : 'Nenhum no período'],
    ['Conversas iniciadas', inteiro(t.conversas), t.conversas ? `${dinheiro(Math.round(t.gasto / t.conversas))} por conversa` : 'Nenhuma no período'],
  ];
  return el('div', { class: 'estatisticas' }, [
    ...cartoes.map(([rotulo, valor, nota]) => el('article', { class: 'cartao estatistica' }, [el('span', { class: 'rotulo', texto: rotulo }), el('span', { class: 'numero', texto: valor }), el('span', { class: 'nota', texto: nota })])),
    el('article', { class: 'cartao estatistica ok' }, [
      el('span', { class: 'rotulo', texto: 'Melhor anúncio' }),
      el('span', { class: 'numero nome-melhor', texto: m ? m.nome : 'Ainda não dá para dizer', title: m?.nome }),
      el('span', { class: m ? 'nota' : 'dica', texto: m ? `${dinheiro(m.valor)} por ${m.por === 'conversas' ? 'conversa' : 'toque'}, o menor custo` : 'Precisa de 3 conversas ou 20 toques' }),
    ]),
  ]);
}

function caminhoDaPessoa(d, temConta) {
  const passo = (nome, valor, de) => el('li', {}, [el('span', { class: 'nome', texto: nome }), el('strong', { texto: inteiro(valor) }), el('span', { class: 'parte', texto: de === undefined ? '' : parte(valor, de) })]);
  const coluna = (titulo, nota, passos) => el('section', { class: 'caminho' }, [el('h3', { texto: titulo }), el('ol', {}, passos), el('p', { class: 'dica', texto: nota })]);
  const t = d.total, i = d.direct, w = d.whatsapp;
  return el('article', { class: 'cartao' }, [
    el('h2', { texto: 'Até onde a pessoa chegou' }),
    el('div', { class: 'caminhos' }, [
      temConta ? coluna('No anúncio', 'Contado pela Meta. A porcentagem é sobre a etapa de cima.', [
        passo('Vezes que apareceu', t.impressoes), passo('Tocaram no link', t.cliques_link, t.impressoes), passo('Começaram conversa', t.conversas, t.cliques_link),
      ]) : null,
      coluna('No Direct do Instagram', 'Contado pelo Hub, sobre quem chegou.', [
        passo('Chegaram', i.chegaram), passo('Receberam resposta', i.respondidas, i.chegaram), passo('Continuaram a conversa', i.continuaram, i.chegaram),
      ]),
      coluna('No WhatsApp', 'Contado pelo CRM, sobre quem chegou.', [
        passo('Chegaram', w.chegaram), passo('Receberam resposta', w.respondidas, w.chegaram), passo('Continuaram a conversa', w.continuaram, w.chegaram),
        passo('Estão nos clientes', w.clientes, w.chegaram), passo('Pagaram', w.fecharam, w.chegaram),
      ]),
    ]),
  ]);
}

function cartaoDeBarras(titulo, nota, itens) {
  const maior = Math.max(1, ...itens.map(i => i.valor));
  return el('article', { class: 'cartao' }, [
    el('h2', { texto: titulo }), el('p', { class: 'dica', texto: nota }),
    itens.length ? el('ul', { class: 'barras' }, itens.map(i => el('li', {}, [
      el('span', { class: 'nome', texto: i.nome }), el('strong', { texto: inteiro(i.valor) }), el('span', { class: 'parte', texto: i.nota || '' }),
      el('span', { class: 'trilho', 'aria-hidden': 'true' }, el('span', { style: `width:${Math.max(1, i.valor / maior * 100)}%` })),
    ]))) : el('p', { class: 'carregando-linha', texto: 'Nada no período.' }),
  ]);
}

function gastoPorDia(d, conta) {
  const dinheiro = dinheiroDe(conta.moeda), maior = Math.max(1, ...d.dias.map(x => x.gasto));
  const data = dia => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
  const leitura = el('p', { class: 'dica', 'aria-live': 'off', texto: 'Passe o mouse ou toque numa barra para ver o dia.' });
  const mostrar = x => () => { leitura.textContent = `${data(x.dia)}: ${dinheiro(x.gasto)}`; };
  return el('article', { class: 'cartao' }, [
    el('div', { class: 'cabecalho-cartao' }, [el('h2', { texto: 'Gasto por dia' }), leitura]),
    el('div', { class: 'colunas', role: 'img', 'aria-label': `Gasto por dia, de ${data(d.periodo.desde)} a ${data(d.periodo.ate)}. Maior dia: ${dinheiro(maior === 1 ? 0 : maior)}.` },
      d.dias.map(x => el('span', { onpointerenter: mostrar(x), onclick: mostrar(x) }, el('i', { style: `height:${x.gasto ? Math.max(2, x.gasto / maior * 100) : 0}%` })))),
    el('div', { class: 'colunas-datas dica' }, [el('span', { texto: data(d.periodo.desde) }), el('span', { texto: `Maior dia: ${dinheiro(maior === 1 ? 0 : maior)}` }), el('span', { texto: data(d.periodo.ate) })]),
  ]);
}

function porCampanha(lista) {
  const grupos = new Map();
  for (const a of lista) {
    const g = grupos.get(a.campanha_id || a.campanha) || { nome: a.campanha, quantos: 0, situacao: '', gasto: 0, impressoes: 0, cliques_link: 0, conversas: 0 };
    for (const campo of ['gasto', 'impressoes', 'cliques_link', 'conversas']) g[campo] += a[campo];
    g.quantos += 1;
    if (!g.situacao || a.situacao === 'ACTIVE') g.situacao = a.situacao;
    grupos.set(a.campanha_id || a.campanha, g);
  }
  return [...grupos.values()].map(g => ({ ...g, custo_conversa: g.conversas ? Math.round(g.gasto / g.conversas) : null, custo_clique: g.cliques_link ? Math.round(g.gasto / g.cliques_link) : null }))
    .sort((a, b) => b.gasto - a.gasto);
}

function tabelaDeAnuncios(d, conta) {
  const dinheiro = dinheiroDe(conta.moeda), porAnuncio = anuncios.agrupar === 'anuncio';
  const linhas = porAnuncio ? d.anuncios : porCampanha(d.anuncios);
  const miniatura = a => {
    const no = el('span', { class: 'ad-foto', 'aria-hidden': 'true', html: GLIFOS.anuncios });
    if (a.miniatura) { const foto = el('img', { src: a.miniatura, alt: '', loading: 'lazy' }); foto.addEventListener('error', () => foto.remove()); no.appendChild(foto); }
    return no;
  };
  return el('article', { class: 'cartao' }, [
    el('div', { class: 'cabecalho-cartao' }, [
      el('h2', { texto: porAnuncio ? 'Anúncios' : 'Campanhas' }),
      alternar('Ver por', [['anuncio', 'Anúncios'], ['campanha', 'Campanhas']], anuncios.agrupar, valor => { anuncios.agrupar = valor; desenharAnuncios(); }),
    ]),
    el('p', { class: 'dica', texto: porAnuncio ? (d.total.conversas ? 'Do menor custo por conversa para o maior.' : 'Do menor custo por toque para o maior.') : 'Da que mais gastou para a que menos gastou.' }),
    !linhas.length ? el('p', { class: 'carregando-linha', texto: 'Nenhum anúncio rodou no período.' })
      : el('div', { class: 'rola', tabindex: '0', role: 'region', 'aria-label': 'Tabela de anúncios' }, el('table', { class: 'tabela-anuncios' }, [
        el('thead', {}, el('tr', {}, [porAnuncio ? 'Anúncio' : 'Campanha', 'Situação', 'Gasto', 'Apareceu', 'Toques', 'Por toque', 'Conversas', 'Por conversa'].map(t => el('th', { scope: 'col', texto: t })))),
        el('tbody', {}, linhas.map(a => {
          const [tom, nome] = SITUACAO_ANUNCIO[a.situacao] || ['neutro', 'Sem informação'];
          return el('tr', {}, [
            el('th', { scope: 'row' }, el('div', { class: 'ad-nome' }, [
              porAnuncio ? miniatura(a) : null,
              el('div', {}, [
                a.link ? el('a', { href: a.link, target: '_blank', rel: 'noopener noreferrer', texto: a.nome, title: 'Ver o anúncio' }) : el('span', { texto: a.nome }),
                el('small', { texto: porAnuncio ? a.campanha : plural(a.quantos, 'anúncio', 'anúncios') }),
              ]),
              porAnuncio && d.melhor?.ad_id === a.ad_id ? el('span', { class: 'selo ok', texto: 'Melhor' }) : null,
            ])),
            el('td', {}, el('span', { class: `selo ${tom}`, texto: nome })),
            ...[dinheiro(a.gasto), inteiro(a.impressoes), inteiro(a.cliques_link), dinheiro(a.custo_clique), inteiro(a.conversas), dinheiro(a.custo_conversa)].map(t => el('td', { texto: t })),
          ]);
        })),
      ])),
  ]);
}

/** Direct abre aqui; WhatsApp fica no CRM, e para cá vem só a contagem. */
function conversasDeAnuncio(d) {
  const ETAPA = { chegou: ['atencao', 'Sem resposta'], respondida: ['info', 'Respondida'], continuou: ['ok', 'Continuou'] };
  return el('div', { class: 'ad-duas' }, [
    el('article', { class: 'cartao' }, [
      el('h2', { texto: 'Direct: quem veio de anúncio' }),
      el('p', { class: 'dica', texto: d.direct.chegaram > d.direct.conversas.length ? `As ${d.direct.conversas.length} mais recentes de ${inteiro(d.direct.chegaram)}. Toque para abrir a conversa.` : 'Toque para abrir a conversa.' }),
      d.direct.conversas.length ? el('div', { class: 'ad-conversas' }, d.direct.conversas.map(c => el('button', { type: 'button', class: 'item-conversa', onclick: () => { irPara('/instagram'); abrirConversa(c.id); } }, [
        avatarDe(c),
        el('span', { class: 'corpo' }, [el('span', { class: 'quem', texto: c.nome }), el('span', { class: 'previa', texto: c.anuncio }), el('span', { class: 'perfil-dela', texto: `${quando(c.chegou_em)}, em @${c.perfil}` })]),
        el('span', { class: `selo ${ETAPA[c.etapa][0]}`, texto: ETAPA[c.etapa][1] }),
      ]))) : el('p', { class: 'carregando-linha', texto: 'Ninguém no período.' }),
    ]),
    el('article', { class: 'cartao' }, [
      el('h2', { texto: 'WhatsApp: quem veio de anúncio' }),
      el('p', { class: 'dica', texto: 'As conversas ficam no CRM, com o anúncio de origem no alto da conversa.' }),
      d.whatsapp.por_anuncio.length ? el('ul', { class: 'ad-whats' }, d.whatsapp.por_anuncio.map(x => el('li', {}, [
        el('span', { class: 'nome', texto: x.nome }), el('strong', { texto: plural(x.chegaram, 'pessoa', 'pessoas') }),
        el('span', { class: 'dica', texto: `${plural(x.respondidas, 'respondida', 'respondidas')}, ${plural(x.clientes, 'já é cliente', 'já são clientes')}, ${plural(x.fecharam, 'pagou', 'pagaram')}` }),
      ]))) : el('p', { class: 'carregando-linha', texto: 'Ninguém no período.' }),
    ]),
  ]);
}

// ── Campanhas: o que está na Meta agora, e as mudanças ──
/** "1.234,56", "1234.56" ou "50" em centavos; null se não for dinheiro. */
function centavosDe(texto) {
  let t = String(texto).replace(/[R$\s]/g, '');
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  return /^\d+(\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 100) : null;
}

async function carregarCampanhas(contaId) {
  const vez = anuncios.vezCampanhas = (anuncios.vezCampanhas || 0) + 1;
  try {
    const dados = await api(`/api/anuncios/campanhas?conta=${contaId}`);
    if (vez !== anuncios.vezCampanhas) return;
    anuncios.campanhas = { conta: contaId, ...dados };
  } catch (falha) {
    if (vez !== anuncios.vezCampanhas) return;
    anuncios.campanhas = { conta: contaId, erro: falha.message };
  }
  const area = $('#ad-campanhas');
  if (area) area.replaceWith(cartaoDeCampanhas(anuncios.dados.contas.find(c => c.id === contaId)));
}

const NOME_DO_TIPO = { campanha: 'a campanha', conjunto: 'o conjunto', anuncio: 'o anúncio' };

function cartaoDeCampanhas(conta) {
  const c = anuncios.campanhas?.conta === conta.id ? anuncios.campanhas : null;
  const dinheiro = dinheiroDe(conta.moeda);
  const linha = (tipo, o) => {
    const [tom, nome] = SITUACAO_ANUNCIO[o.situacao] || ['neutro', o.ligada ? 'Ativa' : 'Pausada'];
    const orcamento = o.orcamento ? `${dinheiro(o.orcamento.centavos)} ${o.orcamento.tipo === 'diario' ? 'por dia' : 'no total'}` : '';
    return el('div', { class: `camp-linha camp-${tipo}` }, [
      el('div', { class: 'camp-nome' }, [el('strong', { texto: o.nome }), el('small', { texto: orcamento || { campanha: 'Orçamento nos conjuntos', conjunto: 'Orçamento na campanha', anuncio: 'Anúncio' }[tipo] })]),
      el('span', { class: `selo ${tom}`, texto: nome }),
      el('div', { class: 'camp-acoes' }, [
        c.pode.orcamento && o.orcamento ? el('button', { type: 'button', class: 'botao pequeno', 'aria-label': `Mudar o orçamento de ${o.nome}`, onclick: () => pedirOrcamento(conta, tipo, o) }, 'Orçamento') : null,
        c.pode.pausar ? el('button', { type: 'button', class: 'botao pequeno', 'aria-label': `${o.ligada ? 'Pausar' : 'Ativar'} ${o.nome}`, onclick: () => pedirLigar(conta, tipo, o) }, o.ligada ? 'Pausar' : 'Ativar') : null,
      ]),
    ]);
  };
  return el('article', { class: 'cartao', id: 'ad-campanhas' }, [
    el('div', { class: 'cabecalho-cartao' }, [
      el('h2', { texto: 'Suas campanhas agora' }),
      el('a', { class: 'dica', target: '_blank', rel: 'noopener noreferrer', href: `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${encodeURIComponent(conta.conta_id)}`, texto: 'Abrir o Gerenciador' }),
    ]),
    !c ? el('p', { class: 'carregando-linha', texto: 'Buscando na Meta…' })
      : c.erro ? el('p', { class: 'erro', texto: c.erro })
        : !c.campanhas.length ? el('p', { class: 'carregando-linha', texto: 'Nenhuma campanha ainda. Peça para a Manitinha criar, ou crie no Gerenciador de Anúncios, e ela aparece aqui.' })
          : el('div', { class: 'camp-lista' }, c.campanhas.map(k => el('details', { class: 'camp', open: anuncios.abertas.has(k.id), ontoggle: evento => anuncios.abertas[evento.target.open ? 'add' : 'delete'](k.id) }, [
            el('summary', {}, [el('span', { class: 'camp-seta', 'aria-hidden': 'true' }), el('span', { texto: plural(k.conjuntos.length, 'conjunto', 'conjuntos') })]),
            ...k.conjuntos.flatMap(j => [linha('conjunto', j), ...j.anuncios.map(a => linha('anuncio', a))]),
          ])).flatMap((detalhe, i) => [linha('campanha', c.campanhas[i]), c.campanhas[i].conjuntos.length ? detalhe : null])),
  ]);
}

/** Janela de confirmação. Só fecha sozinha quando a mudança foi confirmada na Meta. */
function abrirConfirmacao({ titulo, corpo, rotulo, perigo, aoConfirmar }) {
  const erro = el('p', { class: 'erro', role: 'alert' });
  const sim = el('button', { type: 'submit', class: `botao ${perigo ? 'perigo' : 'primario'}` }, rotulo);
  const nao = el('button', { type: 'button', class: 'botao' }, 'Cancelar');
  const caixa = el('dialog', { class: 'janela', 'aria-labelledby': 'janela-titulo' }, el('form', {}, [
    el('h2', { id: 'janela-titulo', texto: titulo }), ...corpo, erro, el('div', { class: 'janela-acoes' }, [nao, sim]),
  ]));
  let enviando = false;
  nao.addEventListener('click', () => caixa.close());
  caixa.addEventListener('cancel', evento => { if (enviando) evento.preventDefault(); });
  caixa.addEventListener('close', () => caixa.remove());
  caixa.querySelector('form').addEventListener('submit', async evento => {
    evento.preventDefault();
    if (enviando) return;
    enviando = true; sim.disabled = nao.disabled = true; sim.textContent = 'Enviando à Meta…'; erro.textContent = '';
    try { await aoConfirmar(); caixa.close(); } catch (falha) { erro.textContent = falha.message; } finally { enviando = false; sim.disabled = nao.disabled = false; sim.textContent = rotulo; }
  });
  document.body.appendChild(caixa);
  caixa.showModal();
}

async function mandarMudanca(conta, tipo, o, corpo, aviso) {
  try {
    await api('/api/anuncios/campanhas', { metodo: 'PUT', corpo: { conta_id: conta.id, tipo, id: o.id, ...corpo } });
    avisar(aviso, 'ok');
  } finally { carregarCampanhas(conta.id); } // deu certo ou não, a tela volta a mostrar o que está na Meta
}

function pedirLigar(conta, tipo, o) {
  const ligar = !o.ligada, dinheiro = dinheiroDe(conta.moeda);
  const gasto = o.orcamento ? ` O orçamento é de ${dinheiro(o.orcamento.centavos)} ${o.orcamento.tipo === 'diario' ? 'por dia' : 'no total'}.` : '';
  abrirConfirmacao({
    titulo: `${ligar ? 'Ativar' : 'Pausar'} ${NOME_DO_TIPO[tipo]}?`, rotulo: ligar ? 'Ativar' : 'Pausar',
    corpo: [el('p', { class: 'janela-alvo', texto: o.nome }), el('p', { class: 'apoio', texto: ligar
      ? `A Meta pode começar a mostrar e a cobrar, se o resto também estiver ativo.${gasto}`
      : 'Deixa de aparecer e de gastar. O que já foi gasto continua sendo cobrado.' })],
    aoConfirmar: () => mandarMudanca(conta, tipo, o, { acao: ligar ? 'ativar' : 'pausar', antes: { ligada: o.ligada } }, ligar ? 'Ativado na Meta.' : 'Pausado na Meta.'),
  });
}

function pedirOrcamento(conta, tipo, o) {
  const dinheiro = dinheiroDe(conta.moeda), diario = o.orcamento.tipo === 'diario', atual = o.orcamento.centavos;
  const campo = el('input', { type: 'text', id: 'novo-orcamento', inputmode: 'decimal', autocomplete: 'off', maxlength: '14', required: true, placeholder: (atual / 100).toFixed(2).replace('.', ',') });
  const conta7 = el('p', { class: 'apoio', 'aria-live': 'polite' });
  campo.addEventListener('input', () => {
    const novo = centavosDe(campo.value);
    conta7.textContent = novo === null ? '' : [`De ${dinheiro(atual)} para ${dinheiro(novo)}.`,
      novo >= atual * 3 ? `Atenção: é ${(novo / atual).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} vezes o valor de agora.` : '',
      diario ? `Num dia a Meta pode passar desse valor; na semana, o limite é ${dinheiro(novo * 7)}.` : ''].filter(Boolean).join(' ');
  });
  abrirConfirmacao({
    titulo: `Mudar o orçamento d${NOME_DO_TIPO[tipo]}`, rotulo: 'Mudar orçamento',
    corpo: [
      el('p', { class: 'janela-alvo', texto: o.nome }), el('p', { class: 'apoio', texto: `Agora: ${dinheiro(atual)} ${diario ? 'por dia' : 'no total'}.` }),
      el('label', { for: 'novo-orcamento', texto: diario ? 'Novo valor por dia' : 'Novo valor total' }), campo, conta7,
    ],
    aoConfirmar: async () => {
      const centavos = centavosDe(campo.value);
      if (centavos === null) throw new Error('Escreva o valor assim: 50 ou 50,00.');
      if (centavos === atual) throw new Error('Esse já é o valor de agora.');
      await mandarMudanca(conta, tipo, o, { acao: 'orcamento', centavos, antes: o.orcamento }, `Orçamento mudado na Meta para ${dinheiro(centavos)}.`);
    },
  });
}

/** Chave nova para a mesma conta. A conta e os números continuam como estão. */
function trocarChave() {
  return el('article', { class: 'cartao destaque-cartao', style: 'margin:0' }, [
    el('h2', { texto: 'Trocar a chave de anúncios' }),
    el('p', { class: 'apoio', texto: 'Cole a chave nova, gerada em Usuários do sistema. Ela substitui a de agora, é guardada cifrada e não aparece de novo.' }),
    formularioDaChave(() => { anuncios.trocarChave = false; avisar('Chave trocada. A conta continua ligada.', 'ok'); }),
  ]);
}

function formularioDaChave(pronto) {
  const chave = el('input', { type: 'password', id: 'ad-chave', autocomplete: 'new-password', maxlength: '2000', required: true });
  const guardar = el('button', { type: 'submit', class: 'botao primario' }, 'Guardar chave');
  const daChave = el('form', {}, [el('label', { for: 'ad-chave', texto: 'Chave do usuário do sistema' }), chave, el('div', { class: 'acoes-cartao' }, [guardar])]);
  daChave.addEventListener('submit', async evento => {
    evento.preventDefault();
    guardar.disabled = true;
    try {
      pronto(await api('/api/anuncios', { metodo: 'POST', corpo: { chave: chave.value } }));
      carregarAnuncios();
    } catch (falha) { mostrarErro(falha.message); guardar.disabled = false; }
    chave.value = '';
  });
  return daChave;
}

function informarConta() {
  const campo = el('input', { type: 'text', id: 'ad-numero', inputmode: 'numeric', autocomplete: 'off', maxlength: '24', required: true });
  const ligar = el('button', { type: 'submit', class: 'botao primario' }, 'Ligar conta');
  const formulario = el('form', {}, [el('label', { for: 'ad-numero', texto: 'Número da conta de anúncios' }), campo, ligar]);
  formulario.addEventListener('submit', async evento => {
    evento.preventDefault();
    ligar.disabled = true;
    try {
      await api('/api/anuncios', { metodo: 'POST', corpo: { numero: campo.value } });
      avisar('Conta ligada. Os números dos últimos 90 dias estão sendo lidos.', 'ok');
      carregarAnuncios();
    } catch (falha) { mostrarErro(falha.message); ligar.disabled = false; }
  });
  const daChave = formularioDaChave(r => avisar(r.contas ? 'Chave guardada. Marque abaixo a sua conta.' : 'Chave guardada. Informe o número da conta.', 'ok'));
  return el('article', { class: 'cartao destaque-cartao', style: 'margin:0' }, [
    el('h2', { texto: 'Falta a chave de anúncios' }),
    el('p', { class: 'apoio', texto: 'O login da Meta não entregou a permissão de anúncios. Cole aqui a chave gerada em Usuários do sistema, no portfólio da empresa. Ela é guardada cifrada e não aparece de novo.' }), daChave,
    el('h2', { style: 'margin-top:20px', texto: 'Qual é a sua conta de anúncios?' }),
    el('p', { class: 'apoio', texto: 'O número aparece no Gerenciador de Anúncios, ao lado do nome da conta. Só funciona com a conta que você liberou na tela da Meta.' }), formulario,
  ]);
}

function escolherContas(contas) {
  const lista = el('div', { class: 'escolhas' }, contas.map(c => el('div', { class: 'escolha' }, [
    el('input', { type: 'checkbox', id: `conta-ad-${c.id}`, value: c.id }),
    el('label', { for: `conta-ad-${c.id}`, texto: `${c.nome || 'Conta sem nome'} (${c.id})` }),
  ])));
  const ligar = el('button', { type: 'button', class: 'botao primario' }, 'Ligar contas marcadas');
  ligar.addEventListener('click', async () => {
    const marcadas = [...lista.querySelectorAll('input:checked')].map(i => i.value);
    if (!marcadas.length) { avisar('Marque pelo menos uma conta.', 'aviso'); return; }
    ligar.disabled = true;
    try {
      await api('/api/anuncios', { metodo: 'POST', corpo: { contas: marcadas } });
      avisar('Conta ligada. Os números dos últimos 90 dias estão sendo lidos.', 'ok');
      carregarAnuncios();
    } catch (falha) { mostrarErro(falha.message); ligar.disabled = false; }
  });
  return el('article', { class: 'cartao destaque-cartao', style: 'margin:0' }, [
    el('h2', { texto: 'Quais contas de anúncios são desta empresa?' }),
    el('p', { class: 'apoio', texto: 'Marque só as que pertencem a ela. Nada é ligado sozinho.' }), lista, ligar,
  ]);
}

async function conectarAnuncios() {
  try {
    const dados = await api('/api/integracoes/instagram/iniciar', { metodo: 'POST', corpo: { aplicativo: 'anuncios', retorno: '/anuncios' } });
    window.location.assign(dados.url);
  } catch (falha) { mostrarErro(falha.message); }
}

async function lerAnunciosAgora() {
  avisar('');
  mostrarErro('');
  try {
    await comEspera($('#ad-acoes'), () => api('/api/anuncios', { metodo: 'PUT', corpo: { conta_id: anuncios.dados.conta_id } }));
  } catch (falha) { mostrarErro(falha.message); }
  carregarAnuncios({ silencioso: true });
}

async function desligarAnuncios(conta) {
  if (!confirm(`Desligar ${conta.nome}? Os números dela somem do Hub. Na Meta nada muda.`)) return;
  try {
    await api('/api/anuncios', { metodo: 'DELETE', corpo: { conta_id: conta.id } });
    anuncios.conta = 0;
    avisar('Conta desligada.', 'ok');
    carregarAnuncios();
  } catch (falha) { mostrarErro(falha.message); }
}

// ──────────────────────────────────────────────
// Empresas e integrações (administrador da plataforma)
// ──────────────────────────────────────────────
/** Caixa que mostra um segredo UMA vez, com botão de copiar. */
function caixaDeSegredo(titulo, valor, aviso) {
  const campo = el('input', { type: 'text', readonly: true, value: valor, class: 'segredo-unico' });
  const copiar = el('button', { class: 'botao pequeno', type: 'button' }, 'Copiar');
  copiar.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(valor);
      copiar.textContent = 'Copiado';
      setTimeout(() => { copiar.textContent = 'Copiar'; }, 1600);
    } catch { campo.select(); copiar.textContent = 'Selecionado'; }
  });
  return el('div', { class: 'valor-unico' }, [
    el('strong', { texto: titulo }),
    el('div', { class: 'campo-copia', style: 'margin-top:8px' }, [campo, copiar]),
    el('p', { class: 'ajuda', style: 'margin-top:8px', texto: aviso }),
  ]);
}

async function carregarEmpresas() {
  const area = $('#empresas-lista');
  area.replaceChildren(el('p', { class: 'carregando-linha', texto: 'Carregando empresas…' }));
  try {
    const dados = await comEspera(area, () => api('/api/plataforma/empresas'));
    area.replaceChildren();
    if (!dados.empresas.length) {
      area.appendChild(vazio('Nenhuma empresa ainda', 'Cadastre a primeira empresa para registrar o CRM dela.', GLIFOS.predio));
      return;
    }
    for (const empresa of dados.empresas) area.appendChild(cardEmpresa(empresa, dados.ambiente, dados.recursos));
  } catch (falha) {
    area.replaceChildren();
    mostrarErro(falha.message);
  }
}

/** Interruptores do que a empresa cliente pode usar. O servidor confere de novo a cada chamada dela. */
function interruptores(empresa, recursos) {
  const caixa = el('div', { class: 'interruptores' });
  const desenhar = () => caixa.replaceChildren(...recursos.map(r => {
    const preso = Boolean(r.precisa) && !empresa.recursos[r.precisa];
    const botao = el('button', { type: 'button', role: 'switch', class: 'interruptor', 'aria-checked': String(empresa.recursos[r.chave]), disabled: preso, 'aria-label': `${r.nome}, ${empresa.nome}` }, el('span', { 'aria-hidden': 'true' }));
    botao.addEventListener('click', async () => {
      botao.disabled = true;
      try {
        ({ recursos: empresa.recursos } = await api('/api/plataforma/empresas', { metodo: 'PATCH', corpo: { id: empresa.id, recurso: r.chave, ligado: !empresa.recursos[r.chave] } }));
      } catch (falha) { mostrarErro(falha.message); }
      desenhar();
    });
    return el('div', { class: 'interruptor-linha' }, [
      el('div', {}, [el('strong', { texto: r.nome }), el('small', { texto: preso ? `Ligue antes: ${recursos.find(x => x.chave === r.precisa).nome}` : r.grupo })]), botao,
    ]);
  }));
  desenhar();
  return caixa;
}

function cardEmpresa(empresa, ambiente, recursos) {
  const encaminha = empresa.retencao_mensagens === 'encaminhar';
  const corpo = el('div', { class: 'empresa-corpo' });

  corpo.appendChild(el('h3', { texto: 'O que esta empresa pode usar' }));
  corpo.appendChild(empresa.interna ? el('p', { class: 'ajuda', texto: 'É a sua empresa: tudo liberado.' }) : interruptores(empresa, recursos));

  // Perfis conectados desta empresa.
  corpo.appendChild(el('h3', { style: 'margin-top:18px', texto: 'Perfis do Instagram' }));
  corpo.appendChild(empresa.perfis.length
    ? el('div', { class: 'chips-perfis' }, empresa.perfis.map(perfil => el('span', { class: 'chip' }, [
        el('strong', { texto: perfil.username ? `@${perfil.username}` : perfil.ig_user_id }),
        el('span', { class: `selo ${classeDoEstado(perfil.status)}`, texto: perfil.status_rotulo }),
        el('span', { class: `selo ${perfil.webhook === 'assinado' ? 'ok' : 'atencao'}`, texto: perfil.webhook === 'assinado' ? 'webhook' : 'webhook pendente' }),
        el('span', { class: 'selo neutro', texto: perfil.origem_fluxo === 'crm' ? 'via CRM' : 'via painel' }),
      ])))
    : el('p', { class: 'ajuda', texto: 'Nenhum perfil conectado ainda. O gestor conecta a partir do CRM da empresa.' }));

  // Instalações de CRM.
  corpo.appendChild(el('h3', { style: 'margin-top:18px', texto: 'Instalações de CRM' }));
  if (empresa.instalacoes.length) {
    corpo.appendChild(el('div', { class: 'rola' }, [
      el('table', { class: 'tabela-conexoes' }, [
        el('thead', {}, [el('tr', {}, ['Instalação', 'Ambiente', 'Credencial', 'Retorno', 'Última chamada', 'Situação', 'Ações']
          .map(titulo => el('th', { texto: titulo })))]),
        el('tbody', {}, empresa.instalacoes.map(instalacao => linhaInstalacao(empresa, instalacao, ambiente))),
      ]),
    ]));
  } else {
    corpo.appendChild(el('p', { class: 'ajuda', texto: 'Nenhuma instalação. Registre o CRM desta empresa para liberar a conexão.' }));
  }

  const novaInstalacao = el('button', { class: 'botao pequeno', type: 'button' }, '+ Nova instalação');
  const areaForm = el('div');
  novaInstalacao.addEventListener('click', () => {
    areaForm.replaceChildren(formInstalacao(empresa, ambiente, () => areaForm.replaceChildren()));
  });
  corpo.appendChild(el('div', { class: 'acoes-cartao' }, [novaInstalacao]));
  corpo.appendChild(areaForm);

  return el('article', { class: 'cartao empresa-cartao' }, [
    el('div', { class: 'cabecalho-cartao' }, [
      el('h2', { texto: empresa.nome }),
      el('span', { class: `selo ${empresa.status === 'ativa' ? 'ok' : 'ruim'}`, texto: empresa.status === 'ativa' ? 'Ativa' : 'Inativa' }),
      el('span', {
        class: `selo ${encaminha ? 'info' : 'neutro'}`,
        texto: encaminha ? 'Histórico no CRM' : 'Histórico no Hub',
        title: encaminha
          ? 'O Hub processa e encaminha; o texto das mensagens fica no banco do CRM desta empresa.'
          : 'O Hub guarda o histórico desta empresa, porque ela usa o painel do Hub como CRM.',
      }),
    ]),
    el('p', { class: 'ajuda', texto: `Identificador ${empresa.slug} · ${empresa.conversas} conversas · última atividade ${quando(empresa.ultima_atividade_em)}` }),
    corpo,
  ]);
}

function linhaInstalacao(empresa, instalacao, ambiente) {
  const saida = el('td', { colspan: '7' });
  const acoes = el('div', { class: 'acoes' });

  const recarregar = async () => { await carregarEmpresas(); };

  // Revogada é definitivo: não se emite credencial para ela.
  const emitir = instalacao.status === 'revogada' ? null : el('button', { class: 'botao pequeno', type: 'button' },
    instalacao.credencial_emitida ? 'Rotacionar' : 'Emitir credencial');
  if (emitir) {
    emitir.addEventListener('click', async () => {
      if (instalacao.credencial_emitida
        && !window.confirm('Rotacionar invalida a credencial atual na hora. O CRM para de funcionar até você atualizar o cofre dele. Continuar?')) return;
      emitir.disabled = true;
      try {
        const resposta = await api('/api/plataforma/instalacoes', { metodo: 'PATCH', corpo: { id: instalacao.id } });
        saida.replaceChildren(caixaDeSegredo(
          `Credencial de ${instalacao.nome}`, resposta.credencial, resposta.aviso,
        ));
        avisar('Credencial emitida. Copie agora — ela não aparece de novo.', 'ok');
      } catch (falha) { mostrarErro(falha.message); }
      finally { emitir.disabled = false; }
    });
    acoes.appendChild(emitir);
  }

  if (instalacao.status !== 'revogada') {
    const alternar = el('button', { class: 'botao pequeno', type: 'button' },
      instalacao.status === 'suspensa' ? 'Reativar' : 'Suspender');
    alternar.addEventListener('click', async () => {
      try {
        await api('/api/plataforma/instalacoes', {
          metodo: 'PUT',
          corpo: {
            id: instalacao.id, nome: instalacao.nome, retorno_url: instalacao.retorno_url,
            status: instalacao.status === 'suspensa' ? 'ativa' : 'suspensa',
            retencao_eventos_dias: instalacao.retencao_eventos_dias,
          },
        });
        await recarregar();
      } catch (falha) { mostrarErro(falha.message); }
    });
    acoes.appendChild(alternar);

    const revogar = el('button', { class: 'botao pequeno perigo', type: 'button' }, 'Revogar');
    revogar.addEventListener('click', async () => {
      if (!window.confirm(`Revogar a instalação "${instalacao.nome}"? As chamadas e os eventos dela param na hora, e não dá para voltar atrás — só criar outra. As outras empresas não são afetadas.`)) return;
      try {
        await api('/api/plataforma/instalacoes', {
          metodo: 'PUT',
          corpo: {
            id: instalacao.id, nome: instalacao.nome, retorno_url: instalacao.retorno_url,
            status: 'revogada', retencao_eventos_dias: instalacao.retencao_eventos_dias,
          },
        });
        avisar('Instalação revogada.', 'aviso');
        await recarregar();
      } catch (falha) { mostrarErro(falha.message); }
    });
    acoes.appendChild(revogar);
  }

  const estadoSelo = { ativa: 'ok', suspensa: 'atencao', revogada: 'ruim' }[instalacao.status] || 'neutro';
  const linha = el('tr', {}, [
    el('td', {}, [el('strong', { texto: instalacao.nome })]),
    el('td', {}, [el('span', { class: `selo ${instalacao.ambiente === ambiente ? 'info' : 'neutro'}`, texto: instalacao.ambiente })]),
    el('td', {}, [
      instalacao.credencial_emitida
        ? el('span', {}, [el('code', { texto: `${instalacao.credencial_prefixo}…` }), el('p', { class: 'ajuda', texto: quando(instalacao.credencial_emitida_em) })])
        : el('span', { class: 'selo ruim', texto: 'Não emitida' }),
    ]),
    el('td', {}, [el('code', { texto: instalacao.retorno_url || '—' })]),
    el('td', { texto: quando(instalacao.ultima_chamada_em) }),
    el('td', {}, [el('span', { class: `selo ${estadoSelo}`, texto: instalacao.status })]),
    el('td', {}, [acoes]),
  ]);

  // A caixa do segredo ocupa a largura inteira, logo abaixo da linha.
  const fragmento = document.createDocumentFragment();
  fragmento.appendChild(linha);
  fragmento.appendChild(el('tr', { class: 'linha-segredo' }, [saida]));
  return fragmento;
}

function formInstalacao(empresa, ambiente, aoFechar) {
  const nome = el('input', { type: 'text', id: `inst-nome-${empresa.id}`, maxlength: '120', placeholder: 'Ex.: CRM Karrer — produção' });
  const retorno = el('input', { type: 'text', id: `inst-retorno-${empresa.id}`, maxlength: '1024', placeholder: 'https://crm.cliente.com.br/integracoes/instagram/retorno' });
  const seletorAmbiente = el('select', { id: `inst-amb-${empresa.id}` }, [
    el('option', { value: 'teste', texto: 'Teste' }),
    el('option', { value: 'producao', texto: 'Produção' }),
  ]);
  seletorAmbiente.value = ambiente;
  const salvar = el('button', { class: 'botao primario', type: 'button' }, 'Registrar instalação');

  salvar.addEventListener('click', async () => {
    salvar.disabled = true;
    try {
      await api('/api/plataforma/instalacoes', {
        metodo: 'POST',
        corpo: {
          company_id: empresa.id, nome: nome.value,
          ambiente: seletorAmbiente.value, retorno_url: retorno.value,
        },
      });
      avisar('Instalação registrada. Agora emita a credencial para o backend do CRM.', 'ok');
      aoFechar();
      await carregarEmpresas();
    } catch (falha) { mostrarErro(falha.message); }
    finally { salvar.disabled = false; }
  });

  return el('div', { class: 'cartao', style: 'margin-top:12px' }, [
    el('h3', { texto: `Nova instalação para ${empresa.nome}` }),
    el('p', { class: 'ajuda', texto: 'A URL de retorno é o endereço do CRM para onde o navegador volta depois da Meta. Só este endereço é aceito, exatamente como escrito aqui.' }),
    el('div', { class: 'form-grade' }, [
      campoForm(nome.id, 'Nome da instalação', nome),
      campoForm(seletorAmbiente.id, 'Ambiente', seletorAmbiente),
      campoForm(retorno.id, 'URL de retorno autorizada', retorno, 'Precisa ser https, sem parâmetros nem âncora.', true),
    ]),
    el('div', { class: 'acoes-cartao' }, [
      salvar,
      el('button', { class: 'botao pequeno', type: 'button', onclick: () => aoFechar() }, 'Cancelar'),
    ]),
  ]);
}

$('#nova-empresa').addEventListener('click', () => {
  const area = $('#empresas-lista');
  const nome = el('input', { type: 'text', id: 'emp-nome', maxlength: '120', placeholder: 'Ex.: Karrer & Silva' });
  const retencao = el('select', { id: 'emp-retencao' }, [
    el('option', { value: 'encaminhar', texto: 'Histórico no CRM do cliente (recomendado)' }),
    el('option', { value: 'historico', texto: 'Histórico no Hub (quem usa o painel do Hub)' }),
  ]);
  const salvar = el('button', { class: 'botao primario', type: 'button' }, 'Criar empresa');

  const cartao = el('article', { class: 'cartao' }, [
    el('h2', { texto: 'Nova empresa' }),
    el('p', { class: 'ajuda', texto: 'A empresa é a dona das conexões e das conversas. Tudo no Hub é isolado por ela.' }),
    el('div', { class: 'form-grade' }, [
      campoForm('emp-nome', 'Nome da empresa', nome),
      campoForm('emp-retencao', 'Onde fica o histórico', retencao,
        'No CRM: o Hub encaminha e guarda só o registro técnico. No Hub: para quem usa o painel daqui como CRM.'),
    ]),
    el('div', { class: 'acoes-cartao' }, [
      salvar,
      el('button', { class: 'botao pequeno', type: 'button', onclick: () => carregarEmpresas() }, 'Cancelar'),
    ]),
  ]);

  salvar.addEventListener('click', async () => {
    salvar.disabled = true;
    try {
      await api('/api/plataforma/empresas', {
        metodo: 'POST', corpo: { nome: nome.value, retencao_mensagens: retencao.value },
      });
      avisar('Empresa criada. Registre a instalação do CRM dela abaixo.', 'ok');
      await carregarEmpresas();
    } catch (falha) { mostrarErro(falha.message); }
    finally { salvar.disabled = false; }
  });

  area.prepend(cartao);
  nome.focus();
});

// ──────────────────────────────────────────────
// Início
// ──────────────────────────────────────────────
(async function iniciar() {
  try {
    const dados = await fetch('/api/sessao', { credentials: 'same-origin' }).then(resposta => resposta.json());
    if (dados?.autenticado) aplicarSessao(dados);
    else {
      mostrarLogin();
      const motivo = {
        crm: 'O CRM não está aberto com uma conta de administrador neste navegador. Entre nele e toque de novo.',
        codigo: 'A entrada pelo CRM não foi concluída. Toque de novo em Entrar pelo CRM.',
        conta: 'Sua conta do CRM ainda não tem acesso ao Hub.',
      }[new URLSearchParams(location.search).get('entrada')];
      if (motivo) {
        $('#erro-login').textContent = motivo;
        $('#erro-login').hidden = false;
        history.replaceState(null, '', location.pathname);
      }
    }
  } catch {
    $('#carregando').replaceChildren(
      el('strong', { texto: 'Não foi possível falar com o servidor.' }),
      el('p', { texto: 'Atualize a página em alguns instantes.' }),
    );
  }
})();
