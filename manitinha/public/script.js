/* Página da Manitinha: carrossel de poses, ensaios e formulários.
   Os pedidos vão para o servidor da página de links, que grava no CRM. */
(function () {
  const API = 'https://links.maninhocriativos.com.br/api/leads';
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const parado = matchMedia('(prefers-reduced-motion: reduce)');
  const dois = n => String(n).padStart(2, '0');

  // Abre a janela e, ao fechar, devolve o foco a quem a abriu.
  let origem = null;
  function abrir(janela, quem) {
    origem = quem;
    janela.showModal();
    document.documentElement.classList.add('travada');
  }
  for (const janela of $$('dialog')) {
    janela.addEventListener('click', e => { if (e.target === janela) janela.close(); });
    janela.addEventListener('close', () => {
      if ($('dialog[open]')) return;
      document.documentElement.classList.remove('travada');
      origem?.focus();
    });
  }

  /* ---------- Carrossel de poses: troca a cada 3,1 s ---------- */
  const previa = $('.previa'), poses = $$('.tela img', previa), partes = $$('.capitulos button', previa), pausa = $('.pausa', previa);
  let pose = 0, relogio = 0, pausada = parado.matches, visivel = false, tocada = false;
  function mostrarPose(n) {
    pose = (n + poses.length) % poses.length;
    poses.forEach((img, i) => { img.classList.toggle('ativa', i === pose); img.ariaHidden = i === pose ? null : 'true'; });
    partes.forEach((b, i) => i === pose ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current'));
    $('.cena strong', previa).textContent = partes[pose].ariaLabel || partes[pose].getAttribute('aria-label');
    $('.cena i', previa).textContent = `${dois(pose + 1)} / ${dois(poses.length)}`;
    andar();
  }
  function andar() {
    clearTimeout(relogio);
    pausa.classList.toggle('parada', pausada);
    pausa.setAttribute('aria-label', pausada ? 'Continuar' : 'Pausar');
    if (!pausada && !tocada && visivel && !document.hidden) relogio = setTimeout(() => mostrarPose(pose + 1), 3100);
  }
  $('.tela', previa).addEventListener('click', () => mostrarPose(pose + 1));
  partes.forEach((b, i) => b.addEventListener('click', () => mostrarPose(i)));
  pausa.addEventListener('click', () => { pausada = !pausada; andar(); });
  previa.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') { tocada = true; andar(); } });
  previa.addEventListener('pointerleave', () => { tocada = false; andar(); });
  parado.addEventListener('change', () => { pausada = parado.matches; andar(); });
  document.addEventListener('visibilitychange', andar);
  new IntersectionObserver(([e]) => { visivel = e.isIntersecting; andar(); }).observe(previa);

  const faixa = $('.faixa');
  new IntersectionObserver(([e]) => faixa.classList.toggle('anda', e.isIntersecting)).observe(faixa);

  /* ---------- Ensaio: três fotos por campanha ---------- */
  const ensaio = $('#ensaio'), foto = $('.foto img', ensaio), minis = $$('.miniaturas button', ensaio);
  let campanha = null, atual = 0;
  function mostrarFoto(n) {
    atual = (n + 3) % 3;
    foto.src = `/assets/imagens/${campanha.ensaio}-${atual + 1}.webp`;
    foto.alt = `${campanha.titulo}, foto ${atual + 1}`;
    $('.conta', ensaio).textContent = `${dois(atual + 1)}     /     03`;
    $('.selo i', ensaio).textContent = `${dois(atual + 1)} de 03`;
    minis.forEach((b, i) => i === atual ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current'));
  }
  $$('.card').forEach(card => card.addEventListener('click', () => {
    campanha = card.dataset;
    $('h2', ensaio).textContent = campanha.titulo;
    $('.conceito p', ensaio).textContent = campanha.texto;
    minis.forEach((b, i) => { $('img', b).src = `/assets/imagens/${campanha.ensaio}-${i + 1}.webp`; });
    mostrarFoto(0);
    abrir(ensaio, card);
  }));
  minis.forEach((b, i) => b.addEventListener('click', () => mostrarFoto(i)));
  $('.anterior', ensaio).addEventListener('click', () => mostrarFoto(atual - 1));
  $('.proxima', ensaio).addEventListener('click', () => mostrarFoto(atual + 1));
  $('.fechar', ensaio).addEventListener('click', () => ensaio.close());
  ensaio.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft') mostrarFoto(atual - 1);
    else if (e.key === 'ArrowRight') mostrarFoto(atual + 1);
    else return;
    e.preventDefault();
  });
  // Clicar na foto avança; arrastar para o lado troca na direção do gesto.
  const quadro = $('.foto', ensaio);
  let inicio = null;
  quadro.addEventListener('pointerdown', e => { inicio = { x: e.clientX, y: e.clientY }; });
  quadro.addEventListener('pointercancel', () => { inicio = null; });
  quadro.addEventListener('pointerup', e => {
    if (!inicio) return;
    const dx = e.clientX - inicio.x, dy = e.clientY - inicio.y;
    inicio = null;
    if (Math.abs(dx) > 35 && Math.abs(dx) > Math.abs(dy)) mostrarFoto(atual + (dx < 0 ? 1 : -1));
    else if (Math.abs(dx) < 8 && Math.abs(dy) < 8) mostrarFoto(atual + 1);
  });

  /* ---------- Formulários ---------- */
  const FORMS = {
    acesso: { origem: 'prompts_acesso', selo: 'Maninho Prompts', titulo: 'Quero acesso', texto: 'Preencha seus dados para receber os detalhes da coleção e saber como acessar os prompts.',
      perfil: 'Perfil do Instagram', rotulo: 'Mensagem', exemplo: 'Que tipo de imagem você quer criar?', enviar: 'Enviar pedido',
      pronto: 'Pedido recebido!', retorno: 'Nossa equipe vai entrar em contato pelo telefone informado com os detalhes da coleção.' },
    duvida: { origem: 'prompts_duvida', selo: 'Maninho Criativos', titulo: 'Qual é a sua dúvida?', texto: 'Pergunte sobre campanhas, mascotes ou prompts. A equipe vai responder pelo telefone informado.',
      perfil: 'Perfil do Instagram', rotulo: 'Sua pergunta', exemplo: 'Escreva sua dúvida aqui', enviar: 'Enviar minha dúvida',
      pronto: 'Dúvida recebida!', retorno: 'Nossa equipe vai responder à sua dúvida pelo telefone informado.' },
    publi: { origem: 'manitinha_publi', selo: 'Manitinha \u00a0 / \u00a0 Publicidade', titulo: 'Contratar a Manitinha', texto: 'Conte o que sua marca quer divulgar. Nossa equipe vai entrar em contato para preparar uma proposta.',
      perfil: 'Instagram da marca', rotulo: 'Produto, canal e data da campanha', exemplo: 'Ex. Quero divulgar meu perfume no TikTok em março.', enviar: 'Solicitar proposta',
      pronto: 'Solicitação recebida!', retorno: 'A equipe da Maninho vai entrar em contato pelo telefone informado para conversar sobre a sua campanha.' },
    mascote: { origem: 'maninho_mascote_3d', selo: 'Maninho \u00a0 / \u00a0 Mascotes 3D', titulo: 'Um mascote seu', texto: 'Fale um pouco sobre a empresa e como quer usar o personagem. Nossa equipe vai preparar uma proposta.',
      perfil: 'Instagram da marca', rotulo: 'Sua ideia para o mascote', exemplo: 'Ex. Um personagem para apresentar os produtos da minha marca nos Reels.', enviar: 'Solicitar proposta',
      pronto: 'Solicitação recebida!', retorno: 'Vamos entrar em contato pelo telefone informado para conversar sobre o mascote da sua marca.' },
  };
  const janela = $('#pedido'), form = $('form', janela), recebido = $('.recebido', janela), alerta = $('.alerta', janela), botao = $('.enviar', form);
  const campos = $$('input, textarea', form);
  let tipo = null, referencia = '', pedidoId = '', enviando = false;

  const conferir = {
    name: v => /^\p{L}[\p{L}'’.-]*( [\p{L}'’.-]+)+$/u.test(v.replace(/\s+/g, ' ')) ? '' : 'Informe nome e sobrenome.',
    phone: v => (window.Telefone ? window.Telefone.valido(v) : v.replace(/\D/g, '').length >= 10) ? '' : 'Confira o telefone com DDD.',
    instagram: v => /^(?=.*[a-z0-9])[a-z0-9._]{1,30}$/i.test(v.replace(/^(?:https?:\/\/)?(?:www\.|m\.)?instagram\.com\//i, '').replace(/^@/, '').replace(/[/?#].*$/, '')) ? '' : 'Confira o perfil do Instagram.',
    message: v => (v.match(/\p{L}/gu) || []).length >= 10 ? '' : 'Conte um pouco mais na mensagem.',
  };
  function avisar(texto) { alerta.textContent = texto; alerta.hidden = !texto; }
  function marcar(campo, erro) { campo.setAttribute('aria-invalid', String(erro)); }

  function abrirForm(nome, quem) {
    const f = FORMS[nome], deEnsaio = ensaio.open;
    // Reabrir o mesmo formulário mantém o que a pessoa já escreveu.
    if (tipo !== nome || !recebido.hidden) { $('textarea', form).value = ''; pedidoId = crypto.randomUUID(); }
    tipo = nome;
    referencia = deEnsaio ? `${campanha.titulo}, foto ${atual + 1}` : '';
    $('.topo .selo', janela).textContent = f.selo;
    $('.apresenta h2', janela).textContent = f.titulo;
    $('.apresenta p', janela).textContent = f.texto;
    $('[data-rotulo=instagram]', janela).textContent = f.perfil;
    $('[data-rotulo=message]', janela).textContent = f.rotulo;
    $('textarea', form).placeholder = f.exemplo;
    botao.textContent = f.enviar;
    campos.forEach(c => c.removeAttribute('aria-invalid'));
    avisar('');
    form.hidden = false; recebido.hidden = true;
    janela.setAttribute('aria-labelledby', 'pedido-titulo');
    const volta = deEnsaio ? origem : quem;
    abrir(janela, volta);
    if (deEnsaio) ensaio.close();
    campos[0].focus();
  }
  $$('[data-form]').forEach(b => b.addEventListener('click', () => abrirForm(b.dataset.form, b)));

  // A página de links da Manitinha abre o formulário direto pelo endereço.
  const PELO_LINK = { '#contratar': 'publi', '#criar-mascote': 'mascote', '#prompts': 'acesso' };
  function peloEndereco() {
    const nome = PELO_LINK[location.hash];
    if (!nome || $('dialog[open]')) return;
    history.replaceState(null, '', location.pathname + location.search);
    abrirForm(nome, $(`[data-form=${nome}]`));
  }
  addEventListener('hashchange', peloEndereco);
  peloEndereco();
  $('.fechar', janela).addEventListener('click', () => janela.close());
  $('button', recebido).addEventListener('click', () => janela.close());
  addEventListener('load', () => window.Telefone?.mascara(form.elements.phone));
  campos.forEach(c => c.addEventListener('input', () => { if (c.getAttribute('aria-invalid') === 'true' && !conferir[c.name](c.value.trim())) marcar(c, false); }));

  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (enviando) return;
    const f = FORMS[tipo], vazios = campos.filter(c => !c.value.trim()), ruins = campos.filter(c => conferir[c.name](c.value.trim()));
    campos.forEach(c => marcar(c, ruins.includes(c)));
    if (ruins.length) {
      avisar(vazios.length ? 'Preencha os quatro campos para enviar.' : conferir[ruins[0].name](ruins[0].value.trim()));
      ruins[0].focus();
      return;
    }
    enviando = true;
    avisar('');
    botao.disabled = true; botao.textContent = 'Enviando...';
    campos.forEach(c => { c.readOnly = true; });
    let rotulo = f.enviar;
    try {
      const res = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20000),
        body: JSON.stringify({ ...Object.fromEntries(campos.map(c => [c.name, c.value.trim()])), request_id: pedidoId, origin: f.origem, reference: referencia }) });
      const dados = await res.json().catch(() => ({}));
      const campo = dados.field && form.elements[dados.field];
      if (campo) { marcar(campo, true); avisar(conferir[campo.name]('') || dados.error); campo.focus(); }
      else if (!res.ok || !dados.ok) throw new Error('falhou');
      else {
        $('h2', recebido).textContent = f.pronto;
        $('p', recebido).textContent = f.retorno;
        form.hidden = true; recebido.hidden = false;
        $('h2', recebido).focus();
      }
    } catch {
      avisar('Não foi possível enviar. Seus dados continuam aqui. Tente novamente.');
      rotulo = 'Tentar novamente';
    }
    enviando = false;
    botao.disabled = false; botao.textContent = rotulo;
    campos.forEach(c => { c.readOnly = false; });
  });
})();
