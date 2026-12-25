# Site principal da Maninho Criativos

No ar em <https://www.maninhocriativos.com.br> (projeto Cloudflare Pages `maninho-criativos`).
HTML, CSS e JavaScript puros, sem etapa de build.

| Caminho | O que é |
|---|---|
| `public/index.html` | página principal |
| `public/style.css` | estilos; as medidas de cada tela ficam no topo |
| `public/script.js` | janela do vídeo |
| `public/404.html` | página não encontrada |
| `public/assets/imagens` | fotos e imagem de compartilhamento |
| `public/assets/icones` | ícones, sombras e favicon (SVG) |
| `public/assets/fontes` | Montserrat |
| `public/_headers` | segurança e cache |
| `functions/_middleware.js` | leva o endereço sem www para o www |
| `wrangler.toml` | configuração própria do projeto; não apagar |

## Publicar

Na raiz do repositório:

```bash
npm run check
npm run deploy:site
```

O push na `main` **não** publica este site.

## Mudanças comuns

- **Vídeo:** crie `public/assets/videos`, coloque o arquivo lá e o caminho em `data-video`, no `index.html`. Limite do Pages: 25 MB por arquivo.
- **Trocar imagem:** use um nome novo; as antigas ficam 7 dias em cache.
- **CSS ou JS:** aumente o número em `?v=` no HTML.
