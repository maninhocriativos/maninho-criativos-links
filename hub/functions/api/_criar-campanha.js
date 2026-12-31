// Criar campanha de anúncio que leva ao Direct, ao WhatsApp ou a um site, a pedido do dono. Só a conta da empresa interna.
//
// A campanha nasce SEMPRE pausada: nada é gasto até ele ativar, com outro "sim". O conjunto e o anúncio nascem
// ligados dentro dela, para a Meta já analisar o anúncio e para um único "ativar" bastar.
// O que ele aprovou (Página, perfil, cidades) é conferido na Meta antes da prévia e volta igual para cá.

import { HttpError } from '../../../functions/api/_utils.js';
import { acessoDaConta, fimDoDia, hojeEm, paginas, somarDias, texto } from './_anuncios.js';
import { conferirNova } from './_limites.js';
import { chamarGraph } from './_meta.js';
import { origemConfiavel } from './_hub.js';
import { apagar, ler, publicar } from './_midia.js';
import { descreverAlvo, lerSalvo, montarAlvo, publicoValido, resolverPublico, semNomes, simples } from './_publicos.js';

const PERFIS = ['maninhocriativos', 'manitinhaa'];
export const PREFIXO = 'hub-midia/instagram/';
export const LIMITES = { minimo: 600, maximo: 20_000, dias: 30, cidades: 5 };

/** Para onde o botão leva, e o que a Meta procura entregar em cada caso. */
const DESTINOS = {
  direct: { objetivo: 'OUTCOME_ENGAGEMENT', conjunto: { destination_type: 'INSTAGRAM_DIRECT', optimization_goal: 'CONVERSATIONS' }, cta: () => ({ type: 'INSTAGRAM_MESSAGE', value: { app_destination: 'INSTAGRAM_DIRECT' } }) },
  whatsapp: { objetivo: 'OUTCOME_ENGAGEMENT', conjunto: { destination_type: 'WHATSAPP', optimization_goal: 'CONVERSATIONS' }, link: () => 'https://api.whatsapp.com/send', cta: () => ({ type: 'WHATSAPP_MESSAGE', value: { app_destination: 'WHATSAPP' } }) },
  site: { objetivo: 'OUTCOME_TRAFFIC', conjunto: { destination_type: 'WEBSITE', optimization_goal: 'LINK_CLICKS' }, link: p => p.link, cta: p => ({ type: 'LEARN_MORE', value: { link: p.link } }) },
};
export function linkValido(v) {
  try { const u = new URL(String(v)); return u.protocol === 'https:' && !u.username && !u.password && u.hostname.includes('.') && String(v).length <= 500; } catch { return false; }
}

async function cidadeNaMeta(env, pedida, acesso) {
  const [nome, estado] = String(pedida).split(/[,/]| - /).map(p => p.trim());
  const { data } = await chamarGraph(env, { ...acesso, caminho: '/search', params: { type: 'adgeolocation', location_types: '["city"]', country_code: 'BR', q: nome, limit: 25 } });
  let iguais = (data || []).filter(c => c.type === 'city' && c.country_code === 'BR' && simples(c.name) === simples(nome));
  if (estado && iguais.length > 1) iguais = iguais.filter(c => simples(c.region) === simples(estado));
  if (!iguais.length) throw new HttpError(404, `Não achei a cidade "${texto(pedida, 60)}" na Meta. Confira o nome, com o estado por extenso.`);
  if (iguais.length > 1) throw new HttpError(409, `Há mais de uma cidade chamada ${nome}: ${iguais.slice(0, 6).map(c => c.region).join(', ')}. Diga qual é o estado.`);
  return { key: String(iguais[0].key), nome: `${iguais[0].name}, ${iguais[0].region}` };
}

export async function acharCidades(env, acesso, cidades) {
  if (!Array.isArray(cidades) || cidades.length > LIMITES.cidades) throw new HttpError(400, `Informe até ${LIMITES.cidades} cidades.`);
  const achadas = [];
  for (const c of cidades) achadas.push(await cidadeNaMeta(env, c, acesso));
  return achadas;
}

/** A Página ligada ao perfil. Sem ela não há anúncio nem público daquele perfil. */
export async function paginaDoPerfil(env, acesso, perfil) {
  if (!PERFIS.includes(perfil)) throw new HttpError(403, 'Este perfil não é cuidado pela Manitinha.');
  const minhas = await paginas(env, { ...acesso, caminho: '/me/accounts', params: { fields: 'id,name,instagram_business_account{id,username}', limit: 100 } });
  const pagina = minhas.find(p => simples(p.instagram_business_account?.username) === perfil);
  if (!pagina) throw new HttpError(409, `A chave de anúncios do Hub não alcança a Página ligada ao @${perfil}. Gere a chave nova e troque em Anúncios.`);
  return pagina;
}

