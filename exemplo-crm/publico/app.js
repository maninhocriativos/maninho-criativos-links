/* CRM de exemplo — interface mínima.
 *
 * O que interessa aqui é o fluxo, não o visual: entrar, conectar o Instagram
 * pelo Hub, e conversar lendo do banco DESTE CRM.
 */
'use strict';

const $ = s => document.querySelector(s);
const estado = {
  canal: 'todos', sessao: null, conversaAberta: null, relogio: null };

function cookie(nome) {
  for (const parte of document.cookie.split(';')) {
    const [chave, ...valor] = parte.trim().split('=');
    if (chave === nome) return decodeURIComponent(valor.join('='));
  }
  return '';
}

async function api(caminho, { metodo = 'GET', corpo = null } = {}) {
  const cabecalhos = {};
  if (corpo) cabecalhos['Content-Type'] = 'application/json';
  if (metodo !== 'GET') cabecalhos['X-CRM-CSRF'] = cookie('crm_csrf');
  const resposta = await fetch(caminho, {
    method: metodo, headers: cabecalhos,
    body: corpo ? JSON.stringify(corpo) : undefined, credentials: 'same-origin',
  });
  const dados = await resposta.json().catch(() => ({}));
  if (!resposta.ok) throw new Error(dados.erro || `Falha (${resposta.status})`);
  return dados;
}

function aviso(texto, tipo = 'ok') {
  const caixa = $('#aviso');
  caixa.className = `banner ${tipo}`;
  caixa.textContent = texto;
  caixa.hidden = !texto;
}

function iniciais(texto) {
  const limpo = String(texto || '?').replace(/^@/, '').trim();
  const partes = limpo.split(/[\s._-]+/).filter(Boolean);
  return (partes.length >= 2 ? partes[0][0] + partes[1][0] : limpo.slice(0, 2)).toUpperCase();
}

function avatar(conversa) {
  const no = document.createElement('span');
  no.className = 'av';
  no.textContent = iniciais(conversa.contato_nome || conversa.participante_id);
  if (conversa.contato_foto) {
    const img = document.createElement('img');
    img.src = conversa.contato_foto;
    img.alt = '';
    img.addEventListener('error', () => img.remove());
    no.appendChild(img);
  }
  return no;
}

// ── Entrar ──
$('#form-login').addEventListener('submit', async evento => {
  evento.preventDefault();
  $('#erro-login').hidden = true;
  try {
    await api('/api/entrar', { metodo: 'POST', corpo: { email: $('#email').value.toLowerCase(), senha: $('#senha').value } });
    await iniciar();
  } catch (falha) {
    $('#erro-login').textContent = falha.message;
    $('#erro-login').hidden = false;
  }
});

$('#sair').addEventListener('click', async () => {
  clearInterval(estado.relogio);
  await api('/api/sair', { metodo: 'POST' }).catch(() => {});
  location.href = '/';
});

for (const botao of document.querySelectorAll('.aba')) {
  botao.addEventListener('click', () => {
    for (const outro of document.querySelectorAll('.aba')) outro.classList.toggle('ativa', outro === botao);
    $('#pagina-conversas').hidden = botao.dataset.aba !== 'conversas';
    $('#pagina-integracoes').hidden = botao.dataset.aba !== 'integracoes';
    if (botao.dataset.aba === 'integracoes') carregarIntegracoes();
    else carregarConversas();
  });
}

// ── Integrações ──
$('#conectar').addEventListener('click', async () => {
  const botao = $('#conectar');
  botao.disabled = true;
  try {
    const dados = await api('/api/instagram/conectar', { metodo: 'POST' });
    // Sai do CRM para a tela oficial da Meta e volta pelo Hub.
    location.href = dados.url;
  } catch (falha) {
    aviso(falha.message, 'er');
    botao.disabled = false;
  }
});

