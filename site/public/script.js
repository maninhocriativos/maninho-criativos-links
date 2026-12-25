// Janela do vídeo de apresentação. Enquanto data-video estiver vazio, a capa
// avisa que o vídeo está em produção, em vez de um botão que não faz nada.
const capa = document.querySelector('.capa');
const janela = document.querySelector('.janela');

capa.addEventListener('click', () => {
  const endereco = capa.dataset.video;
  if (endereco && !janela.querySelector('video')) {
    const video = document.createElement('video');
    video.src = endereco;
    video.controls = true;
    video.playsInline = true;
    janela.querySelector('.em-breve').replaceWith(video);
  }
  janela.showModal();
  janela.querySelector('video')?.play().catch(() => {});
});

janela.querySelector('.fechar').addEventListener('click', () => janela.close());
janela.addEventListener('click', evento => { if (evento.target === janela) janela.close(); });
janela.addEventListener('close', () => janela.querySelector('video')?.pause());