/** Antes da prévia: só leitura. Diz por qual Página e perfil sai, quem vai ver, se cabe no limite e se falta algo na conta. */
export async function conferirCriacao(env, comum, d) {
  const { conta, companyId, graphVersion } = comum, { perfil, cidades, destino = 'direct', centavos, dias } = d;
  if (!PERFIS.includes(perfil)) throw new HttpError(403, 'Este perfil não é cuidado pela Manitinha.');
  if (conta.moeda !== 'BRL') throw new HttpError(400, 'Só dá para criar por aqui em conta que paga em reais.');
  if (!Object.hasOwn(DESTINOS, destino)) throw new HttpError(400, 'O anúncio leva ao Direct, ao WhatsApp ou a um site.');
  if (destino === 'site' && !linkValido(d.link)) throw new HttpError(400, 'O link do site precisa começar com https://.');
  const { token } = await acessoDaConta(env, conta.id, companyId), acesso = { token, graphVersion };
  const hoje = hojeEm(conta.fuso), termina = Number.isInteger(dias) ? somarDias(hoje, dias - 1) : undefined;
  // O dinheiro primeiro: se não cabe no limite, nem vale procurar o resto.
  const gasto = centavos && termina ? await conferirNova(env, comum, { centavos, termina }) : null;
  const pagina = await paginaDoPerfil(env, acesso, perfil), avisos = [];
  const achadas = cidades === undefined ? undefined : await acharCidades(env, acesso, cidades);
  const publico = await resolverPublico(env, acesso, conta.conta_id, { ...d, cidades: achadas });
  const alvo = await alvoDe(env, acesso, conta, publico);
  for (const p of [...(publico.incluir || []), ...(publico.excluir || [])]) {
    if (p.situacao === 'pequeno') avisos.push(`o público "${p.nome}" ainda é pequeno demais para a Meta usar`);
    if (p.situacao === 'enchendo') avisos.push(`a Meta ainda está enchendo o público "${p.nome}"`);
  }
  if (destino === 'whatsapp') {
    const w = await chamarGraph(env, { ...acesso, caminho: `/${pagina.id}`, params: { fields: 'has_whatsapp_number' } }).catch(() => null);
    if (w?.has_whatsapp_number === false) throw new HttpError(409, `A Página ${texto(pagina.name, 80)} não tem WhatsApp ligado. O Thiago precisa ligar o número nas configurações da Página, no Facebook, antes de anunciar para o WhatsApp.`);
    if (w?.has_whatsapp_number !== true) avisos.push('não consegui conferir se o WhatsApp está ligado à Página; se não estiver, a Meta vai recusar');
  }
  const c = await chamarGraph(env, { ...acesso, caminho: `/act_${conta.conta_id}`, params: { fields: 'account_status,funding_source' } }).catch(() => null);
  if (c && c.account_status !== 1) avisos.push('a Meta diz que a conta de anúncios não está ativa');
  if (c && !c.funding_source) avisos.push('não vi forma de pagamento na conta: sem ela o anúncio não vai ao ar');
  return { pagina: { id: String(pagina.id), nome: texto(pagina.name, 120) }, instagram_id: String(pagina.instagram_business_account.id), cidades: achadas || [], conta: conta.nome, hoje, avisos, termina, publico, quem: descreverAlvo(alvo), gasto };
}

/** O público completo da campanha nova: o salvo, se houver, com o que ele pediu por cima. */
async function alvoDe(env, acesso, conta, publico) {
  const salvo = publico.salvo ? await lerSalvo(env, acesso, conta.conta_id, publico.salvo.id) : null;
  if (salvo && salvo.digital !== publico.salvo.digital) throw new HttpError(409, 'O público salvo mudou na Meta depois da prévia. Prepare a campanha de novo.');
  const alvo = montarAlvo(salvo?.alvo || {}, publico);
  if (!Object.keys(alvo.geo_locations || {}).length) throw new HttpError(400, 'Falta dizer em quais cidades o anúncio aparece.');
  return alvo;
}