async function carregarIntegracoes() {
  $('#int-empresa').textContent = estado.sessao.empresa;
  $('#conectar').disabled = estado.sessao.papel !== 'gestor';

  // Seleção pendente, depois de voltar da Meta.
  try {
    const selecao = await api('/api/instagram/selecao');
    const area = $('#selecao');
    area.replaceChildren();
    if (selecao.pendente && selecao.perfis.length) {
      const titulo = document.createElement('h3');
      titulo.textContent = 'Confirme os perfis desta empresa';
      area.appendChild(titulo);
      const apoio = document.createElement('p');
      apoio.className = 'apoio';
      apoio.textContent = 'Nada vem marcado: escolha explicitamente o que pertence a esta empresa.';
      area.appendChild(apoio);

      for (const perfil of selecao.perfis) {
        const linha = document.createElement('label');
        linha.className = 'escolha';
        const caixa = document.createElement('input');
        caixa.type = 'checkbox';
        caixa.value = perfil.ig_user_id;
        caixa.disabled = !perfil.disponivel;
        linha.appendChild(caixa);
        const texto = document.createElement('span');
        texto.textContent = perfil.username ? `@${perfil.username}` : perfil.ig_user_id;
        linha.appendChild(texto);
        if (!perfil.disponivel) {
          const motivo = document.createElement('span');
          motivo.className = 'selo er';
          motivo.textContent = perfil.motivo || 'indisponível';
          linha.appendChild(motivo);
        }
        area.appendChild(linha);
      }

      const confirmar = document.createElement('button');
      confirmar.className = 'botao primario';
      confirmar.textContent = 'Vincular perfis marcados';
      confirmar.addEventListener('click', async () => {
        const ids = [...area.querySelectorAll('input:checked')].map(i => i.value);
        if (!ids.length) { aviso('Marque pelo menos um perfil.', 'at'); return; }
        confirmar.disabled = true;
        try {
          const resposta = await api('/api/instagram/confirmar', {
            metodo: 'POST', corpo: { ig_user_ids: ids, confirmar_troca: selecao.troca_de_portfolio },
          });
          aviso(resposta.aviso || 'Perfis vinculados.', 'ok');
          await carregarIntegracoes();
        } catch (falha) { aviso(falha.message, 'er'); confirmar.disabled = false; }
      });
      area.appendChild(confirmar);
      area.hidden = false;
    } else {
      area.hidden = true;
    }
  } catch { /* sem pendência */ }

  // Perfis já conectados.
  const area = $('#perfis');
  area.replaceChildren();
  try {
    const dados = await api('/api/instagram/perfis');
    if (!dados.perfis.length) {
      const vazio = document.createElement('p');
      vazio.className = 'apoio';
      vazio.textContent = 'Nenhum perfil conectado ainda.';
      area.appendChild(vazio);
      return;
    }
    for (const perfil of dados.perfis) {
      const cartao = document.createElement('div');
      cartao.className = 'perfil';
      const titulo = document.createElement('p');
      titulo.innerHTML = '';
      const nome = document.createElement('strong');
      nome.textContent = perfil.username ? `@${perfil.username}` : perfil.ig_user_id;
      titulo.appendChild(nome);
      const estadoSelo = document.createElement('span');
      estadoSelo.className = `selo ${perfil.status === 'ativo' ? 'ok' : 'at'}`;
      estadoSelo.textContent = perfil.status_rotulo;
      titulo.appendChild(document.createTextNode(' '));
      titulo.appendChild(estadoSelo);
      const webhook = document.createElement('span');
      webhook.className = `selo ${perfil.webhook === 'assinado' ? 'ok' : 'at'}`;
      webhook.textContent = perfil.webhook === 'assinado' ? 'webhook assinado' : 'webhook pendente';
      titulo.appendChild(document.createTextNode(' '));
      titulo.appendChild(webhook);
      cartao.appendChild(titulo);

      if (estado.sessao.papel === 'gestor') {
        for (const [rotulo, caminho, metodo] of [
          ['Testar conexão', `/api/instagram/perfis/${perfil.id}/testar`, 'POST'],
          ['Inscrever no webhook', `/api/instagram/perfis/${perfil.id}/inscrever`, 'POST'],
          ['Desconectar', `/api/instagram/perfis/${perfil.id}`, 'DELETE'],
        ]) {
          const botao = document.createElement('button');
          botao.className = 'botao pequeno';
          botao.textContent = rotulo;
          botao.addEventListener('click', async () => {
            if (metodo === 'DELETE' && !confirm(`Desconectar ${nome.textContent}?`)) return;
            botao.disabled = true;
            try {
              const resposta = await api(caminho, { metodo });
              aviso(resposta.resultado || 'Pronto.', 'ok');
              await carregarIntegracoes();
            } catch (falha) { aviso(falha.message, 'er'); botao.disabled = false; }
          });
          cartao.appendChild(botao);
        }
      }
      area.appendChild(cartao);
    }
  } catch (falha) { aviso(falha.message, 'er'); }
}

