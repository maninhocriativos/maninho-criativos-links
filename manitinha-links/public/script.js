/* Links da Manitinha: animações, ensaios e formulários.
   Ensaios e formulários são os mesmos de manitinha/public/script.js: mudou lá, mude aqui.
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

  /* ---------- Animações ---------- */
  if (!parado.matches) {
    const vigia = new IntersectionObserver(vistos => vistos.forEach(v => {
      if (v.isIntersecting) { v.target.classList.add('visto'); vigia.unobserve(v.target); }
    }), { rootMargin: '0px 0px -8% 0px' });
    const raiz = document.documentElement, capa = $('.capa'), ela = $('.ela', capa);
    raiz.classList.add('anima', 'espera');
    $$('.revela').forEach(el => el.style.setProperty('--i', [...el.parentElement.children].indexOf(el) % 4));
    new IntersectionObserver(([e]) => capa.classList.toggle('fora', !e.isIntersecting)).observe(capa);

    // A entrada só começa com a foto pronta; os cartões vêm depois da Manitinha, ou assim que a pessoa rolar.
    let vendo = false;
    const verCartoes = () => { if (!vendo) { vendo = true; $$('.revela').forEach(el => vigia.observe(el)); } };
    Promise.race([$('img', ela).decode().catch(() => {}), new Promise(r => setTimeout(r, 2500))]).then(() => {
      raiz.classList.remove('espera');
      setTimeout(verCartoes, 1900);
    });

    // Paralaxe da rolagem: usa transform; a entrada e o mouse usam translate, para não brigarem.
    const camadas = [['.letreiro', 0.34], ['.s1', 0.24], ['.s2', 0.16], ['.ela', 0.12], ['.identidade', -0.08], ['.historia', -0.14]].map(([s, v]) => [$(s, capa), v]);
    const sobre = $('.sobre'), fundo = $('.letreiro', sobre), naTela = new Set();
    const olho = new IntersectionObserver(vistos => { vistos.forEach(v => naTela[v.isIntersecting ? 'add' : 'delete'](v.target)); pedir(); }, { rootMargin: '10% 0px' });
    let pedido = 0;
    function pintar() {
      pedido = 0;
      const y = scrollY, meio = innerHeight / 2;
      const lidos = [...naTela].map(el => { const r = el.getBoundingClientRect(); return [el, Math.max(-1, Math.min(1, (r.top + r.height / 2 - meio) / (meio + r.height / 2)))]; });
      if (y < capa.offsetHeight) camadas.forEach(([el, v]) => { el.style.transform = `translate3d(0,${(y * v).toFixed(1)}px,0)`; });
      for (const [el, p] of lidos) {
        if (el === sobre) fundo.style.transform = `translate3d(${(p * 14).toFixed(2)}%,0,0)`;
        else $('img', el).style.transform = `translate3d(0,${(p * -2.6).toFixed(2)}%,0) scale(1.07)`;
      }
    }
    function pedir() { pedido ||= requestAnimationFrame(pintar); }
    addEventListener('scroll', () => { verCartoes(); pedir(); }, { passive: true });
    addEventListener('resize', pedir);
    [...$$('.link, .moldura'), sobre].forEach(el => olho.observe(el));

    if (matchMedia('(hover: hover)').matches) {
      capa.addEventListener('pointermove', e => {
        const x = e.clientX / innerWidth - 0.5, y = e.clientY / innerHeight - 0.5;
        ela.style.translate = `${(x * -26).toFixed(1)}px ${(y * -10).toFixed(1)}px`;
        $('.letreiro', capa).style.translate = `${(x * 30).toFixed(1)}px 0`;
        $$('.sombra', capa).forEach(s => { s.style.translate = `${(x * 54).toFixed(1)}px ${(y * 16).toFixed(1)}px`; });
      }, { passive: true });
      // Cartões inclinam na direção do mouse e uma luz o acompanha.
      $$('.link, .card').forEach(cartao => {
        const alvo = $('.moldura', cartao) || cartao, forca = alvo === cartao ? 7 : 11;
        cartao.addEventListener('pointermove', e => {
          const r = cartao.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - 0.5, y = Math.min(0.5, (e.clientY - r.top) / alvo.offsetHeight - 0.5);
          alvo.style.transform = `perspective(1000px) rotateX(${(y * -forca).toFixed(2)}deg) rotateY(${(x * forca).toFixed(2)}deg)`;
          alvo.style.setProperty('--mx', `${((x + 0.5) * alvo.offsetWidth).toFixed(0)}px`);
          alvo.style.setProperty('--my', `${((y + 0.5) * alvo.offsetHeight).toFixed(0)}px`);
          $('img', alvo).style.translate = `${(x * -14).toFixed(1)}px ${(y * -8).toFixed(1)}px`;
        }, { passive: true });
        cartao.addEventListener('pointerleave', () => { alvo.style.transform = ''; $('img', alvo).style.translate = ''; });
      });
    }
    $('.ela', capa).addEventListener('click', e => {
      const b = capa.getBoundingClientRect(), x = e.detail ? e.clientX - b.left : b.width / 2, y = e.detail ? e.clientY - b.top : b.height / 3;
      for (let i = 0; i < 9; i++) {
        const c = document.createElement('i'), dx = (Math.random() - 0.5) * 150, dy = -90 - Math.random() * 120;
        c.className = 'coracao'; c.textContent = '♥'; c.ariaHidden = 'true';
        capa.append(c);
        c.animate([
          { transform: `translate(${x - 12}px,${y - 12}px) scale(.4)`, opacity: 1 },
          { transform: `translate(${x - 12 + dx * 0.7}px,${y - 12 + dy * 0.7}px) scale(1.1)`, opacity: 1, offset: 0.5 },
          { transform: `translate(${x - 12 + dx}px,${y - 12 + dy}px) scale(.3)`, opacity: 0 },
        ], { duration: 900 + Math.random() * 300, easing: 'cubic-bezier(.15,.7,.3,1)' }).finished.finally(() => c.remove());
      }
    });
  }



  /* ---------- Vídeos verticais ---------- */
  /* O vídeo é gravado, posto no Drive e importado UMA vez para o nosso bucket
     (painel → importar vídeo da Manitinha). Depois disso o Drive sai do caminho:
     aqui entra o endereço do nosso arquivo, `/video/<nome>.mp4`, e o player é o
     do navegador, com os controles da página.
     Enquanto `video` estiver vazio, a capa abre com "Vídeo em breve".
     Colar um link do Drive também funciona, como alternativa: aí o player é o do
     Google, dentro de um iframe, e os controles passam a ser dele. */
  const VIDEOS = [
    { capa: 'video-sol', titulo: 'Sol de verão', brilho: 'rgba(36,137,178,.98)', video: '',
      alt: 'Manitinha de biquíni laranja, com chapéu de palha na mão' },
    { capa: 'video-jade', titulo: 'Verde jade', brilho: 'rgba(27,102,223,.98)', video: '',
      alt: 'Manitinha de maiô verde, com a mão na cintura' },
    { capa: 'video-renda', titulo: 'Renda branca', brilho: 'rgba(105,104,170,.98)', video: '',
      alt: 'Manitinha de corpete de renda branca' },
    { capa: 'video-palco', titulo: 'No palco', brilho: 'rgba(103,54,179,.98)', video: '',
      alt: 'Manitinha de jaqueta azul de paetês, no palco' },
  ];

  const trilho = $('#trilho-videos');
  if (trilho) {
    const mostruario = $('.mostruario');
    const posicao = $('#posicao-videos');
    const player = $('#player');
    const palco = $('#player-palco');
    const aviso = $('#player-aviso');
    const detalhe = $('.detalhe', aviso);
    const tentar = $('.tentar', aviso);
    const poster = $('.poster', player);

    /* Aceita o link de compartilhamento do Drive em qualquer das formas usuais.
       Devolve null quando não reconhece: aí vale o aviso, nunca um iframe quebrado. */
    function idDoDrive(link) {
      const m = String(link).match(/\/file\/d\/([\w-]{10,})/) || String(link).match(/[?&]id=([\w-]{10,})/);
      return m ? m[1] : null;
    }
    // Nosso próprio arquivo: /video/<nome>.mp4, servido do R2 por functions/video.
    // Também aceita endereço absoluto, caso um dia saia deste domínio.
    const arquivoDireto = link => /^(\/|https?:\/\/[^\s]+)[^\s]*\.(mp4|webm|mov)(\?|#|$)/i.test(link);

    trilho.innerHTML = '';
    posicao.innerHTML = '';
    VIDEOS.forEach((v, i) => {
      const li = document.createElement('li');
      li.innerHTML = `<button type="button" class="capa-video" style="--brilho:${v.brilho}" data-i="${i}">
        <img src="/assets/imagens/${v.capa}.webp" width="512" height="1024" alt="${v.alt}" loading="lazy">
        <span class="veu"></span>
        <span class="play" aria-hidden="true"><i></i><span><img src="/assets/icones/play.svg" width="21" height="21" alt=""></span></span>
        <span class="legenda"><b>${dois(i + 1)} &nbsp;/&nbsp; LIFESTYLE</b><strong>${v.titulo}</strong></span>
      </button>`;
      trilho.append(li);
      const ponto = document.createElement('button');
      ponto.type = 'button';
      ponto.role = 'tab';
      ponto.setAttribute('aria-label', `Ver ${v.titulo}`);
      ponto.addEventListener('click', () => ir(i));
      posicao.append(ponto);
    });

    const cards = $$('.capa-video', trilho);
    let atual = 0;

    const passo = () => {
      const a = cards[0].getBoundingClientRect().width;
      const b = cards[1] ? cards[1].getBoundingClientRect().left - cards[0].getBoundingClientRect().left : a;
      return b || a;
    };
    const limite = () => Math.max(0, trilho.scrollWidth - mostruario.clientWidth);

    function ir(i, arrastando) {
      atual = (i + VIDEOS.length) % VIDEOS.length;
      const x = Math.min(atual * passo(), limite());
      trilho.classList.toggle('arrasta', !!arrastando);
      trilho.style.transform = `translateX(${-x}px)`;
      $$('button', posicao).forEach((p, n) => p.setAttribute('aria-selected', String(n === atual)));
      // Capa fora do campo de visão não recebe foco pelo Tab.
      cards.forEach((c, n) => {
        const r = c.getBoundingClientRect(), m = mostruario.getBoundingClientRect();
        c.tabIndex = r.right > m.left + 1 && r.left < m.right - 1 ? 0 : -1;
      });
    }

    $('.seta.voltar').addEventListener('click', () => ir(atual - 1));
    $('.seta.avancar').addEventListener('click', () => ir(atual + 1));
    addEventListener('resize', () => ir(atual));

    // Gesto lateral: só assume o arrasto depois de passar dos 8 px na horizontal,
    // senão a rolagem vertical da página fica presa.
    let x0 = null, y0 = null, arrastou = false;
    mostruario.addEventListener('pointerdown', e => { x0 = e.clientX; y0 = e.clientY; arrastou = false; });
    mostruario.addEventListener('pointermove', e => {
      if (x0 === null) return;
      const dx = e.clientX - x0;
      if (!arrastou && Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(e.clientY - y0)) arrastou = true;
    });
    const soltar = e => {
      if (x0 === null) return;
      const dx = e.clientX - x0;
      x0 = null;
      if (arrastou) ir(atual + (dx < 0 ? 1 : -1));
    };
    mostruario.addEventListener('pointerup', soltar);
    mostruario.addEventListener('pointercancel', () => { x0 = null; });

    /* ---------- Abrir o player ---------- */
    let espera = null;
    function limpar() {
      clearTimeout(espera);
      palco.replaceChildren();          // remover o iframe é o que para a reprodução
      aviso.hidden = true;
      tentar.hidden = true;
    }
    function naoDeu(texto, podeTentar, i) {
      aviso.hidden = false;
      detalhe.textContent = texto;
      tentar.hidden = !podeTentar;
      if (podeTentar) tentar.onclick = () => tocar(i);
    }
    function tocar(i) {
      const v = VIDEOS[i];
      limpar();
      if (!v.video) {
        naoDeu('Estamos gravando. Volte em breve para assistir.', false, i);
        return;
      }
      if (arquivoDireto(v.video)) {
        const el = document.createElement('video');
        el.src = v.video;
        el.controls = el.autoplay = el.playsInline = true;
        el.addEventListener('error', () => naoDeu('O vídeo não carregou.', true, i));
        palco.append(el);
        return;
      }
      const id = idDoDrive(v.video);
      if (!id) {
        naoDeu('O endereço do vídeo não foi reconhecido.', false, i);
        return;
      }
      const quadro = document.createElement('iframe');
      quadro.src = `https://drive.google.com/file/d/${id}/preview`;
      quadro.title = `Vídeo: ${v.titulo}`;
      quadro.allow = 'autoplay; fullscreen';
      quadro.allowFullscreen = true;
      // O iframe de outro domínio não avisa quando falha: se não carregar a tempo,
      // a capa continua e oferecemos nova tentativa.
      espera = setTimeout(() => naoDeu('O vídeo está demorando. Tente de novo.', true, i), 12000);
      quadro.addEventListener('load', () => clearTimeout(espera));
      palco.append(quadro);
    }

    trilho.addEventListener('click', e => {
      const botao = e.target.closest('.capa-video');
      if (!botao || arrastou) return;
      const i = Number(botao.dataset.i);
      const v = VIDEOS[i];
      poster.src = `/assets/imagens/${v.capa}.webp`;
      poster.alt = v.alt;
      $('#player-olho').textContent = `${dois(i + 1)} / LIFESTYLE`;
      $('#player-titulo').textContent = v.titulo;
      tocar(i);
      abrir(player, botao);
    });
    player.addEventListener('close', limpar);
    $('.fechar', player).addEventListener('click', () => player.close());

    ir(0);
  }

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
