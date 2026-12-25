/* Janela "Conte sua ideia": todo botão com data-abrir a abre.
   O pedido vai para /api/leads e aparece no CRM da equipe. */
(function () {
  const botoes = document.querySelectorAll('[data-abrir]');
  if (!botoes.length) return;

  const campo = (id, rotulo, controle) => `
    <div class="campo">
      <div class="linha"><label for="p-${id}">${rotulo}</label><span class="erro" id="e-${id}"></span></div>
      ${controle.replace('>', ` id="p-${id}" name="${id}" aria-describedby="e-${id}" aria-required="true">`)}
    </div>`;

  const janela = document.createElement('dialog');
  janela.className = 'janela';
  janela.setAttribute('aria-labelledby', 'j-titulo');
  janela.innerHTML = `
    <div class="topo"><span>MANINHO CRIATIVOS</span><button type="button" class="fechar" data-fechar aria-label="Fechar">×</button></div>
    <form novalidate>
      <h2 id="j-titulo">Conte sua ideia</h2>
      <p>Deixe seus dados para conversarmos sobre o seu projeto e prepararmos um orçamento.</p>
      <fieldset class="campos">
        ${campo('name', 'Nome', '<input type="text" maxlength="100" autocomplete="name" placeholder="Seu nome completo">')}
        ${campo('phone', 'Telefone com DDD', '<input type="tel" inputmode="tel" maxlength="30" autocomplete="tel" placeholder="(00) 00000-0000">')}
        ${campo('instagram', 'Perfil do Instagram', '<input type="text" maxlength="100" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="@seuperfil">')}
        ${campo('message', 'Mensagem', '<textarea maxlength="2000" placeholder="O que você precisa para o seu projeto?"></textarea>')}
      </fieldset>
      <p class="aviso" role="alert"></p>
      <button type="submit" class="botao">Enviar pedido</button>
    </form>
    <div class="recebido" hidden>
      <span class="ok"><img src="/assets/links/sucesso.svg" alt=""></span>
      <div><h2 tabindex="-1">Pedido recebido!</h2>
      <p>Nossa equipe vai entrar em contato pelo telefone informado para conversar sobre seu projeto.</p></div>
      <button type="button" class="botao" data-fechar>Fechar</button>
    </div>`;
  document.body.appendChild(janela);

  const form = janela.querySelector('form');
  const recebido = janela.querySelector('.recebido');
  const aviso = janela.querySelector('.aviso');
  const enviar = form.querySelector('[type=submit]');
  const campos = ['name', 'phone', 'instagram', 'message'].map(n => form.elements[n]);
  let origem = {}, pedido = null, enviando = false;

  // Mesmas regras do servidor (functions/api/leads.js), para avisar antes de enviar.
  const regras = {
    name: v => v ? '' : 'Informe seu nome',
    phone: v => {
      if (!v) return 'Informe seu telefone';
      const n = v.replace(/\D/g, '').replace(/^0+/, '');
      const ok = /^[+\d\s().-]+$/.test(v) && (/^\+(?!55)/.test(v) ? n.length >= 8 && n.length <= 15 : /^(55)?[1-9]{2}\d{8,9}$/.test(n));
      return ok ? '' : 'Confira o número com DDD';
    },
    instagram: v => {
      if (!v) return 'Informe seu perfil';
      const u = v.replace(/^(?:https?:\/\/)?(?:www\.|m\.)?instagram\.com\//i, '').replace(/^@/, '').replace(/[/?#].*$/, '');
      return /^[a-z0-9._]{1,30}$/i.test(u) ? '' : 'Confira o perfil';
    },
    message: v => v ? '' : 'Conte o que você precisa',
  };
  function conferir(el) {
    const erro = regras[el.name](el.value.trim());
    el.setAttribute('aria-invalid', String(!!erro));
    document.getElementById('e-' + el.name).textContent = erro;
    return !erro;
  }
  const novoId = () => crypto.randomUUID ? crypto.randomUUID()
    : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));

  botoes.forEach(b => b.addEventListener('click', () => {
    if (!enviando) origem = { origin: b.dataset.abrir, service: b.dataset.servico || '' };
    if (!recebido.hidden) { recebido.hidden = true; form.hidden = false; }
    janela.showModal();
    janela.scrollTop = 0;
    if (matchMedia('(hover:hover)').matches) campos[0].focus();
  }));
  janela.addEventListener('click', e => {
    if (e.target.closest('[data-fechar]')) janela.close();
  });
  campos.forEach(el => el.addEventListener('input', () => {
    if (el.getAttribute('aria-invalid') !== 'true') return;
    if (conferir(el) && !campos.some(c => c.getAttribute('aria-invalid') === 'true')) aviso.textContent = '';
  }));

  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (enviando) return;
    const errados = campos.filter(el => !conferir(el));
    if (errados.length) {
      aviso.textContent = errados.some(el => !el.value.trim()) ? 'Preencha os quatro campos para enviar.' : 'Confira os campos destacados.';
      errados[0].focus();
      return;
    }
    // O identificador só muda depois de confirmado: tentar de novo não duplica.
    pedido = pedido || novoId();
    enviando = true;
    aviso.textContent = '';
    enviar.disabled = true;
    enviar.textContent = 'Enviando…';
    campos.forEach(el => { el.readOnly = true; });
    const limite = new AbortController();
    const relogio = setTimeout(() => limite.abort(), 15000);
    try {
      const res = await fetch('/api/leads', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: limite.signal,
        body: JSON.stringify({ request_id: pedido, page: 'links', ...origem, ...Object.fromEntries(campos.map(el => [el.name, el.value.trim()])) }),
      });
      const dados = await res.json();
      if (!res.ok || dados.ok !== true) throw new Error('recusado');
      pedido = null;
      form.reset();
      form.hidden = true;
      recebido.hidden = false;
      janela.scrollTop = 0;
      recebido.querySelector('h2').focus();
      enviar.textContent = 'Enviar pedido';
    } catch {
      aviso.textContent = 'Não foi possível enviar. Seus dados continuam aqui. Tente novamente.';
      enviar.textContent = 'Tentar novamente';
    } finally {
      clearTimeout(relogio);
      enviando = false;
      enviar.disabled = false;
      campos.forEach(el => { el.readOnly = false; });
    }
  });
})();
