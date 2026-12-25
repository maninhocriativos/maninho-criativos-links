/* Janela "Conte sua ideia": todo botão com data-abrir a abre, na página de links,
   no portfólio e no site principal. O pedido vai para /api/leads deste domínio e
   aparece no CRM da equipe. Em um link, o endereço só vale se este arquivo falhar. */
(function () {
  const base = new URL(document.currentScript.src).origin;
  const botoes = document.querySelectorAll('[data-abrir]');
  if (!botoes.length) return;

  // Mesmos textos de BUDGETS em functions/api/leads.js.
  const faixas = ['Até R$ 500', 'R$ 500 a R$ 1.000', 'R$ 1.000 a R$ 3.000', 'R$ 3.000 a R$ 5.000', 'R$ 5.000 a R$ 10.000', 'Acima de R$ 10.000'];

  const campo = (id, rotulo, controle) => `
    <div class="campo campo-${id}">
      <div class="linha"><label for="p-${id}">${rotulo}</label><span class="falha" id="e-${id}"></span></div>
      ${controle.replace('>', ` id="p-${id}" name="${id}" aria-describedby="e-${id}" aria-required="true">`)}
    </div>`;

  const janela = document.createElement('dialog');
  janela.className = 'pedido';
  janela.setAttribute('aria-labelledby', 'j-titulo');
  janela.innerHTML = `
    <div class="topo"><span>MANINHO CRIATIVOS</span><button type="button" class="sair" data-fechar aria-label="Fechar">×</button></div>
    <form novalidate>
      <h2 id="j-titulo">Conte sua ideia</h2>
      <p>Deixe seus dados para conversarmos sobre o seu projeto e prepararmos um orçamento.</p>
      <fieldset class="campos">
        ${campo('name', 'Nome', '<input type="text" maxlength="100" autocomplete="name" placeholder="Nome e sobrenome">')}
        ${campo('phone', 'Telefone', '<input type="tel" inputmode="numeric" maxlength="30" autocomplete="tel" placeholder="(00) 00000-0000">')}
        ${campo('email', 'E-mail', '<input type="email" inputmode="email" maxlength="120" autocomplete="email" autocapitalize="none" spellcheck="false" placeholder="voce@email.com">')}
        ${campo('instagram', 'Instagram', '<input type="text" maxlength="100" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="@seuperfil">')}
        ${campo('budget', 'Orçamento', `<select><option value="">Quanto quer investir?</option>${faixas.map(f => `<option>${f}</option>`).join('')}</select>`)}
        ${campo('message', 'Mensagem', '<textarea maxlength="2000" placeholder="O que você precisa para o seu projeto?"></textarea>')}
      </fieldset>
      <p class="aviso" role="alert"></p>
      <button type="submit" class="botao">Enviar pedido</button>
    </form>
    <div class="recebido" hidden>
      <span class="ok"><img src="${base}/assets/links/sucesso.svg" alt=""></span>
      <div><h2 tabindex="-1">Pedido recebido!</h2>
      <p>Nossa equipe vai entrar em contato pelo telefone informado para conversar sobre seu projeto.</p></div>
      <button type="button" class="botao" data-fechar>Fechar</button>
    </div>`;
  document.body.appendChild(janela);

  const form = janela.querySelector('form');
  const recebido = janela.querySelector('.recebido');
  const aviso = janela.querySelector('.aviso');
  const enviar = form.querySelector('[type=submit]');
  const campos = ['name', 'phone', 'email', 'instagram', 'budget', 'message'].map(n => form.elements[n]);
  Telefone.mascara(form.elements.phone);
  let origem = {}, pedido = null, enviando = false;

  // Mesmas regras do servidor (functions/api/leads.js), para avisar antes de enviar.
  const regras = {
    name: v => !v ? 'Informe seu nome' : /^\p{L}[\p{L}'’.-]*(\s+[\p{L}'’.-]+)+$/u.test(v) ? '' : 'Informe nome e sobrenome',
    phone: v => !v ? 'Informe o telefone' : Telefone.valido(v) ? '' : 'Número inválido',
    email: v => !v ? 'Informe o e-mail' : /^[a-z0-9_+-]+(\.[a-z0-9_+-]+)*@([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,24}$/i.test(v) ? '' : 'E-mail inválido',
    instagram: v => {
      if (!v) return 'Informe seu perfil';
      const u = v.replace(/^(?:https?:\/\/)?(?:www\.|m\.)?instagram\.com\//i, '').replace(/^@/, '').replace(/[/?#].*$/, '');
      return /^(?=.*[a-z0-9])[a-z0-9._]{1,30}$/i.test(u) ? '' : 'Perfil inválido';
    },
    budget: v => v ? '' : 'Escolha uma',
    message: v => !v ? 'Conte o que você precisa' : (v.match(/\p{L}/gu) || []).length >= 10 ? '' : 'Conte um pouco mais',
  };
  function marcar(el, erro) {
    el.setAttribute('aria-invalid', String(!!erro));
    document.getElementById('e-' + el.name).textContent = erro;
  }
  function conferir(el) {
    const erro = regras[el.name](el.value.trim());
    marcar(el, erro);
    return !erro;
  }
  const novoId = () => crypto.randomUUID ? crypto.randomUUID()
    : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));

  botoes.forEach(b => b.addEventListener('click', e => {
    e.preventDefault();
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

  // Avisa assim que a pessoa sai de um campo preenchido errado.
  campos.forEach(el => el.addEventListener('change', () => { if (el.value.trim()) conferir(el); }));

  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (enviando) return;
    const errados = campos.filter(el => !conferir(el));
    if (errados.length) {
      aviso.textContent = errados.some(el => !el.value.trim()) ? 'Preencha todos os campos para enviar.' : 'Confira os campos destacados.';
      errados[0].focus();
      return;
    }
    // O identificador só muda depois de confirmado: tentar de novo não duplica.
    pedido = pedido || novoId();
    enviando = true;
    aviso.textContent = '';
    enviar.disabled = true;
    enviar.textContent = 'Enviando…';
    const valores = Object.fromEntries(campos.map(el => [el.name, el.value.trim()]));
    let recusado = null;
    campos.forEach(el => { el.readOnly = true; });
    form.elements.budget.disabled = true;
    const limite = new AbortController();
    const relogio = setTimeout(() => limite.abort(), 15000);
    try {
      const res = await fetch(`${base}/api/leads`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: limite.signal,
        body: JSON.stringify({ request_id: pedido, page: document.body.dataset.page, ...origem, ...valores }),
      });
      const dados = await res.json();
      if (res.status === 400 && regras[dados.field]) recusado = dados;
      if (!res.ok || dados.ok !== true) throw new Error('recusado');
      pedido = null;
      form.reset();
      form.hidden = true;
      recebido.hidden = false;
      janela.scrollTop = 0;
      recebido.querySelector('h2').focus();
      enviar.textContent = 'Enviar pedido';
    } catch {
      aviso.textContent = recusado ? 'Confira os campos destacados.' : 'Não foi possível enviar. Seus dados continuam aqui. Tente novamente.';
      enviar.textContent = recusado ? 'Enviar pedido' : 'Tentar novamente';
    } finally {
      clearTimeout(relogio);
      enviando = false;
      enviar.disabled = false;
      campos.forEach(el => { el.readOnly = false; });
      form.elements.budget.disabled = false;
      if (recusado) {
        marcar(form.elements[recusado.field], recusado.error);
        form.elements[recusado.field].focus();
      }
    }
  });
})();
