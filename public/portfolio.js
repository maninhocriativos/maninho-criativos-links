/* Portfólio: demonstração do CRM, prévias dos sites, janelas e movimento.
   Precisa vir antes de formulario.js, que também escuta o botão da janela. */
(function () {
  const P = '/assets/portfolio/';
  const ensaio = (titulo, ...n) => ({ tipo: 'ensaios', titulo, pedir: 'Quero um ensaio', servico: 'Ensaios com IA', nota: 'Role para ver todas as fotos', w: 800, h: 1000, fotos: n.map(i => `/ensaio/foto-${i}.webp`) });
  const campanha = (titulo, id) => ({ tipo: 'manitinhas', titulo, pedir: 'Quero uma campanha', servico: 'Campanha com a Manitinha', nota: 'Deslize para ver as 3 fotos', w: 500, h: 1001, fotos: [1, 2, 3].map(i => `${P}${id}-${i}.webp`) });
  const galerias = {
    alfaiataria: ensaio('Alfaiataria', 7, 5, 9, 8, 12, 13, 14, 15, 33, 36, 37, 43, 44, 45, 47, 48),
    noite: ensaio('Noite', 21, 1, 19, 20, 22, 23, 24, 25, 26, 27),
    pb: ensaio('Preto e branco', 2, 3, 4, 6, 10, 11, 16, 17, 18, 32, 34, 35, 38, 39, 40, 41, 42, 46),
    brasil: ensaio('Brasil', 28, 29, 30, 31),
    perfumaria: campanha('Perfumaria', 'perfumaria'),
    musica: campanha('Música', 'musica'),
    heroina: campanha('Heroína', 'heroina'),
    academia: { tipo: 'pecas', titulo: 'Personal e academia', w: 1080, h: 1350, fotos: [1, 2, 3, 4, 5, 6].map(i => `${P}arte-${i}-g.webp`), mini: [1, 2, 3, 4, 5, 6].map(i => `${P}arte-${i}.webp`) },
  };

  /* ---------- Demonstração do CRM (só na tela: não envia nem grava nada) ---------- */
  const abas = [...document.querySelectorAll('[role=tab]')];
  function etapa(aba, foco) {
    abas.forEach(a => {
      const ativa = a === aba;
      a.setAttribute('aria-selected', ativa);
      a.tabIndex = ativa ? 0 : -1;
      const tela = document.getElementById(a.getAttribute('aria-controls'));
      tela.hidden = !ativa;
      tela.classList.toggle('troca', ativa);
    });
    if (foco) aba.focus();
  }
  abas.forEach((a, i) => {
    a.addEventListener('click', () => etapa(a));
    a.addEventListener('keydown', e => {
      const alvo = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: abas.length - 1 }[e.key];
      if (alvo === undefined) return;
      e.preventDefault();
      etapa(abas[(alvo + abas.length) % abas.length], true);
    });
  });
  document.querySelectorAll('[data-etapa]').forEach(b => b.addEventListener('click', () => etapa(document.getElementById('e-' + b.dataset.etapa), true)));

  /* ---------- Exemplos do CRM ---------- */
  document.querySelectorAll('[data-exemplo]').forEach(b => b.addEventListener('click', () => document.getElementById(b.dataset.exemplo).showModal()));
  document.querySelectorAll('.exemplo').forEach(d => d.addEventListener('click', e => { if (e.target === d || e.target.closest('.fecha')) d.close(); }));

  /* No toque, a prévia só rola depois do primeiro toque, para não prender a página. */
  const previas = document.querySelectorAll('.previa');
  document.addEventListener('click', e => previas.forEach(p => p.classList.toggle('ativa', p.contains(e.target))));

  /* ---------- Janela de imagens ---------- */
  const janela = document.querySelector('.galeria');
  const fotos = janela.querySelector('.gal-fotos');
  const nota = janela.querySelector('.gal-pe p');
  const minis = janela.querySelector('.miniaturas');
  const pedir = janela.querySelector('.pedir');
  let atual, item = 0;

  function imagem(src, i) {
    const img = new Image(atual.w, atual.h);
    img.loading = i > 1 ? 'lazy' : 'eager';
    img.alt = `${atual.titulo}, imagem ${i + 1} de ${atual.fotos.length}`;
    img.src = src;
    return img;
  }
  function peca(i) {
    const total = atual.fotos.length;
    item = (i + total) % total;
    fotos.replaceChildren(imagem(atual.fotos[item], item));
    nota.textContent = `0${item + 1}  /  0${total}`;
    [...minis.children].forEach((m, n) => m.setAttribute('aria-current', n === item));
    new Image().src = atual.fotos[(item + 1) % total];
  }
  function abrir(id, i) {
    atual = galerias[id];
    janela.className = 'galeria ' + atual.tipo;
    janela.querySelector('h2').textContent = atual.titulo;
    janela.querySelector('.olho').textContent = atual.tipo === 'ensaios' ? `ENSAIOS COM IA  /  ${atual.fotos.length} FOTOS` : '';
    if (atual.pedir) {
      pedir.textContent = atual.pedir;
      pedir.dataset.abrir = `Portfólio: ${atual.titulo}`;
      pedir.dataset.servico = atual.servico;
    }
    minis.replaceChildren(...(atual.mini || []).map((src, n) => {
      const m = document.createElement('button');
      m.type = 'button';
      m.setAttribute('aria-label', `Ver peça ${n + 1}`);
      const img = new Image(56, 70);
      img.alt = '';
      img.src = src;
      m.append(img);
      m.addEventListener('click', () => peca(n));
      return m;
    }));
    if (atual.tipo === 'pecas') peca(i);
    else { fotos.replaceChildren(...atual.fotos.map(imagem)); nota.textContent = atual.nota; }
    janela.showModal();
    fotos.scrollTo(0, 0);
  }
  document.querySelectorAll('[data-galeria]').forEach(b => b.addEventListener('click', () => { b.querySelector('button')?.focus(); abrir(b.dataset.galeria, 0); }));
  janela.querySelectorAll('[data-passo]').forEach(b => b.addEventListener('click', () => peca(item + Number(b.dataset.passo))));
  janela.addEventListener('keydown', e => {
    const passo = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (passo && atual.tipo === 'pecas') peca(item + passo);
  });
  janela.querySelector('.fechar').addEventListener('click', () => janela.close());
  janela.addEventListener('click', e => { if (e.target === janela) janela.close(); });
  pedir.addEventListener('click', () => janela.close());

  /* ---------- Movimento ---------- */
  if (!('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const blocos = document.querySelectorAll('.atalhos, .capitulo, .site, .projeto, .pulso, .mais, .convite-crm, .manitinha, .campanha, .ensaio, .processo li, .sobre > *, .orcamento > *');
  const vigia = new IntersectionObserver(itens => itens.forEach(({ target, isIntersecting }) => {
    if (isIntersecting) target.classList.add('visto');
    target.classList.toggle('fora', !isIntersecting);
  }), { threshold: 0.06 });
  blocos.forEach(b => { b.classList.add('revela'); vigia.observe(b); });
  const capa = document.querySelector('.capa');
  new IntersectionObserver(([c]) => capa.classList.toggle('fora', !c.isIntersecting)).observe(capa);
  if (matchMedia('(hover:hover) and (pointer:fine)').matches) {
    const dupla = document.querySelector('.dupla-capa');
    capa.addEventListener('pointermove', e => { dupla.style.translate = `${((e.clientX / innerWidth - 0.5) * -14).toFixed(1)}px`; }, { passive: true });
  }
})();
