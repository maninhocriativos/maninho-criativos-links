// Cliente da Graph API e lógica pura do Instagram Direct.
//
// Confirmado na documentação da Meta (dezembro de 2026):
//   • No Login Unificado, graph.instagram.com e tokens de usuário do Instagram
//     NÃO funcionam: é graph.facebook.com com token de usuário do sistema da
//     integração empresarial.
//   • O campo de webhook é "messages" e exige instagram_manage_messages.
//   • A verificação do webhook usa hub.mode=subscribe, hub.challenge e
//     hub.verify_token; o POST vem com X-Hub-Signature-256: sha256=<hex>.
//   • A janela de resposta padrão é de 24 h, e pode chegar a 7 dias quando a
//     primeira mensagem vem de anúncio Click-to-Direct.
//
// Dois pontos a documentação NÃO fecha e que ficam configuráveis, com pendência
// visível no painel:
//   • a URL do diálogo em fluxo de redirecionamento (a doc mostra o SDK JS com
//     config_id) — por isso existe o campo "dialogo_url";
//   • o endpoint de envio no Login Unificado — usamos graph.facebook.com por
//     coerência com a regra acima, e o host é configurável.

import { HttpError } from '../../../functions/api/_utils.js';

export const HOST_GRAPH = 'https://graph.facebook.com';
export const JANELA_PADRAO_HORAS = 24;
export const JANELA_ANUNCIO_HORAS = 24 * 7;
export const PERMISSOES = ['instagram_basic', 'instagram_manage_messages'];
/** Para que serve cada permissão. A tela, a política de privacidade e a revisão da Meta contam a mesma história. */
export const USOS = [
  { permissao: 'instagram_basic', titulo: 'Reconhecer o perfil', para: 'Mostrar qual perfil está ligado e as publicações dele.' },
  { permissao: 'instagram_manage_messages', titulo: 'Conversar no Direct', para: 'Receber as mensagens e responder dentro de 24 horas.' },
  { permissao: 'instagram_content_publish', titulo: 'Publicar', para: 'Pôr no ar foto, story e reel que o dono aprovou.' },
  { permissao: 'instagram_manage_comments', titulo: 'Comentários', para: 'Ler e responder comentários nas publicações do próprio perfil.' },
  { permissao: 'ads_read', titulo: 'Ler anúncios', para: 'Mostrar gasto, cliques e resultado das campanhas da própria empresa.' },
  { permissao: 'ads_management', titulo: 'Editar anúncios', para: 'Mudar as campanhas da própria empresa quando o dono pedir. A edição ainda não existe no Hub.' },
  { permissao: 'business_management', titulo: 'Portfólio da empresa', para: 'Encontrar as contas de anúncios que a empresa liberou.' },
];

/** Normaliza a versão da Graph API. Aceita "27.0", "v27.0" e devolve "v27.0". */
export function versaoGraph(valor) {
  const texto = String(valor || '').trim().replace(/^v/i, '');
  return /^\d+\.\d+$/.test(texto) ? `v${texto}` : 'v27.0';
}

/**
 * URL da tela oficial da Meta.
 *
 * Se o administrador colou a URL gerada pelo painel, ela é usada e só
 * recebe redirect_uri e state — nunca sobrescrevemos o que o painel montou.
 * Sem ela, montamos o diálogo com client_id, config_id, redirect_uri,
 * response_type=code, state e prompt=login. Com config_id a Meta ignora scope,
 * então não enviamos scope: as permissões vêm da configuração.
 */
