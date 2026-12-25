/* Liga as animações da página de links (estilos no fim do style.css). */
(function () {
  if (!('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  // Cartões e equipe surgem ao entrar na tela e pausam fora dela.
  const blocos = document.querySelectorAll('.cartao, .foto, .sobre');
  blocos.forEach(b => b.classList.add('revela'));
  document.documentElement.classList.add('anima');
  const vigia = new IntersectionObserver(itens => itens.forEach(({ target, isIntersecting }) => {
    if (isIntersecting) target.classList.add('visto');
    target.classList.toggle('fora', !isIntersecting);
  }), { threshold: 0.08 });
  blocos.forEach(b => vigia.observe(b));
  const capa = document.querySelector('.capa');
  new IntersectionObserver(([c]) => capa.classList.toggle('fora', !c.isIntersecting)).observe(capa);

  // No computador, o retrato acompanha o mouse de leve.
  const retrato = document.querySelector('.retrato img');
  if (matchMedia('(hover:hover) and (pointer:fine)').matches) {
    capa.addEventListener('pointermove', e => {
      retrato.style.setProperty('--mx', `${((e.clientX / innerWidth - 0.5) * -22).toFixed(1)}px`);
      retrato.style.setProperty('--my', `${((e.clientY / innerHeight - 0.5) * -14).toFixed(1)}px`);
    }, { passive: true });
  }
})();