// ── Conversas (do banco do CRM) ──

/** Selo do canal: a pessoa precisa ver por onde a conversa chegou. */
function seloDoCanal(conversa) {
  const selo = document.createElement('span');
  selo.className = `selo-canal ${conversa.canal}`;
  selo.textContent = conversa.canal === 'instagram' ? 'Instagram' : 'WhatsApp';
  selo.title = `Chegou em ${conversa.canal_rotulo} · conta ${conversa.conta_arroba || conversa.conta_receptora}`;
  return selo;
}

function ligarFiltros() {
  for (const botao of document.querySelectorAll('.filtro')) {
    botao.addEventListener('click', async () => {
      estado.canal = botao.dataset.canal;
      for (const outro of document.querySelectorAll('.filtro')) outro.classList.toggle('ativo', outro === botao);
      await carregarConversas();
    });
  }
}

function aplicarCanaisDoPlano() {
  // Empresa sem Instagram no plano não vê o filtro: o WhatsApp dela segue igual.
  const canais = estado.sessao?.canais || [];
  for (const botao of document.querySelectorAll('.filtro')) {
    const canal = botao.dataset.canal;
    botao.hidden = canal !== 'todos' && !canais.includes(canal);
  }
}

async function carregarConversas() {
  try {
    const dados = await api(`/api/conversas?canal=${encodeURIComponent(estado.canal)}`);
    const lista = $('#lista');
    lista.replaceChildren();
    if (!dados.conversas.length) {
      const vazio = document.createElement('p');
      vazio.className = 'vazio';
      vazio.textContent = estado.canal === 'todos'
        ? 'Nenhuma conversa ainda. Elas aparecem quando um cliente escreve.'
        : `Nenhuma conversa em ${estado.canal === 'instagram' ? 'Instagram' : 'WhatsApp'}.`;
      lista.appendChild(vazio);
      return;
    }
    for (const conversa of dados.conversas) {
      const item = document.createElement('button');
      item.className = 'item';
      item.type = 'button';
      if (conversa.id === estado.conversaAberta) item.setAttribute('aria-current', 'true');
      item.appendChild(avatar(conversa));
      const corpo = document.createElement('span');
      const quem = document.createElement('span');
      quem.className = 'quem';
      quem.textContent = conversa.contato_nome || conversa.externo_id;
      quem.appendChild(seloDoCanal(conversa));
      const previa = document.createElement('span');
      previa.className = 'previa';
      previa.textContent = conversa.previa || 'Sem texto';
      const origem = document.createElement('span');
      origem.className = 'origem';
      origem.textContent = conversa.canal === 'instagram'
        ? `@${conversa.conta_arroba || conversa.conta_receptora}`
        : `${conversa.conta_receptora} · simulado`;
      corpo.appendChild(quem);
      corpo.appendChild(previa);
      corpo.appendChild(origem);
      item.appendChild(corpo);
      item.addEventListener('click', () => abrir(conversa.id));
      lista.appendChild(item);
    }
  } catch (falha) { aviso(falha.message, 'er'); }
}

