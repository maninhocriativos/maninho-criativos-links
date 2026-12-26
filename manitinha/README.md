# Página da Manitinha

Endereço: <https://manitinha.maninhocriativos.com.br> (projeto Cloudflare Pages `maninho-manitinha`).
HTML, CSS e JavaScript puros, sem etapa de build. Design: Figma "Maninho-criativos", página "Manitinha • Campanhas e mascotes 3D".

| Caminho | O que é |
|---|---|
| `public/index.html` | página; os ensaios estão nos `data-*` de cada cartão |
| `public/style.css` | estilos; as medidas de cada tela ficam no topo |
| `public/script.js` | carrossel, ensaios e os quatro formulários |
| `public/assets/imagens` | `<ensaio>-1..3` são as fotos; `pose-1..4`, o carrossel |
| `public/_headers` | segurança e cache |
| `wrangler.toml` | configuração própria do projeto; não apagar |

## Publicar

Na raiz do repositório: `npm run check` e `npm run deploy:manitinha`. O push na `main` **não** publica esta página.

## Formulários

Enviam para `https://links.maninhocriativos.com.br/api/leads` (`functions/api/leads.js`) e aparecem em Orçamentos, no CRM.
Formulário novo precisa da origem nos dois lugares: `FORMS` em `script.js` e `FORMULARIOS` em `leads.js`.

Trocou imagem? Use um nome novo (7 dias em cache). Mudou CSS ou JS? Aumente o `?v=` no HTML.
