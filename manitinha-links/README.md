# Links da Manitinha

Endereço: <https://linksmanitinha.maninhocriativos.com.br> (projeto Cloudflare Pages `maninho-manitinha-links`).
HTML, CSS e JavaScript puros, sem etapa de build.

Publicar, na raiz do repositório: `npm run check` e `npm run deploy:manitinha-links`. O push na `main` **não** publica esta página.

Para trocar um botão, edite a lista em `public/index.html`: `data-pose` é a foto que aparece à esquerda no computador e `rosto-<pose>.webp` é a miniatura.
Trocou imagem? Use um nome novo (7 dias em cache). Mudou CSS ou JS? Aumente o `?v=` no HTML.
