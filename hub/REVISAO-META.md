# Revisão do aplicativo na Meta

Material para o envio do App Review. Os textos em inglês são para o revisor: copie e cole. O resto é o passo a passo de quem envia.

**Por que enviar:** sem a aprovação (Advanced Access), só chegam ao Hub mensagens de quem tem função no aplicativo. Cliente de fora só chega depois.

## 1. Antes de enviar

1. Publicar a versão nova do Hub, com as páginas de privacidade, termos e exclusão atualizadas.
2. No painel da Meta, na configuração do Login Unificado, incluir `instagram_manage_comments`. Depois reconectar os perfis no Hub.
3. Concluir a **verificação da empresa** (Business Verification). O nome e o endereço precisam bater com o documento enviado.
4. Em Configurações do app → Básico, conferir ícone, categoria, e-mail de contato e os três endereços:
   - Privacy Policy: `https://maninhohub.maninhocriativos.com.br/privacidade`
   - Terms of Service: `https://maninhohub.maninhocriativos.com.br/termos`
   - Data deletion instructions: `https://maninhohub.maninhocriativos.com.br/exclusao-de-dados`
5. **Usar de verdade cada permissão** nos 30 dias antes do envio: receber e responder um Direct, publicar uma foto, um story e um reel, responder um comentário.
6. Gravar o vídeo da seção 4.

Peça só as permissões que a configuração do Login Unificado já usa. Se a tela da Meta exigir outra como dependência (as de Página, por exemplo), use o texto do fim da seção 3.

## 2. About the app (reviewer)

> Maninho Hub is the integration panel of Maninho Criativos, a design studio in Manaus, Brazil. The studio connects its own Instagram professional accounts through Facebook Login for Business and uses the Hub to answer customers in Instagram Direct, publish approved content to its own profiles, and reply to comments on its own posts.
>
> The interface is in Brazilian Portuguese. English captions in the screencast explain every step.
>
> Automated replies: on accounts where it is turned on, a virtual assistant called Manitinha answers first. It introduces itself by name, never claims to be a human, and confirms it is a virtual assistant whenever someone asks. Our public privacy policy also explains it. People can ask for a human at any time. Prices, deadlines, payments and complaints are always handed to a person.
>
> The app never messages someone who has not written first, and the server blocks replies more than 24 hours after the person's last message.

## 3. One text per permission (reviewer)

**instagram_basic**

> We use this permission to identify the professional account the owner connected and show its username and picture on the "Perfis do Instagram" screen, so the team knows which account received each message. We also read the account's own recent posts, to show which post each comment belongs to. Without it, the owner could not confirm that the right account is connected.

**instagram_manage_messages**

> We use this permission to receive Direct messages sent to the connected account and to reply to them. Incoming messages (text, images, audio, video and files) appear on the "Conversas" screen with the sender's name, username and picture. A team member, or the virtual assistant, replies from the same account that received the message. Replies are only possible within 24 hours of the person's last message. Without it, the studio could not serve its customers from its own system.

**instagram_content_publish**

> We use this permission to publish a photo, story or reel to the owner's own connected account. Nothing is published automatically: the owner sees a preview with the media, the caption and the destination account, and must approve each post. The app publishes it once and then shows the link. Without it, the owner would have to leave the system to post content that is already approved.

**instagram_manage_comments**

> We use this permission to read comments on the connected account's own recent posts and reply to them. The feature is off by default and only the owner can turn it on. Questions about prices or orders are answered with an invitation to continue in Direct. Offensive comments are left for a person to handle. Comments are deleted from our database after 60 days. Without it, customer questions in comments would go unanswered.

**ads_read** (só se os anúncios entrarem no envio)

> We use this permission to show the owner the results of their own ad campaigns on the "Anúncios" screen: spend, impressions, link clicks, actions and conversations started, per ad and per placement. The access is read-only: the app never creates, edits or pauses ads. The numbers are aggregated, kept separate per company, and deleted when the owner disconnects the ad account. Without it, the owner could not see which ad brings conversations.

**Page permissions, only if Meta lists them as dependencies**

> The Instagram professional account is linked to a Facebook Page. We use this permission only to find that link and subscribe the account to message webhooks. We do not read or publish Page content.

## 4. Roteiro do vídeo

Tela cheia, 1080p ou mais, sem cortes no login. Se der, legenda em inglês. Use só perfis da Maninho e uma conta de teste: **nenhuma conversa de cliente real pode aparecer**.

| Cena | O que mostrar | Legenda em inglês |
|---|---|---|
| 1 | Entrar no Hub (senha escondida) | Signing in to Maninho Hub |
| 2 | Perfis do Instagram → conectar → tela da Meta com as permissões → confirmar | The owner connects the account through Facebook Login for Business |
| 3 | O perfil aparece com nome e foto | instagram_basic: the connected account is identified |
| 4 | No celular, a conta de teste manda texto, foto e áudio; tudo chega em Conversas | instagram_manage_messages: incoming messages |
| 5 | Responder pelo Hub e mostrar a resposta chegando no Instagram do celular | The reply arrives in Instagram Direct |
| 6 | A assistente se apresenta pelo nome e, perguntada, confirma que é virtual | The virtual assistant introduces itself and confirms it is virtual when asked |
| 7 | O dono recebe a prévia de uma foto, aprova, e ela aparece no perfil. Repetir com story e reel | instagram_content_publish: the owner approves each post |
| 8 | Ligar os comentários no CRM, comentar com a conta de teste e mostrar a resposta no Instagram | instagram_manage_comments: turned on by the owner |
| 9 | Desconectar o perfil e abrir a página de exclusão de dados | Disconnecting and data deletion |

## 5. Data handling (questionário da Meta)

- **Who processes the data:** Cloudflare (hosting, database, file storage, audio and document transcription) and Anthropic (virtual assistant). Both act as service providers.
- **Who is responsible:** Maninho Criativos, Brazil.
- **Is data sold, used for ads or used to train models by us:** no.
- **Security:** HTTPS only; Meta tokens encrypted with AES-256-GCM and never sent to the browser; webhook signature checked on every request; access restricted to the account owner.
- **Deletion:** when a message is deleted on Instagram and Meta notifies us, its content is deleted here. Comments are deleted after 60 days. Anyone can request deletion through the public page.
- **Public authority requests:** responda você, conforme o que a empresa de fato já recebeu ou pratica. Não invente.

## 6. Ponto em aberto: acesso do revisor

A caixa de conversas abre só para o proprietário, então uma conta comum de teste não mostra as conversas ao revisor. Não entregue a sua senha. Se a Meta exigir entrar no Hub, é preciso criar antes uma área de teste separada, só com conversas fictícias.

## 7. Depois da aprovação

- Refazer a checagem anual de uso de dados (Data Use Checkup).
- Permissão parada por muito tempo pode ser retirada pela Meta. Tire da configuração a que não for usada.
- Mudou o que o Hub faz com os dados? Mude a página de privacidade no mesmo dia.