export function urlDoDialogo({ dialogoUrl, appId, configId, redirectUri, state, graphVersion, pedirDeNovo = false }) {
  if (!redirectUri) throw new HttpError(500, 'Origem HTTPS do Hub não configurada');
  if (!state) throw new HttpError(500, 'State ausente');

  if (dialogoUrl) {
    let url;
    try { url = new URL(dialogoUrl); } catch { throw new HttpError(400, 'URL do diálogo da Meta inválida'); }
    if (url.protocol !== 'https:') throw new HttpError(400, 'URL do diálogo da Meta precisa ser https');
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('state', state);
    if (!url.searchParams.has('response_type')) url.searchParams.set('response_type', 'code');
    return url.toString();
  }

  if (!appId) throw new HttpError(409, 'Cadastre o ID do app da Meta antes de conectar');
  if (!configId) throw new HttpError(409, 'Cadastre o ID da configuração do Login Unificado antes de conectar');

  const url = new URL(`https://www.facebook.com/${versaoGraph(graphVersion)}/dialog/oauth`);
  url.searchParams.set('client_id', appId);
  url.searchParams.set('config_id', configId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('state', state);
  url.searchParams.set('prompt', 'login');
  // Sem isto a Meta pode reaproveitar a conexão que já existe e não perguntar as permissões novas.
  if (pedirDeNovo) url.searchParams.set('auth_type', 'rerequest');
  return url.toString();
}

function buscador(env) {
  return env?.FETCH || fetch;
}

/** Tira do texto tudo que não pode aparecer em log, erro ou telemetria. */
export function limparParaLog(texto) {
  return String(texto || '')
    .replace(/(access_token|client_secret|code|state|verify_token|appsecret_proof)=[^&\s"']+/gi, '$1=[omitido]')
    .replace(/"access_token"\s*:\s*"[^"]*"/gi, '"access_token":"[omitido]"')
    .slice(0, 400);
}

export async function chamarGraph(env, { metodo = 'GET', caminho, graphVersion, token, params = {}, corpo = null, host = HOST_GRAPH }) {
  const url = new URL(`${host}/${versaoGraph(graphVersion)}${caminho}`);
  for (const [chave, valor] of Object.entries(params)) {
    if (valor !== undefined && valor !== null && valor !== '') url.searchParams.set(chave, String(valor));
  }
  const cabecalhos = { Accept: 'application/json' };
  if (token) cabecalhos.Authorization = `Bearer ${token}`;
  if (corpo) cabecalhos['Content-Type'] = 'application/json';

  let resposta;
  try {
    resposta = await buscador(env)(url.toString(), {
      method: metodo,
      headers: cabecalhos,
      body: corpo ? JSON.stringify(corpo) : undefined,
    });
  } catch (erro) {
    console.error(JSON.stringify({ level: 'error', scope: 'hub:graph', caminho, message: limparParaLog(erro?.message) }));
    throw new HttpError(502, 'Não foi possível falar com a Meta agora. Tente novamente.');
  }

  const bruto = await resposta.text();
  let dados = null;
  try { dados = bruto ? JSON.parse(bruto) : null; } catch { dados = null; }

  if (!resposta.ok) {
    const erroMeta = dados?.error || {};
    // O motivo escrito para gente vem à parte, quando vem.
    const detalhe = limparParaLog([erroMeta.message || bruto, erroMeta.error_user_msg].filter(Boolean).join(' '));
    console.error(JSON.stringify({
      level: 'error', scope: 'hub:graph', caminho, status: resposta.status,
      code: erroMeta.code ?? null, subcode: erroMeta.error_subcode ?? null, message: detalhe,
    }));
    const revogado = erroMeta.code === 190 || resposta.status === 401;
    throw new HttpError(revogado ? 409 : 502, revogado
      ? 'A autorização da Meta não vale mais. Refaça a conexão.'
      : `A Meta recusou a operação: ${detalhe || resposta.status}`);
  }
  return dados ?? {};
}

/** Troca o code pelo token de usuário do sistema. Só no servidor. */
export async function trocarCodePorToken(env, { appId, appSecret, redirectUri, code, graphVersion }) {
  const dados = await chamarGraph(env, {
    caminho: '/oauth/access_token',
    graphVersion,
    params: { client_id: appId, client_secret: appSecret, redirect_uri: redirectUri, code },
  });
  const token = dados?.access_token;
  if (!token) throw new HttpError(502, 'A Meta não devolveu um token de acesso');
  // "Nunca expira" é o padrão do token de system user, mas revogação continua
  // possível: guardamos expires_in só quando vier.
  const expiraEm = Number(dados.expires_in) > 0
    ? new Date(Date.now() + Number(dados.expires_in) * 1000).toISOString().replace('T', ' ').slice(0, 19)
    : null;
  return { token, expiraEm };
}

export async function consultarMe(env, { token, graphVersion }) {
  return chamarGraph(env, { caminho: '/me', graphVersion, token, params: { fields: 'client_business_id' } });
}

/** Contas atribuídas ao usuário do sistema, seguindo a paginação. */
export async function listarContasAtribuidas(env, { token, graphVersion, limite = 10 }) {
  const contas = [];
  let pagina = await chamarGraph(env, {
    caminho: '/me/assigned_instagram_accounts',
    graphVersion, token, params: { fields: 'id,username', limit: 50 },
  });
  let voltas = 0;
  while (pagina && voltas < limite) {
    for (const item of pagina.data || []) {
      if (item?.id) contas.push({ id: String(item.id), username: String(item.username || '') });
    }
    const proxima = pagina.paging?.next;
    if (!proxima) break;
    voltas += 1;
    try {
      const resposta = await buscador(env)(proxima, { headers: { Accept: 'application/json', Authorization: `Bearer ${token}` } });
      pagina = resposta.ok ? await resposta.json() : null;
    } catch { pagina = null; }
  }
  return contas;
}

/** Inscreve a conta no campo messages. Verificado individualmente por conta. A Manitinha recebe também o aviso de quem a marca (_mencoes.js). */
export async function assinarMensagens(env, { igUserId, token, graphVersion, username = '' }) {
  const dados = await chamarGraph(env, {
    metodo: 'POST',
    caminho: `/${encodeURIComponent(igUserId)}/subscribed_apps`,
    graphVersion, token,
    params: { subscribed_fields: String(username).toLowerCase() === 'manitinhaa' ? 'messages,mentions' : 'messages' },
  });
  return dados?.success === true;
}

/** Confere a autorização sem contatar ninguém: nenhuma mensagem é enviada. */
export async function verificarInscricao(env, { igUserId, token, graphVersion }) {
  const dados = await chamarGraph(env, {
    caminho: `/${encodeURIComponent(igUserId)}/subscribed_apps`,
    graphVersion, token,
  });
  const campos = (dados?.data || []).flatMap(item => item?.subscribed_fields || []);
  return { inscrito: campos.includes('messages'), campos };
}

/**
 * Instagram User Profile API: troca o IGSID que chega no webhook por nome,
 * @usuário e foto.
 *
 * Nem toda conversa devolve perfil — a Meta recusa quando o interlocutor não
 * permite, quando a conta é de teste ou quando o app ainda não tem o acesso
 * necessário. Por isso aqui a falha é uma resposta normal (`{ ok: false }`),
 * não uma exceção: a conversa continua funcionando com o identificador.
 */
export async function consultarPerfilUsuario(env, { igsid, token, graphVersion, host }) {
  try {
    const dados = await chamarGraph(env, {
      caminho: `/${encodeURIComponent(igsid)}`,
      graphVersion, token,
      host: host || HOST_GRAPH,
      params: { fields: 'name,username,profile_pic' },
    });
    const nome = typeof dados?.name === 'string' ? dados.name.trim() : '';
    const username = typeof dados?.username === 'string' ? dados.username.trim() : '';
    const foto = typeof dados?.profile_pic === 'string' ? dados.profile_pic : '';
    if (!nome && !username && !foto) return { ok: false, motivo: 'A Meta não devolveu perfil para este contato.' };
    // A URL da foto expira: quem chamar precisa guardar a data da consulta.
    return { ok: true, nome, username, foto: /^https:\/\//i.test(foto) ? foto : '' };
  } catch (erro) {
    return { ok: false, motivo: String(erro?.message || 'Falha ao consultar o perfil.').slice(0, 180), status: erro?.status };
  }
}

export async function enviarMensagemDireta(env, { igUserId, destinatarioId, texto, token, graphVersion, host }) {
  const dados = await chamarGraph(env, {
    metodo: 'POST',
    caminho: `/${encodeURIComponent(igUserId)}/messages`,
    graphVersion, token,
    host: host || HOST_GRAPH,
    corpo: { recipient: { id: destinatarioId }, message: { text: texto } },
  });
  return { mid: dados?.message_id || '', destinatario: dados?.recipient_id || destinatarioId };
}

/** Tipos de anexo que a Meta aceita no envio, no nome dela. */
export const TIPO_META = { imagem: 'image', audio: 'audio', video: 'video', arquivo: 'file' };

/**
 * Envia um anexo. A Meta NÃO aceita upload direto: ela quer uma URL pública e
 * vai buscar o arquivo. Por isso quem chama precisa publicar o objeto numa URL
 * temporária e opaca antes.
 */
export async function enviarMidiaDireta(env, { igUserId, destinatarioId, tipo, url, token, graphVersion, host }) {
  const tipoMeta = TIPO_META[tipo];
  if (!tipoMeta) throw new HttpError(400, 'Tipo de anexo não suportado.');
  const dados = await chamarGraph(env, {
    metodo: 'POST',
    caminho: `/${encodeURIComponent(igUserId)}/messages`,
    graphVersion, token,
    host: host || HOST_GRAPH,
    corpo: {
      recipient: { id: destinatarioId },
      message: { attachment: { type: tipoMeta, payload: { url, is_reusable: false } } },
    },
  });
  return { mid: dados?.message_id || '', destinatario: dados?.recipient_id || destinatarioId };
}

// ── Publicações do perfil: ver (instagram_basic) e publicar (instagram_content_publish). ──

const CAMPOS_MIDIA = 'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count,children{id,media_type,media_url,thumbnail_url}';

/** As publicações do perfil, da mais nova para a mais antiga. As URLs das imagens expiram. */
export async function listarPublicacoes(env, { igUserId, token, graphVersion, limite = 12, depois = '' }) {
  const dados = await chamarGraph(env, {
    caminho: `/${encodeURIComponent(igUserId)}/media`, graphVersion, token,
    params: { fields: CAMPOS_MIDIA, limit: limite, after: depois },
  });
  return { itens: dados?.data || [], proxima: dados?.paging?.next ? dados.paging?.cursors?.after || '' : '' };
}

/**
 * O arquivo de um reel de outro perfil, pela consulta oficial (Business Discovery). Só existe para perfil profissional, e a Meta
 * não entrega o vídeo com música licenciada ou de quem desligou o download. Procura nas publicações mais recentes.
 */
export async function acharReel(env, { igUserId, token, graphVersion, autor, codigo, paginas = 3 }) {
  if (!/^[\w.]{1,30}$/.test(autor || '') || !/^[\w-]{5,40}$/.test(codigo || '')) return null;
  let depois = '';
  for (let i = 0; i < paginas; i++) {
    const dados = await chamarGraph(env, {
      caminho: `/${encodeURIComponent(igUserId)}`, graphVersion, token,
      params: { fields: `business_discovery.username(${autor}){media${depois && `.after(${depois})`}.limit(50){permalink,media_url,thumbnail_url}}` },
    });
    const media = dados?.business_discovery?.media;
    const achou = media?.data?.find(m => String(m.permalink || '').split('/').includes(codigo));
    if (achou) return { video: enderecoHttps(achou.media_url), imagem: enderecoHttps(achou.thumbnail_url) };
    depois = String(media?.paging?.cursors?.after || '');
    if (!/^[\w=-]+$/.test(depois)) return null;
  }
  return null;
}

/** Primeiro passo: a Meta busca a foto e prepara. Ainda não aparece para ninguém. */
export async function prepararPublicacao(env, { igUserId, token, graphVersion, url, legenda, formato = 'feed', video = false, colaboradores = [], ia = false }) {
  // Story não tem legenda; vídeo no feed é sempre reel (regra da Meta desde 2022).
  const corpo = formato === 'story' ? { media_type: 'STORIES', ...(video ? { video_url: url } : { image_url: url }) }
    : formato === 'reel' ? { media_type: 'REELS', video_url: url, caption: legenda, share_to_feed: true }
      : { image_url: url, caption: legenda };
  // Collab: só feed e reel. O outro perfil recebe um convite, aceito em aceitarCollab.
  if (colaboradores.length && formato !== 'story') corpo.collaborators = colaboradores;
  // Rótulo de IA do Instagram (vale para feed, reel e story). Só se declara ao criar: depois de publicado, a API não muda.
  if (ia) corpo.is_ai_generated = true;
  const dados = await chamarGraph(env, {
    metodo: 'POST', caminho: `/${encodeURIComponent(igUserId)}/media`, graphVersion, token,
    corpo,
  });
  if (!dados?.id) throw new HttpError(502, 'A Meta não preparou a publicação.');
  return String(dados.id);
}

export async function situacaoDaPublicacao(env, { preparada, token, graphVersion }) {
  const dados = await chamarGraph(env, { caminho: `/${encodeURIComponent(preparada)}`, graphVersion, token, params: { fields: 'status_code' } });
  return String(dados?.status_code || '');
}

/** Stories no ar agora. */
export async function listarStories(env, { igUserId, token, graphVersion }) {
  const dados = await chamarGraph(env, { caminho: `/${encodeURIComponent(igUserId)}/stories`, graphVersion, token, params: { fields: 'id,timestamp,media_type' } });
  return dados?.data || [];
}

/** Segundo passo: agora sim vai ao ar. */
export async function publicarPreparada(env, { igUserId, preparada, token, graphVersion }) {
  const dados = await chamarGraph(env, {
    metodo: 'POST', caminho: `/${encodeURIComponent(igUserId)}/media_publish`, graphVersion, token,
    corpo: { creation_id: preparada },
  });
  return String(dados?.id || '');
}

/** O perfil convidado aceita o collab. O token é o dele, não o de quem publicou. */
export async function aceitarCollab(env, { igUserId, publicacaoId, token, graphVersion }) {
  const dados = await chamarGraph(env, {
    metodo: 'POST', caminho: `/${encodeURIComponent(igUserId)}/collaboration_invites`, graphVersion, token,
    corpo: { media_id: publicacaoId, accept: true },
  });
  return dados?.success === true;
}

export async function linkDaPublicacao(env, { id, token, graphVersion }) {
  const dados = await chamarGraph(env, { caminho: `/${encodeURIComponent(id)}`, graphVersion, token, params: { fields: 'permalink' } });
  return String(dados?.permalink || '');
}

/** O que o Instagram diz do rótulo depois de publicado: true, false, ou null quando ele não informa. */
export async function rotuloDeIa(env, { id, token, graphVersion }) {
  const dados = await chamarGraph(env, { caminho: `/${encodeURIComponent(id)}`, graphVersion, token, params: { fields: 'is_ai_generated' } });
  return typeof dados?.is_ai_generated === 'boolean' ? dados.is_ai_generated : null;
}

const CAMPOS_COMENTARIO = 'id,text,username,from,timestamp,hidden,parent_id,replies.limit(25){username}';
/** Os comentários das publicações mais novas, numa chamada só. Exige instagram_manage_comments. */
export async function listarComentarios(env, { igUserId, token, graphVersion, publicacoes = 12, porPublicacao = 50 }) {
  const dados = await chamarGraph(env, {
    caminho: `/${encodeURIComponent(igUserId)}/media`, graphVersion, token,
    params: { fields: `id,caption,permalink,comments_count,comments.limit(${porPublicacao}){${CAMPOS_COMENTARIO}}`, limit: publicacoes },
  });
  return dados?.data || [];
}

/** Resposta pública, embaixo do comentário. */
export async function responderComentario(env, { comentarioId, texto, token, graphVersion }) {
  const dados = await chamarGraph(env, {
    metodo: 'POST', caminho: `/${encodeURIComponent(comentarioId)}/replies`, graphVersion, token, corpo: { message: texto },
  });
  return String(dados?.id || '');
}

const DA_META = /^https:\/\/([a-z0-9-]+\.)*(fbsbx\.com|facebook\.com)\//i;
/** Busca o arquivo de um anexo recebido. A URL da Meta expira. */
export async function baixarAnexo(env, { url, token }) {
  const buscar = env?.FETCH || fetch;
  // O endereço já vem assinado: o token não acompanha. Só um servidor da própria Meta que o exija recebe.
  let resposta = await buscar(url, { headers: {} });
  if ([401, 403].includes(resposta.status) && token && DA_META.test(url)) {
    resposta = await buscar(url, { headers: { Authorization: `Bearer ${token}` } });
  }
  if (!resposta.ok) throw new HttpError(502, `A Meta recusou o download do anexo (${resposta.status}).`);
  const mime = resposta.headers.get('content-type') || 'application/octet-stream';
  const corpo = await resposta.arrayBuffer();
  return { corpo, mime: mime.split(';')[0].trim() };
}

// ──────────────────────────────────────────────
// Lógica pura: assinatura, eventos e janela de resposta.
// ──────────────────────────────────────────────

/** HMAC-SHA256 sobre os BYTES originais, comparado em tempo constante. */
export async function assinaturaConfere(appSecret, bytes, cabecalho) {
  const valor = String(cabecalho || '');
  if (!valor.startsWith('sha256=')) return false;
  const recebida = valor.slice('sha256='.length).trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(recebida)) return false;
  if (!appSecret) return false;
  const chave = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(appSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  const bits = await crypto.subtle.sign('HMAC', chave, bytes);
  const calculada = [...new Uint8Array(bits)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  let diferenca = 0;
  for (let indice = 0; indice < 64; indice++) diferenca |= calculada.charCodeAt(indice) ^ recebida.charCodeAt(indice);
  return diferenca === 0;
}

/** O que a pessoa mandou de próprio: o Hub baixa e guarda. */
export const TIPO_DO_ANEXO = {
  image: 'imagem', ig_photo: 'imagem', sticker: 'imagem',
  audio: 'audio', voice: 'audio',
  video: 'video', ig_video: 'video',
  file: 'arquivo',
};

/**
 * Conteúdo de outra pessoa que foi compartilhado: fica só o endereço, nunca a cópia.
 * Para story a Meta proíbe com todas as letras guardar a mídia; para publicação e reel seguimos o mesmo cuidado.
 */
const COMPARTILHADO = {
  share: 'Publicação compartilhada', ig_post: 'Publicação compartilhada', post: 'Publicação compartilhada', media: 'Publicação compartilhada',
  ig_reel: 'Reel compartilhado', reel: 'Reel compartilhado', story_mention: 'Marcou você em um story', story: 'Story compartilhado', ig_story: 'Story compartilhado',
};
const curto = (valor, max) => (typeof valor === 'string' ? valor.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const enderecoHttps = valor => (/^https:\/\//i.test(String(valor || '')) ? String(valor) : '');

function instante(timestampMs) {
  const numero = Number(timestampMs);
  const data = Number.isFinite(numero) && numero > 0
    ? new Date(numero > 1e12 ? numero : numero * 1000)
    : new Date();
  return data.toISOString().replace('T', ' ').slice(0, 19);
}

/**
 * Achata um lote do webhook numa lista de eventos já resolvidos.
 *
 * Aceita as duas formas que a documentação mostra: entry[].messaging[] e a
 * forma genérica entry[].changes[] do Login Unificado. Um anexo sem suporte
 * vira um evento com aviso, para o evento não se perder.
 */
export function normalizarEventos(payload) {
  if (payload?.object !== 'instagram') return [];
  const eventos = [];

  for (const entrada of payload.entry || []) {
    const contaDaEntrada = entrada?.id ? String(entrada.id) : '';
    const brutos = [
      ...(entrada?.messaging || []),
      ...(entrada?.changes || [])
        .filter(mudanca => mudanca?.field === 'messages')
        .map(mudanca => mudanca.value)
        .filter(Boolean),
    ];

    for (const item of brutos) {
      const mensagem = item?.message;
      const remetente = item?.sender?.id ? String(item.sender.id) : '';
      const destinatario = item?.recipient?.id ? String(item.recipient.id) : '';
      const echo = Boolean(mensagem?.is_echo);
      // A conta profissional é o destinatário quando o cliente escreve, e o
      // remetente quando o eco é da própria conta.
      const igUserId = echo ? (remetente || contaDaEntrada) : (destinatario || contaDaEntrada);
      const participanteId = echo ? destinatario : remetente;
      if (!igUserId || !participanteId) continue;

      // Veio de um anúncio: só esta mensagem conta isso. A documentação mostra o dado nos dois lugares.
      const veio = mensagem?.referral || item?.referral;
      const anuncio = !echo && veio && (veio.source === 'ADS' || veio.ad_id)
        ? { ad_id: curto(veio.ad_id, 40), titulo: curto(veio.ads_context_data?.ad_title, 200) } : null;

      if (!mensagem) {
        eventos.push({
          anuncio,
          igUserId, participanteId, direcao: 'entrada', echo,
          tipo: 'evento_nao_suportado',
          eventoId: String(item?.timestamp || '') + ':' + participanteId,
          mid: `evento:${item?.timestamp || Date.now()}:${participanteId}`,
          texto: '',
          aviso: anuncio ? 'Abriu a conversa por um anúncio.' : 'Evento do Direct ainda sem suporte nesta versão. Veja no aplicativo do Instagram.',
          ocorridoEm: instante(item?.timestamp),
        });
        continue;
      }

      const mid = String(mensagem.mid || '');
      if (!mid) continue;
      const comum = {
        igUserId, participanteId, echo,
        direcao: echo ? 'saida' : 'entrada',
        ocorridoEm: instante(mensagem.timestamp || item?.timestamp),
      };
      // A pessoa apagou: o que guardamos daquela mensagem também some.
      if (mensagem.is_deleted === true) {
        eventos.push({ ...comum, tipo: 'mensagem_apagada', eventoId: `apagada:${mid}`, mid, texto: '', aviso: '' });
        continue;
      }
      const texto = typeof mensagem.text === 'string' ? mensagem.text : '';
      const anexos = Array.isArray(mensagem.attachments) ? mensagem.attachments : [];
      const partes = anexos.map(anexo => {
        const url = enderecoHttps(anexo?.payload?.url), nome = curto(anexo?.payload?.title || anexo?.payload?.name, 180);
        if (TIPO_DO_ANEXO[anexo?.type] && url) return { midia: { tipo: TIPO_DO_ANEXO[anexo.type], url, nome } };
        if (COMPARTILHADO[anexo?.type]) return { aviso: COMPARTILHADO[anexo.type], link: url, nome };
        if (anexo?.type === 'ephemeral') return { aviso: 'Mídia de visualização única. Só abre no aplicativo do Instagram.' };
        return { aviso: 'Mensagem com conteúdo que o Hub ainda não exibe. Veja no aplicativo do Instagram.' };
      });
      if (!partes.length) partes.push(mensagem.is_unsupported === true && !texto
        ? { aviso: 'Mensagem com conteúdo que o Hub ainda não exibe. Veja no aplicativo do Instagram.' } : {});

      // Resposta a um story: sem isso não se sabe de qual story a pessoa fala. Fica só o endereço, como nos outros.
      const story = enderecoHttps(mensagem.reply_to?.story?.url);
      if (story && !partes[0].link) Object.assign(partes[0], { link: story, nome: partes[0].midia?.nome || (echo ? 'Resposta a um story' : 'Respondeu ao seu story') });

      // Várias fotos vêm num evento só: cada uma vira uma mensagem, e o texto fica com a primeira.
      partes.forEach((parte, indice) => {
        const meuTexto = indice ? '' : texto;
        eventos.push({
          ...comum,
          anuncio: indice ? null : anuncio,
          tipo: parte.aviso && !meuTexto ? 'anexo_nao_suportado' : 'texto',
          eventoId: indice ? `${mid}#${indice}` : mid,
          mid: indice ? `${mid}#${indice}` : mid,
          texto: meuTexto,
          midia: parte.midia || null,
          aviso: parte.aviso || '',
          link: parte.link || '',
          nome: parte.nome || parte.midia?.nome || '',
        });
      });
    }
  }
  return eventos;
}

/**
 * Janela de resposta da Meta, conferida no servidor.
 * `ultimaEntradaEm` é a última mensagem recebida do cliente.
 */
export function dentroDaJanela(ultimaEntradaEm, { agora = Date.now(), horas = JANELA_PADRAO_HORAS } = {}) {
  if (!ultimaEntradaEm) return { permitido: false, motivo: 'Esta conversa ainda não foi iniciada pelo cliente. A Meta só permite responder depois que ele escrever.' };
  const inicio = Date.parse(String(ultimaEntradaEm).replace(' ', 'T') + (String(ultimaEntradaEm).endsWith('Z') ? '' : 'Z'));
  if (!Number.isFinite(inicio)) return { permitido: false, motivo: 'Não foi possível conferir a janela de resposta desta conversa.' };
  const decorridas = (agora - inicio) / 3_600_000;
  if (decorridas > horas) {
    return { permitido: false, motivo: `A janela de ${horas} h para responder já fechou. Aguarde uma nova mensagem do cliente.` };
  }
  return { permitido: true, restamHoras: Math.max(0, horas - decorridas) };
}