async function abrir(id) {
  estado.conversaAberta = id;
  try {
    const dados = await api(`/api/conversas/${id}/mensagens`);
    const thread = $('#thread');
    thread.replaceChildren();

    const topo = document.createElement('div');
    topo.className = 'thread-topo';
    topo.appendChild(avatar(dados.conversa));
    const identidade = document.createElement('div');
    const nome = document.createElement('strong');
    nome.textContent = dados.conversa.contato_nome || dados.conversa.externo_id;
    nome.appendChild(seloDoCanal(dados.conversa));
    const contexto = document.createElement('p');
    contexto.className = 'apoio';
    contexto.style.margin = '0';
    contexto.textContent = dados.conversa.canal === 'instagram'
      ? `${estado.sessao.empresa} · responde por @${dados.conversa.conta_arroba || dados.conversa.conta_receptora}`
      : `${estado.sessao.empresa} · instância ${dados.conversa.conta_receptora} (chat simulado)`;
    identidade.appendChild(nome);
    identidade.appendChild(contexto);
    topo.appendChild(identidade);
    thread.appendChild(topo);

    const caixa = document.createElement('div');
    caixa.className = 'msgs';
    for (const mensagem of dados.mensagens) {
      const balao = document.createElement('div');
      balao.className = `msg ${mensagem.direcao}`;
      balao.textContent = mensagem.texto || mensagem.aviso || '(sem texto)';
      const hora = document.createElement('small');
      hora.textContent = mensagem.ocorrido_em;
      balao.appendChild(hora);
      caixa.appendChild(balao);
    }
    thread.appendChild(caixa);

    const area = document.createElement('div');
    area.className = 'responder';
    if (dados.conversa.janela && !dados.conversa.janela.permitido) {
      const fechada = document.createElement('p');
      fechada.className = 'vazio';
      fechada.textContent = dados.conversa.janela.motivo;
      thread.appendChild(fechada);
      caixa.scrollTop = caixa.scrollHeight;
      await carregarConversas();
      return;
    }
    const campo = document.createElement('textarea');
    campo.placeholder = dados.conversa.canal === 'instagram'
      ? `Responder no Direct como @${dados.conversa.conta_arroba || dados.conversa.conta_receptora}…`
      : 'Responder no WhatsApp (envio simulado)…';
    const enviar = document.createElement('button');
    enviar.className = 'botao primario';
    enviar.textContent = 'Enviar';
    const mandar = async () => {
      const texto = campo.value.trim();
      if (!texto) return;
      enviar.disabled = true;
      try {
        await api(`/api/conversas/${id}/mensagens`, { metodo: 'POST', corpo: { texto, chave: crypto.randomUUID() } });
        campo.value = '';
        await abrir(id);
        await carregarConversas();
      } catch (falha) { aviso(falha.message, 'er'); }
      finally { enviar.disabled = false; }
    };
    enviar.addEventListener('click', mandar);
    campo.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); mandar(); } });
    area.appendChild(campo);
    area.appendChild(enviar);
    thread.appendChild(area);

    caixa.scrollTop = caixa.scrollHeight;
    await carregarConversas();
  } catch (falha) { aviso(falha.message, 'er'); }
}

// ── Início ──
async function iniciar() {
  const dados = await api('/api/sessao');
  $('#carregando').hidden = true;
  if (!dados.autenticado) { $('#tela-login').hidden = false; $('#app').hidden = true; return; }

  estado.sessao = dados;
  $('#tela-login').hidden = true;
  $('#app').hidden = false;
  $('#empresa').textContent = dados.empresa;
  $('#papel').textContent = dados.papel;
  aplicarCanaisDoPlano();
  ligarFiltros();

  const parametros = new URLSearchParams(location.search);
  const conexao = parametros.get('conexao');
  if (conexao) {
    history.replaceState({}, '', '/');
    if (conexao === 'selecionar') {
      aviso('Autorização concluída na Meta. Confirme os perfis desta empresa.', 'ok');
      document.querySelector('.aba[data-aba="integracoes"]').click();
    } else if (conexao === 'cancelado') aviso('Você cancelou o login na Meta. Nada foi alterado.', 'at');
    else if (conexao === 'sem_sessao') aviso('Sua sessão no CRM expirou durante a conexão. Entre de novo e repita.', 'at');
    else aviso(`Não foi possível concluir a conexão (${parametros.get('motivo') || conexao}).`, 'er');
  }

  await carregarConversas();
  clearInterval(estado.relogio);
  // O servidor consome os eventos do Hub; aqui só atualizamos a tela.
  estado.relogio = setInterval(() => {
    if (!document.hidden && $('#pagina-conversas').hidden === false) {
      if (estado.conversaAberta) abrir(estado.conversaAberta); else carregarConversas();
    }
  }, 6000);
}

iniciar().catch(() => {
  $('#carregando').hidden = true;
  $('#tela-login').hidden = false;
});
