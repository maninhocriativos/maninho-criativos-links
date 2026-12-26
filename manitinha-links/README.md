# Links da Manitinha

Endereço: <https://linksmanitinha.maninhocriativos.com.br> (projeto Cloudflare Pages `maninho-manitinha-links`).
HTML, CSS e JavaScript puros, sem etapa de build.

Publicar, na raiz do repositório: `npm run check` e `npm run deploy:manitinha-links`. O push na `main` **não** publica esta página.

Feita a partir da página "Manitinha • Links" do Figma "Maninho-criativos".

- **Campanhas:** cada cartão em `public/index.html` tem `data-ensaio`; as fotos são `<ensaio>-1.webp` a `-3.webp`.
- **Formulários:** contratar, mascote e prompts vão para `links.maninhocriativos.com.br/api/leads` e aparecem em Orçamentos no CRM. São os mesmos da página `manitinha/`: mudou em uma, mude na outra.

Trocou imagem? Use um nome novo (7 dias em cache). Mudou CSS ou JS? Aumente o `?v=` no HTML.
