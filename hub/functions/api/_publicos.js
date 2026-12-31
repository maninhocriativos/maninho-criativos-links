// Quem vê o anúncio: interesses, públicos salvos e públicos de quem interagiu com o perfil.
// Nada aqui adivinha: interesse e público vêm da Meta pelo id, e a prévia descreve o que de fato vai ser gravado.

import { HttpError } from '../../../functions/api/_utils.js';
import { paginas, texto } from './_anuncios.js';
import { chamarGraph } from './_meta.js';

export const MAXIMO = { interesses: 10, publicos: 5 };
export const simples = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/^(state of|estado de|estado do|estado da)\s+/, '').trim();
const ehId = v => /^\d{1,30}$/.test(String(v || ''));
const recusa = (m, s = 400) => { throw new HttpError(s, m); };

/** Mesma coisa em qualquer ordem de chave: a Meta não garante a ordem. */
export const canonico = v => (Array.isArray(v) ? `[${v.map(canonico).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${canonico(v[k])}`).join(',')}}` : JSON.stringify(v ?? null));
export async function digital(...partes) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(partes.map(canonico).join('|')));
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

const tamanho = i => { const [a, b] = [Number(i.audience_size_lower_bound), Number(i.audience_size_upper_bound)]; return a > 0 && b > 0 ? { de: a, ate: b } : null; };

export async function buscarInteresses(env, acesso, palavra, limite = 12) {
  const { data } = await chamarGraph(env, { ...acesso, caminho: '/search', params: { type: 'adinterest', q: texto(palavra, 80), limit: limite, locale: 'pt_BR' } });
  return (data || []).filter(i => ehId(i.id)).map(i => ({ id: String(i.id), nome: texto(i.name, 120), tamanho: tamanho(i) }));
}

/** Aceita o nome exato ou o id que a consulta trouxe. Parecido não serve: devolve as opções. */
export async function acharInteresses(env, acesso, pedidos) {
  if (!Array.isArray(pedidos) || pedidos.length > MAXIMO.interesses) recusa(`Use até ${MAXIMO.interesses} interesses.`);
  const achados = [], ids = pedidos.filter(ehId).map(String);
  if (ids.length) {
    const { data } = await chamarGraph(env, { ...acesso, caminho: '/search', params: { type: 'adinterestvalid', interest_fbid_list: JSON.stringify(ids), locale: 'pt_BR' } });
    for (const id of ids) {
      const i = (data || []).find(x => String(x.id) === id);
      if (!i || i.valid === false) recusa('A Meta não reconhece mais um dos interesses. Procure de novo.', 404);
      achados.push({ id, nome: texto(i.name, 120) });
    }
  }
  for (const nome of pedidos.filter(p => !ehId(p))) {
    const lista = await buscarInteresses(env, acesso, nome), certo = lista.find(i => simples(i.nome) === simples(nome));
    if (!certo) recusa(lista.length ? `A Meta não tem o interesse "${texto(nome, 60)}". Parecidos: ${lista.slice(0, 6).map(i => i.nome).join('; ')}.` : `A Meta não tem nada parecido com o interesse "${texto(nome, 60)}".`, 404);
    achados.push({ id: certo.id, nome: certo.nome });
  }
  return [...new Map(achados.map(i => [i.id, i])).values()];
}

const CAMPOS_PUBLICO = 'id,name,subtype,account_id,approximate_count_lower_bound,approximate_count_upper_bound,delivery_status,operation_status';
const lerPublico = p => ({
  id: String(p.id), nome: texto(p.name, 120), tipo: texto(p.subtype, 40), tamanho: Number(p.approximate_count_lower_bound) > 0 ? { de: Number(p.approximate_count_lower_bound), ate: Number(p.approximate_count_upper_bound) || 0 } : null,
  situacao: p.operation_status?.code === 441 ? 'enchendo' : p.delivery_status?.code === 200 ? 'pronto' : p.delivery_status?.code === 300 ? 'pequeno' : 'indefinido',
});

export async function listarPublicos(env, acesso, contaId) {
  const [salvos, meus] = await Promise.all([
    paginas(env, { ...acesso, caminho: `/act_${contaId}/saved_audiences`, params: { fields: 'id,name,targeting,approximate_count_lower_bound,approximate_count_upper_bound', limit: 50 }, limite: 2 }),
    paginas(env, { ...acesso, caminho: `/act_${contaId}/customaudiences`, params: { fields: CAMPOS_PUBLICO, limit: 50 }, limite: 2 }),
  ]);
  return { salvos: salvos.map(s => ({ ...lerPublico(s), situacao: undefined, quem: descreverAlvo(s.targeting || {}) })), publicos: meus.map(lerPublico) };
}

async function acharPublicos(env, acesso, contaId, ids) {
  if (!Array.isArray(ids) || ids.length > MAXIMO.publicos || !ids.every(ehId)) recusa(`Use até ${MAXIMO.publicos} públicos, pelo id da consulta.`);
  const achados = [];
  for (const id of new Set(ids.map(String))) {
    const p = await chamarGraph(env, { ...acesso, caminho: `/${id}`, params: { fields: CAMPOS_PUBLICO } });
    if (String(p?.account_id) !== String(contaId)) recusa('Este público não é desta conta de anúncios.', 404);
    const lido = lerPublico(p);
    achados.push({ id, nome: lido.nome, situacao: lido.situacao });
  }
  return achados;
}

// O que se copia de um público salvo. Onde aparece e a ampliação automática são decididos por quem cria.
const COPIA = ['geo_locations', 'excluded_geo_locations', 'age_min', 'age_max', 'genders', 'flexible_spec', 'exclusions', 'interests', 'behaviors', 'custom_audiences', 'excluded_custom_audiences', 'locales'];
const IGNORA = /^(publisher_platforms|device_platforms|\w+_positions|targeting_\w+|age_range|brand_safety_\w+|user_age_unknown)$/;

export async function lerSalvo(env, acesso, contaId, id) {
  if (!ehId(id)) recusa('Público salvo não reconhecido.');
  // Pela lista da conta, e não pelo id: assim nunca sai de outra conta.
  const s = (await paginas(env, { ...acesso, caminho: `/act_${contaId}/saved_audiences`, params: { fields: 'id,name,targeting', limit: 50 }, limite: 2 })).find(x => String(x.id) === String(id));
  if (!s?.targeting) recusa('Não achei este público salvo na conta.', 404);
  const alvo = {};
  for (const [k, v] of Object.entries(s.targeting)) {
    if (COPIA.includes(k)) alvo[k] = v;
    else if (!IGNORA.test(k)) recusa(`O público salvo "${texto(s.name, 80)}" usa uma opção que não sei copiar (${texto(k, 40)}). Use ele pelo Gerenciador.`, 422);
  }
  return { id: String(s.id), nome: texto(s.name, 120), alvo, digital: await digital(alvo) };
}

/** Troca nomes por ids conferidos. Só volta o que foi pedido: o resto fica como está. */
export async function resolverPublico(env, acesso, contaId, d) {
  const r = {};
  if (d.interesses !== undefined) r.interesses = await acharInteresses(env, acesso, d.interesses);
  if (d.publicos_incluir !== undefined) r.incluir = await acharPublicos(env, acesso, contaId, d.publicos_incluir);
  if (d.publicos_excluir !== undefined) r.excluir = await acharPublicos(env, acesso, contaId, d.publicos_excluir);
  if (r.incluir?.some(i => r.excluir?.some(e => e.id === i.id))) recusa('O mesmo público não pode entrar e ficar de fora.');
  if (d.publico_salvo) { const { alvo, ...s } = await lerSalvo(env, acesso, contaId, d.publico_salvo); r.salvo = s; }
  for (const k of ['idade_min', 'idade_max', 'genero']) if (d[k] !== undefined) r[k] = d[k];
  if (d.cidades !== undefined) r.cidades = d.cidades;
  return r;
}

const itens = v => Array.isArray(v) && v.length <= 10 && v.every(i => ehId(i?.id));
export function publicoValido(p) {
  const idade = v => v === undefined || (Number.isInteger(v) && v >= 18 && v <= 65);
  return idade(p.idade_min) && idade(p.idade_max) && [undefined, '', 'homens', 'mulheres'].includes(p.genero)
    && (p.cidades === undefined || (Array.isArray(p.cidades) && p.cidades.length <= 5 && p.cidades.every(c => ehId(c?.key))))
    && ['interesses', 'incluir', 'excluir'].every(k => p[k] === undefined || itens(p[k])) && (p.salvo === undefined || ehId(p.salvo?.id));
}

/** `base` é o público de hoje, ou {} para campanha nova. O que não foi pedido não muda. */
export function montarAlvo(base, p) {
  const t = structuredClone(base);
  // A Meta devolve os dois; mandar age_range junto com age_min confunde qual vale.
  delete t.age_range;
  if (p.cidades !== undefined) { t.geo_locations = p.cidades.length ? { cities: p.cidades.map(c => ({ key: String(c.key), ...(c.nome ? { name: c.nome } : {}) })) } : { countries: ['BR'] }; delete t.excluded_geo_locations; }
  if (p.idade_min !== undefined) t.age_min = p.idade_min;
  if (p.idade_max !== undefined) t.age_max = p.idade_max;
  t.age_min = Math.max(18, Number(t.age_min) || 18); t.age_max = Number(t.age_max) || 65;
  if (t.age_min > t.age_max) recusa('A idade mínima ficou maior que a máxima.');
  if (p.genero !== undefined) { delete t.genders; if (p.genero) t.genders = [p.genero === 'homens' ? 1 : 2]; }
  if (p.interesses !== undefined) {
    delete t.interests;
    const grupos = (t.flexible_spec || []).map(({ interests, ...resto }) => resto).filter(g => Object.keys(g).length);
    if (p.interesses.length) grupos.push({ interests: p.interesses.map(i => ({ id: String(i.id), name: i.nome })) });
    if (grupos.length) t.flexible_spec = grupos; else delete t.flexible_spec;
  }
  const lista = (k, v) => { if (v === undefined) return; if (v.length) t[k] = v.map(i => ({ id: String(i.id), name: i.nome })); else delete t[k]; };
  lista('custom_audiences', p.incluir); lista('excluded_custom_audiences', p.excluir);
  if ((t.custom_audiences || []).some(a => (t.excluded_custom_audiences || []).some(e => String(e.id) === String(a.id)))) recusa('O mesmo público não pode entrar e ficar de fora.');
  // O público é o que ele aprovou: a Meta não amplia por conta própria.
  t.targeting_automation = { advantage_audience: 0 };
  return t;
}

/** Nome vai para a prévia, não para a Meta: lá vale o id. */
export function semNomes(t) {
  const limpo = structuredClone(t), so = l => l.map(i => ({ id: String(i.id) }));
  if (limpo.geo_locations?.cities) limpo.geo_locations.cities = limpo.geo_locations.cities.map(({ key, radius, distance_unit }) => ({ key: String(key), ...(radius ? { radius, distance_unit } : {}) }));
  for (const k of ['custom_audiences', 'excluded_custom_audiences']) if (limpo[k]) limpo[k] = so(limpo[k]);
  return limpo;
}

const nomes = (l, junta = ', ') => (l || []).map(i => (typeof i === 'object' ? i.name || i.key || i.id : i)).join(junta);
function lugares(g) {
  if (!g) return '';
  const partes = [];
  if (g.countries?.length) partes.push(g.countries.map(c => (c === 'BR' ? 'Brasil inteiro' : c)).join(', '));
  if (g.regions?.length) partes.push(nomes(g.regions));
  if (g.cities?.length) partes.push(g.cities.map(c => `${c.name || `cidade ${c.key}`}${c.region ? `, ${c.region}` : ''}${c.radius ? ` (+${c.radius} ${c.distance_unit === 'mile' ? 'milhas' : 'km'})` : ''}`).join('; '));
  const resto = Object.entries(g).filter(([k, v]) => !['countries', 'regions', 'cities', 'location_types'].includes(k) && Array.isArray(v)).reduce((n, [, v]) => n + v.length, 0);
  if (resto) partes.push(`mais ${resto} ${resto === 1 ? 'lugar escolhido' : 'lugares escolhidos'} no Gerenciador`);
  return partes.join('; ');
}
const doGrupo = g => Object.values(g || {}).filter(Array.isArray).map(l => nomes(l, ' ou ')).filter(Boolean).join(' ou ');

export function descreverAlvo(t) {
  const max = Number(t.age_max) || 65, genero = t.genders?.length === 1 ? (t.genders[0] === 1 ? 'homens' : 'mulheres') : 'homens e mulheres', fora = lugares(t.excluded_geo_locations);
  const grupos = [...['interests', 'behaviors'].filter(k => t[k]?.length).map(k => ({ [k]: t[k] })), ...(t.flexible_spec || [])].map(doGrupo).filter(Boolean);
  return [
    `Onde: ${lugares(t.geo_locations) || 'não definido'}${fora ? `, menos ${fora}` : ''}`, `Quem: de ${Number(t.age_min) || 18} a ${max >= 65 ? '65 anos ou mais' : `${max} anos`}, ${genero}`,
    ...grupos.map((g, i) => `${i ? 'E também' : 'Interesses'}: ${g}`),
    ...(t.custom_audiences?.length ? [`Só quem está em: ${nomes(t.custom_audiences)}`] : []), ...(t.excluded_custom_audiences?.length ? [`Menos quem está em: ${nomes(t.excluded_custom_audiences)}`] : []),
    ...(doGrupo(t.exclusions) ? [`Menos quem tem: ${doGrupo(t.exclusions)}`] : []), ...(t.locales?.length ? ['Só quem usa certos idiomas'] : []),
    ...(t.targeting_automation?.advantage_audience === 1 ? ['A Meta pode ampliar esse público'] : []),
  ].join('\n');
}

/** Só o que decide quem vê: a Meta acrescenta campos dela ao devolver. */
export function essencia(t) {
  const ids = l => (l || []).map(i => String(i?.id ?? i?.key ?? i)).sort();
  const grupo = g => Object.fromEntries(Object.entries(g || {}).filter(([, v]) => Array.isArray(v) && v.length).map(([k, v]) => [k, ids(v)]));
  const geo = g => { const { location_types, ...r } = g || {}; return Object.fromEntries(Object.entries(r).filter(([, v]) => Array.isArray(v) && v.length).map(([k, v]) => [k, k === 'custom_locations' ? v.length : k === 'cities' ? v.map(c => `${c.key}:${c.radius || 0}`).sort() : ids(v)])); };
  const grupos = [...['interests', 'behaviors'].filter(k => t[k]?.length).map(k => grupo({ [k]: t[k] })), ...(t.flexible_spec || []).map(grupo)].map(canonico).sort();
  return canonico({ geo: geo(t.geo_locations), fora: geo(t.excluded_geo_locations), idade: [Number(t.age_min) || 18, Number(t.age_max) || 65], genero: t.genders?.length === 1 ? t.genders : [], grupos, menos: grupo(t.exclusions), em: ids(t.custom_audiences), nao: ids(t.excluded_custom_audiences), locais: ids(t.locales), amplia: t.targeting_automation?.advantage_audience ?? 0 });
}

const DIAS_MAX = 365;
export async function criarPublico(env, acesso, contaId, { instagram_id, nome, dias }) {
  const certo = texto(nome, 80).trim();
  if (!certo || !ehId(instagram_id) || !Number.isInteger(dias) || dias < 1 || dias > DIAS_MAX) recusa(`O público precisa de nome e de 1 a ${DIAS_MAX} dias.`);
  const { publicos } = await listarPublicos(env, acesso, contaId);
  if (publicos.some(p => simples(p.nome) === simples(certo))) recusa(`Já existe um público chamado "${certo}".`, 409);
  let r;
  try {
    r = await chamarGraph(env, { ...acesso, metodo: 'POST', caminho: `/act_${contaId}/customaudiences`, corpo: {
      name: certo, prefill: true,
      rule: JSON.stringify({ inclusions: { operator: 'or', rules: [{ event_sources: [{ id: String(instagram_id), type: 'ig_business' }], retention_seconds: dias * 86_400, filter: { operator: 'and', filters: [{ field: 'event', operator: 'eq', value: 'ig_business_profile_all' }] } }] } }),
    } });
  } catch (erro) {
    // Sem resposta, pode ter nascido: não se repete sozinho.
    if (/falar com a Meta/.test(String(erro?.message))) erro.incerto = true;
    if (erro instanceof HttpError && /terms|termos/i.test(erro.message)) erro.message += ' Falta o Thiago aceitar os termos de Públicos Personalizados no Gerenciador de Anúncios; só ele pode.';
    throw erro;
  }
  if (!ehId(r?.id)) recusa('A Meta não devolveu o público criado.', 502);
  const [p] = await acharPublicos(env, acesso, contaId, [String(r.id)]);
  return p;
}
