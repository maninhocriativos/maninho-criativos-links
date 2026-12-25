/* Máscara e conferência de telefone brasileiro, usadas nos formulários públicos.
   O servidor repete a conferência em functions/api/leads.js. */
(function () {
  const DDDS = '11 12 13 14 15 16 17 18 19 21 22 24 27 28 31 32 33 34 35 37 38 41 42 43 44 45 46 47 48 49 51 53 54 55 61 62 63 64 65 66 67 68 69 71 73 74 75 77 79 81 82 83 84 85 86 87 88 89 91 92 93 94 95 96 97 98 99'.split(' ');

  // Só dígitos, sem o zero inicial e sem o código do Brasil.
  function digitos(valor) {
    let d = String(valor).replace(/\D/g, '').replace(/^0+/, '');
    if (d.startsWith('55') && (d.length > 11 || /^\s*\+/.test(valor))) d = d.slice(2);
    return d.slice(0, d[2] === '9' ? 11 : 10);
  }
  function formatar(valor) {
    const d = digitos(valor);
    if (!d) return '';
    if (d.length < 3) return '(' + d;
    const meio = d[2] === '9' ? 7 : 6;
    return `(${d.slice(0, 2)}) ${d.slice(2, meio)}${d.length > meio ? '-' + d.slice(meio) : ''}`;
  }
  function valido(valor) {
    const d = digitos(valor), numero = d.slice(2);
    return DDDS.includes(d.slice(0, 2)) && /^(9\d{8}|[2-5]\d{7})$/.test(numero)
      && !/^(\d)\1+$/.test(numero.slice(-8)) && !/(12345678|87654321)$/.test(numero);
  }
  // Formata enquanto a pessoa digita, sem tirar o cursor do lugar.
  function mascara(campo) {
    campo.addEventListener('input', () => {
      const fim = campo.selectionStart === campo.value.length;
      const antes = campo.value.slice(0, campo.selectionStart).replace(/\D/g, '').length;
      campo.value = formatar(campo.value);
      if (fim) return;
      let pos = 0;
      for (let vistos = 0; pos < campo.value.length && vistos < antes; pos++) if (/\d/.test(campo.value[pos])) vistos++;
      campo.setSelectionRange(pos, pos);
    });
  }
  window.Telefone = { formatar, valido, mascara };
})();
