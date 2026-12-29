/* Aplica o tema antes de a página aparecer, para não piscar. Mesma regra do CRM. */
try {
  const tema = localStorage.getItem('tema');
  if (tema ? tema === 'escuro' : matchMedia('(prefers-color-scheme: dark)').matches) document.documentElement.classList.add('dark');
} catch { /* sem armazenamento: fica no claro */ }