const dormir = ms => new Promise(ok => { setTimeout(ok, ms); });
/** Espera a Meta preparar o vídeo. Falso: ainda não ficou pronto no tempo dado. */
async function videoPronto(env, acesso, id, espera, esperar) {
  for (let foi = 0; ; foi += 3000) {
    const r = await chamarGraph(env, { ...acesso, caminho: `/${id}`, params: { fields: 'status' } }), s = r?.status?.video_status;
    if (s === 'ready') return true;
    if (s === 'error') throw new HttpError(422, 'A Meta não conseguiu abrir este vídeo. Tente em MP4.');
    if (foi >= espera) return false;
    await esperar(3000);
  }
}

/** Põe o vídeo na biblioteca da conta de anúncios. Não aparece para ninguém nem gasta. */
export async function subirVideo(env, { conta, companyId, graphVersion }, { chave, nome }, esperar = dormir) {
  const origem = origemConfiavel(env);
  if (!origem || !/^hub-midia\/instagram\/[\w-]+\.mp4$/.test(String(chave))) throw new HttpError(400, 'O vídeo da campanha não está disponível. Prepare de novo.');
  const { token } = await acessoDaConta(env, conta.id, companyId), acesso = { token, graphVersion };
  const { url } = await publicar(env, { chave, mime: 'video/mp4', companyId, origem });
  const r = await chamarGraph(env, { ...acesso, metodo: 'POST', caminho: `/act_${conta.conta_id}/advideos`, corpo: { file_url: url, name: texto(nome, 80) } });
  if (!/^\d+$/.test(String(r?.id || ''))) throw new HttpError(502, 'A Meta não guardou o vídeo.');
  // Erro ao consultar não perde o vídeo que já subiu: quem cria confere de novo.
  const pronto = await videoPronto(env, acesso, r.id, 24_000, esperar).catch(erro => { if (erro.status === 422) throw erro; return false; });
  return { video_id: String(r.id), pronto };
}

