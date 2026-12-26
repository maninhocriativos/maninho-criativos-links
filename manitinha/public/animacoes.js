/* Animações da página da Manitinha (estilos no fim do style.css).
   Se algo falhar ou a pessoa preferir menos movimento, a página fica parada e completa. */
(function () {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const POSES = [['pose-4', 'acenando'], ['pose-3', 'fazendo uma selfie'], ['pose-2', 'apresentando um perfume'], ['pose-1', 'com a mão na cintura']];
  const menos = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* Faíscas ou corações saindo do ponto do clique. */
  function soltar(x, y, dono, coracao) {
    if (menos || !dono.animate) return;
    for (let i = 0; i < (coracao ? 7 : 12); i++) {
      const f = document.createElement('i'), a = Math.random() * Math.PI * 2, r = 36 + Math.random() * 54;
      const dx = coracao ? (Math.random() - 0.5) * 90 : Math.cos(a) * r, dy = coracao ? -90 - Math.random() * 90 : Math.sin(a) * r;
      f.className = coracao ? 'faisca' : 'faisca luz';
      f.ariaHidden = 'true';
      if (coracao) f.textContent = '♥';
      dono.append(f);
      f.animate([
        { transform: `translate(${x - 8}px,${y - 8}px) scale(.4)`, opacity: 1 },
        { transform: `translate(${x - 8 + dx * 0.7}px,${y - 8 + dy * 0.7}px) scale(1.1)`, opacity: 1, offset: 0.5 },
        { transform: `translate(${x - 8 + dx}px,${y - 8 + dy}px) scale(.2)`, opacity: 0 },
      ], { duration: (coracao ? 1000 : 600) + Math.random() * 250, easing: 'cubic-bezier(.15,.7,.3,1)' }).finished.finally(() => f.remove());
    }
  }

  /* Clicar na personagem dos mascotes muda a pose (vale também sem animação). */
  const boneca = $('.personagem button'), retrato = $('img', boneca);
  let pose = 0, trocando = false;
  boneca.addEventListener('click', async e => {
    if (trocando) return;
    trocando = true;
    const [arquivo, como] = POSES[(pose + 1) % POSES.length], nova = new Image();
    nova.src = `/assets/imagens/${arquivo}.webp`;
    try {
      await nova.decode();
      pose = (pose + 1) % POSES.length;
      retrato.src = nova.src;
      boneca.setAttribute('aria-label', `Manitinha ${como}. Toque para mudar a pose`);
      const b = boneca.getBoundingClientRect();
      soltar(e.detail ? e.clientX : b.x + b.width / 2, e.detail ? e.clientY : b.y + b.height / 3, document.body, true);
      if (!menos) await retrato.animate([{ transform: 'scale(.94,.98)' }, { transform: 'translateY(-5%) scale(1.03,1.02)', offset: 0.45 }, { transform: 'none' }], { duration: 480, easing: 'ease-out' }).finished;
    } catch { /* sem a foto nova, fica a atual */ }
    trocando = false;
  });
  if (menos || !('IntersectionObserver' in window)) return;

  /* Surgem ao entrar na tela e pausam fora dela. */
  const grupos = ['.passos li', '.campanhas>.selo,.campanhas>.titulo,.campanhas>.texto', '.galeria li', '.campanhas .acoes', '.conheca .bloco>*', '.previa', '.publis .bloco>*', '.mascotes .bloco>*', '.personagem', '.estudio>img', '.estudio .bloco>*', '.cabeca>*', '.respostas article', '.outra'];
  const vigia = new IntersectionObserver(itens => itens.forEach(({ target, isIntersecting }) => {
    if (isIntersecting) target.classList.add('visto');
    target.classList.toggle('fora', !isIntersecting);
  }), { threshold: 0.06 });
  const colunas = getComputedStyle($('.galeria')).gridTemplateColumns.split(' ').length;
  for (const g of grupos) $$(g).forEach((el, i) => {
    el.classList.add('revela');
    el.style.setProperty('--i', g === '.galeria li' ? i % colunas : g === '.respostas article' ? 0 : i);
    vigia.observe(el);
  });
  [$('.aparelho'), $('.abertura')].forEach(el => vigia.observe(el));
  document.documentElement.classList.add('anima');

  /* Mouse: cartões inclinam, foto da abertura e celular acompanham. */
  if (matchMedia('(hover:hover) and (pointer:fine)').matches) {
    const seguir = (el, mover) => {
      let ultimo = null;
      el.addEventListener('pointermove', e => {
        if (!ultimo) requestAnimationFrame(() => { const b = el.getBoundingClientRect(); mover((ultimo.clientX - b.x) / b.width, (ultimo.clientY - b.y) / b.height, b); ultimo = null; });
        ultimo = e;
      }, { passive: true });
    };
    const por = (el, v) => { for (const k in v) el.style.setProperty(k, v[k]); };
    $$('.card').forEach(c => {
      seguir(c, (x, y, b) => por(c, { '--rx': `${((0.5 - y) * 9).toFixed(2)}deg`, '--ry': `${((x - 0.5) * 13).toFixed(2)}deg`, '--lx': `${(x * b.width).toFixed(0)}px`, '--ly': `${(y * b.height).toFixed(0)}px` }));
      c.addEventListener('pointerleave', () => por(c, { '--rx': '0deg', '--ry': '0deg' }));
    });
    const foto = $('.foto-abertura img'), aparelho = $('.aparelho');
    seguir($('.abertura'), (x, y) => por(foto, { '--mx': `${((0.5 - x) * 26).toFixed(1)}px`, '--my': `${((0.5 - y) * 16).toFixed(1)}px` }));
    seguir($('.publis'), (x, y) => por(aparelho, { '--mx': `${((x - 0.5) * 30).toFixed(1)}px`, '--my': `${((y - 0.5) * 20).toFixed(1)}px` }));
  }

  /* Cliques: faíscas nos botões e corações no celular. */
  document.addEventListener('click', e => {
    if (!e.detail) return; // teclado
    const b = e.target.closest('.botao, .enviar, .tela');
    if (b) soltar(e.clientX, e.clientY, $('dialog[open]') ? $('dialog[open]') : document.body, false);
    else if (e.target.closest('.aparelho')) soltar(e.clientX, e.clientY, document.body, true);
  });

  /* Janela do ensaio: a foto nova entra deslizando do lado certo. */
  const foto = $('#ensaio .foto img');
  let antes = 1;
  new MutationObserver(() => {
    const n = Number((foto.src.match(/-(\d)\.webp/) || [])[1] || 1);
    foto.style.setProperty('--lado', n < antes ? -1 : 1);
    antes = n;
    foto.classList.remove('troca');
    void foto.offsetWidth;
    foto.classList.add('troca');
  }).observe(foto, { attributeFilter: ['src'] });
})();
