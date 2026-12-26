/* A Manitinha troca de pose conforme o botão. Sem JavaScript a página funciona igual, com uma pose só. */
(function () {
  const figura = document.getElementById('figura'), links = document.querySelectorAll('.links a');
  const menos = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const larga = matchMedia('(min-width: 900px)');
  const POSES = ['pose-4', 'pose-2', 'pose-3', 'pose-1'];
  let querida = 'pose-4';

  async function pose(nome) {
    querida = nome;
    let img = figura.querySelector(`[data-pose="${nome}"]`);
    if (!img) {
      img = new Image(506, 1012);
      img.dataset.pose = nome;
      img.alt = '';
      img.src = `/assets/imagens/${nome}.webp`;
      figura.append(img);
      await img.decode().catch(() => img.remove());
    }
    // Enquanto a foto carregava, a pessoa pode ter passado para outro botão.
    if (querida !== nome || !img.isConnected) return;
    figura.querySelectorAll('img').forEach(i => i.classList.toggle('ativa', i === img));
  }

  links.forEach(a => {
    a.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse' && larga.matches) pose(a.dataset.pose); });
    a.addEventListener('focus', () => { if (larga.matches) pose(a.dataset.pose); });
  });
  document.querySelector('.links').addEventListener('pointerleave', () => { if (larga.matches) pose('pose-4'); });

  figura.addEventListener('click', e => {
    pose(POSES[(POSES.indexOf(querida) + 1) % POSES.length]);
    if (menos || !figura.animate) return;
    const b = figura.getBoundingClientRect(), x = e.detail ? e.clientX - b.left : b.width / 2, y = e.detail ? e.clientY - b.top : b.height / 4;
    for (let i = 0; i < 8; i++) {
      const c = document.createElement('i'), dx = (Math.random() - 0.5) * 120, dy = -90 - Math.random() * 110;
      c.className = 'coracao'; c.textContent = '♥'; c.ariaHidden = 'true';
      figura.append(c);
      c.animate([
        { transform: `translate(${x - 12}px,${y - 12}px) scale(.4)`, opacity: 1 },
        { transform: `translate(${x - 12 + dx * 0.7}px,${y - 12 + dy * 0.7}px) scale(1.1)`, opacity: 1, offset: 0.5 },
        { transform: `translate(${x - 12 + dx}px,${y - 12 + dy}px) scale(.3)`, opacity: 0 },
      ], { duration: 900 + Math.random() * 300, easing: 'cubic-bezier(.15,.7,.3,1)' }).finished.finally(() => c.remove());
    }
  });
})();