/** A capa que a Meta tirou do vídeo: o anúncio exige uma. */
async function capaDoVideo(env, acesso, id, esperar) {
  if (!(await videoPronto(env, acesso, id, 18_000, esperar))) throw new HttpError(409, 'A Meta ainda está preparando o vídeo. Nada foi criado: prepare a campanha de novo em alguns minutos.');
  const { data } = await chamarGraph(env, { ...acesso, caminho: `/${id}/thumbnails`, params: { fields: 'uri,is_preferred' } });
  const uri = (data?.find(t => t.is_preferred) || data?.[0])?.uri;
  if (!/^https:\/\//.test(String(uri || ''))) throw new HttpError(409, 'A Meta ainda não gerou a capa do vídeo. Nada foi criado: tente de novo em alguns minutos.');
  return uri;
}

function base64(dados) {
  const b = new Uint8Array(dados);
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Foto ou vídeo já dentro da conta de anúncios, pronto para entrar numa peça. */
export async function prepararArte(env, acesso, conta, { chave, video_id, nome }, esperar = dormir) {
  if (video_id) return { video_id: String(video_id), image_url: await capaDoVideo(env, acesso, video_id, esperar) };
  const bytes = await (await ler(env, chave)).arrayBuffer();
  const { images } = await chamarGraph(env, { ...acesso, metodo: 'POST', caminho: `/act_${conta.conta_id}/adimages`, corpo: { bytes: base64(bytes), name: `${nome}.jpg` } });
  const hash = Object.values(images || {})[0]?.hash;
  if (!hash) throw new HttpError(502, 'A Meta não guardou a arte.');
  return { image_hash: hash };
}

export const conteudo = ({ arte, mensagem, cta, link }) => (arte.video_id
  ? { video_data: { ...arte, message: mensagem, call_to_action: cta } }
  : { link_data: { ...arte, message: mensagem, ...(link ? { link } : {}), call_to_action: cta } });

/** Proposta feita antes desta versão trazia o público solto. */
const publicoDe = p => p.publico || { cidades: p.cidades, idade_min: p.idade_min, idade_max: p.idade_max, genero: p.genero || '' };

function validar(p, hoje) {
  const id = v => /^\d{1,30}$/.test(String(v || ''));
  const certo = PERFIS.includes(p.perfil) && id(p.pagina_id) && id(p.instagram_id) && String(p.chave || '').startsWith(PREFIXO) && (p.chave.endsWith('.mp4') ? id(p.video_id) : p.video_id === undefined)
    && String(p.nome || '').trim() && String(p.texto || '').trim() && String(p.texto).length <= 1500
    && Number.isSafeInteger(p.centavos) && p.centavos >= LIMITES.minimo && p.centavos <= LIMITES.maximo
    && publicoValido(publicoDe(p)) && Object.hasOwn(DESTINOS, p.destino || 'direct') && (p.destino !== 'site' || linkValido(p.link)) && /^\d{4}-\d{2}-\d{2}$/.test(p.termina || '');
  if (!certo) throw new HttpError(400, 'Os dados da campanha estão incompletos.');
  if (p.termina <= hoje || p.termina > somarDias(hoje, LIMITES.dias + 1)) throw new HttpError(400, 'A data de término já passou ou é longe demais. Prepare de novo.');
}

/** Cria tudo, com a campanha pausada, e só diz que criou depois de ler de novo na Meta. */
export async function criarCampanha(env, { conta, companyId, graphVersion }, p, esperar = dormir) {
  let campanha = '', criando = false, falhou = null;
  const { token } = await acessoDaConta(env, conta.id, companyId), acesso = { token, graphVersion };
  const criar = async (rota, corpo) => {
    const r = await chamarGraph(env, { ...acesso, metodo: 'POST', caminho: `/act_${conta.conta_id}/${rota}`, corpo });
    if (!/^\d+$/.test(String(r?.id || ''))) throw new HttpError(502, 'A Meta não devolveu o que foi criado.');
    return String(r.id);
  };
  try {
    validar(p, hojeEm(conta.fuso));
    const nome = texto(p.nome, 80).trim(), destino = DESTINOS[p.destino || 'direct'];
    await conferirNova(env, { conta, companyId, graphVersion }, p);
    const alvo = await alvoDe(env, acesso, conta, publicoDe(p));
    // Primeiro o que não aparece no Gerenciador como campanha: se a arte ou o texto forem recusados, nada fica pela metade.
    const arte = await prepararArte(env, acesso, conta, { chave: p.chave, video_id: p.video_id, nome }, esperar);
    const criativo = await criar('adcreatives', {
      name: nome,
      object_story_spec: {
        page_id: p.pagina_id, instagram_user_id: p.instagram_id, ...conteudo({ arte, mensagem: String(p.texto).trim(), cta: destino.cta(p), link: destino.link?.(p) }),
      },
    });
    criando = true;
    campanha = await criar('campaigns', {
      name: nome, objective: destino.objetivo, special_ad_categories: [], status: 'PAUSED', daily_budget: p.centavos, bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
    });
    const conjunto = await criar('adsets', {
      name: nome, campaign_id: campanha, status: 'ACTIVE', ...destino.conjunto, billing_event: 'IMPRESSIONS',
      ...(p.destino === 'site' ? {} : { promoted_object: { page_id: p.pagina_id } }),
      // Fim do dia no fuso da conta: é nele que o orçamento diário vira.
      end_time: fimDoDia(p.termina, conta.fuso),
      targeting: {
        ...semNomes(alvo), publisher_platforms: ['instagram'], instagram_positions: ['stream', 'story', 'reels'],
      },
    });
    const anuncio = await criar('ads', { name: nome, adset_id: conjunto, creative: { creative_id: criativo }, status: 'ACTIVE' });
    const c = await chamarGraph(env, { ...acesso, caminho: `/${campanha}`, params: { fields: 'id,name,account_id,status,daily_budget' } });
    if (c.status !== 'PAUSED' || String(c.account_id) !== String(conta.conta_id) || Number(c.daily_budget) !== p.centavos) {
      await chamarGraph(env, { ...acesso, metodo: 'POST', caminho: `/${campanha}`, corpo: { status: 'PAUSED' } }).catch(() => {});
      throw new HttpError(422, 'A campanha não ficou como você aprovou.');
    }
    return { campanha_id: campanha, conjunto_id: conjunto, anuncio_id: anuncio, nome: texto(c.name, 80), pausada: true, centavos: p.centavos };
  } catch (erro) { falhou = erro; throw erro; }
  finally {
    // Só desfaz o que esta chamada acabou de criar. Sem conseguir, a sobra está pausada e não gasta.
    // Queda sem resposta na hora de criar: pode ter ficado algo lá, sempre pausado.
    if (falhou && criando && /falar com a Meta/.test(String(falhou.message))) falhou.incerto = true;
    if (falhou && campanha) {
      const saiu = await chamarGraph(env, { ...acesso, metodo: 'DELETE', caminho: `/${campanha}` }).then(r => r?.success !== false, () => false);
      if (!saiu && falhou instanceof HttpError) falhou.message += ' Ficou uma campanha incompleta e pausada no Gerenciador; ela não gasta nada.';
    }
    if (String(p.chave || '').startsWith(PREFIXO)) await apagar(env, p.chave);
  }
}
