# Links da Manitinha

Endereço: <https://linksmanitinha.maninhocriativos.com.br> (projeto Cloudflare Pages `maninho-manitinha-links`).
HTML, CSS e JavaScript puros, sem etapa de build.

Publicar, na raiz do repositório: `npm run check` e `npm run deploy:manitinha-links`. O push na `main` **não** publica esta página.

Feita a partir da página "Manitinha • Links" do Figma "Maninho-criativos".

- **Campanhas:** cada cartão em `public/index.html` tem `data-ensaio`; as fotos são `<ensaio>-1.webp` a `-3.webp`.
- **Formulários:** contratar, mascote e prompts vão para `links.maninhocriativos.com.br/api/leads` e aparecem em Orçamentos no CRM. São os mesmos da página `manitinha/`: mudou em uma, mude na outra.

## Vídeos verticais

O vídeo é gravado, posto no Google Drive e **importado uma vez** para o nosso bucket R2. Depois disso o Drive sai do caminho: quem serve o arquivo é esta própria página.

Por que importar, e não apontar para o Drive a cada visualização: buscar no Drive toda vez faz o Google estrangular o tráfego (*"download quota exceeded"*) e o vídeo simplesmente para de abrir. Aqui o Drive é lido **uma vez só**.

**Para publicar um vídeo:**

1. No Drive, deixe o arquivo como **"qualquer pessoa com o link"**.
2. No painel do site de links, importe: `POST /api/admin/manitinha-videos` com `{ "nome": "sol-de-verao", "link": "<link do Drive>" }`. A resposta traz o endereço final.
3. Cole esse endereço (`/video/sol-de-verao.mp4`) no campo `video` do item correspondente em `public/script.js` (constante `VIDEOS`, na ordem do carrossel).
4. Aumente o `?v=` do `script.js` no `index.html` e publique.

Enquanto `video` estiver vazio, a capa abre com **"Vídeo em breve"** — é o estado de hoje, e é proposital.

**Onde cada coisa mora**

| | |
|---|---|
| Importar do Drive | `functions/api/admin/manitinha-videos.js` (no site de links, protegido por login) |
| Servir o vídeo | `manitinha-links/functions/video/[arquivo].js`, do R2, com suporte a `Range` |
| Bucket | `maninho-criativos-storage`, prefixo `manitinha-videos/` (o mesmo bucket do Hub, com prefixo próprio) |

O `Range` não é enfeite: é o que deixa arrastar a linha do tempo e faz o Safari começar a tocar.

**Travas que já estão lá:** o importador confere o `content-type` do que o Google devolveu. O Drive responde **200 com uma página HTML** quando o arquivo não está público — gravar esse HTML como se fosse o vídeo seria pior do que falhar, então a importação recusa e diz o motivo. Arquivo acima de 300 MB também é recusado antes de gravar. Há teste cobrindo os dois casos.

**Se o Drive recusar o download:** configure o secret `GOOGLE_API_KEY` (uma chave de API do Google Cloud com a Drive API ligada) no projeto Pages do site de links. Com ela, o importador usa `files.get?alt=media`, que é o caminho oficial e não esbarra no aviso de antivírus dos arquivos grandes. Sem a chave ele tenta o endereço público, que funciona para arquivo pequeno.

**Alternativa, se um dia quiser voltar ao Drive ao vivo:** colar o link do Drive direto no campo `video` ainda funciona — mas aí o player é o do Google, dentro de um iframe, e os controles são dele, não nossos. A CSP em `public/_headers` libera `frame-src https://drive.google.com` para esse caso.

Trocou imagem? Use um nome novo (7 dias em cache). Mudou CSS ou JS? Aumente o `?v=` no HTML.
