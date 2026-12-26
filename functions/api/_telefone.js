/**
 * Telefone em um lugar só, no repositório de links: formulários públicos,
 * checkout, Worker de cobrança e conector MCP.
 *
 * CÓPIA de packages/shared/telefone.ts do CRM, sem os tipos, como já é feito
 * com cobranca.js e financas.js. Mudou lá? Gere de novo aqui.
 *
 * REGRA: guarda-se só dígitos, com o código do país (E.164 sem o "+").
 * Normaliza-se na BORDA, uma vez. Nunca volte a usar "se tem 10 ou 11 dígitos,
 * põe 55": isso transforma número dos Estados Unidos em brasileiro.
 */

const DDDS = new Set(
  ('11 12 13 14 15 16 17 18 19 21 22 24 27 28 31 32 33 34 35 37 38 41 42 43 44 45 46 47 48 49 '
    + '51 53 54 55 61 62 63 64 65 66 67 68 69 71 73 74 75 77 79 81 82 83 84 85 86 87 88 89 91 92 93 94 95 96 97 98 99').split(' ')
);

/** Para o seletor da tela e para a máscara. Não é lista de permissão: país fora
 *  daqui continua podendo ser salvo, só não ganha máscara própria. */
const BRASIL = { ddi: '55', iso: 'BR', nome: 'Brasil', local: 11 };

export const PAISES = [
  BRASIL,
  { ddi: '1', iso: 'US', nome: 'Estados Unidos e Canadá', local: 10 },
  { ddi: '351', iso: 'PT', nome: 'Portugal', local: 9 },
  { ddi: '54', iso: 'AR', nome: 'Argentina', local: 11 },
  { ddi: '598', iso: 'UY', nome: 'Uruguai', local: 9 },
  { ddi: '595', iso: 'PY', nome: 'Paraguai', local: 9 },
  { ddi: '56', iso: 'CL', nome: 'Chile', local: 9 },
  { ddi: '57', iso: 'CO', nome: 'Colômbia', local: 10 },
  { ddi: '51', iso: 'PE', nome: 'Peru', local: 9 },
  { ddi: '52', iso: 'MX', nome: 'México', local: 10 },
  { ddi: '34', iso: 'ES', nome: 'Espanha', local: 9 },
  { ddi: '39', iso: 'IT', nome: 'Itália', local: 10 },
  { ddi: '44', iso: 'GB', nome: 'Reino Unido', local: 10 },
  { ddi: '33', iso: 'FR', nome: 'França', local: 9 },
  { ddi: '49', iso: 'DE', nome: 'Alemanha', local: 11 },
  { ddi: '31', iso: 'NL', nome: 'Países Baixos', local: 9 },
  { ddi: '41', iso: 'CH', nome: 'Suíça', local: 9 },
  { ddi: '353', iso: 'IE', nome: 'Irlanda', local: 9 },
  { ddi: '61', iso: 'AU', nome: 'Austrália', local: 9 },
  { ddi: '81', iso: 'JP', nome: 'Japão', local: 10 },
  { ddi: '244', iso: 'AO', nome: 'Angola', local: 9 },
  { ddi: '258', iso: 'MZ', nome: 'Moçambique', local: 9 },
].filter((p, i, todos) => todos.findIndex(o => o.ddi === p.ddi) === i);

// O DDI mais longo primeiro: senão "1" casaria antes de "351".
const PORDDI = [...PAISES].sort((a, b) => b.ddi.length - a.ddi.length);

export const soDigitos = (valor) => String(valor ?? '').replace(/\D/g, '');

/** O país de um número já guardado. null quando o DDI não está na lista. */
export function paisDoTelefone(guardado) {
  const d = soDigitos(guardado);
  return PORDDI.find(p => d.startsWith(p.ddi) && d.length > p.ddi.length) ?? null;
}

/**
 * Lê um valor que JÁ está guardado (E.164). Só limpa; nunca inventa código de
 * país. É o que se usa no miolo do sistema — `normalizarTelefone` é só para
 * texto digitado. Usar a normalização aqui transformaria 12125551234, dos
 * Estados Unidos, em 5512125551234.
 */
export function lerGuardado(valor) {
  const d = soDigitos(valor);
  return d.length >= 8 && d.length <= 15 ? d : '';
}

/**
 * Deixa o número pronto para guardar, A PARTIR DO QUE A PESSOA DIGITOU.
 * Não use em valor que já saiu do banco: para isso existe `lerGuardado`.
 * `ddi` é o país escolhido na tela e só
 * vale para número digitado sem código do país. Começou com "+", respeita o
 * que veio. Devolve '' quando não dá para ler como telefone.
 */
export function normalizarTelefone(valor, ddi = '55') {
  const bruto = String(valor ?? '').trim();
  if (!bruto || !/^\+?[\d\s().-]{6,30}$/.test(bruto)) return '';
  const d = soDigitos(bruto).replace(/^0+/, '');
  // A E.164 não passa de 15 dígitos: acima disso não é telefone de lugar nenhum.
  if (!d || d.length > 15) return '';
  // Com "+" o número já vem completo: não se inventa código de país em cima.
  if (bruto.startsWith('+')) return d;
  const pais = PAISES.find(p => p.ddi === String(ddi)) ?? BRASIL;
  // Já traz o próprio DDI? Só se, tirando o DDI, ainda sobrar número demais
  // para ser local — é o que separa 5592... (com DDI) de 92... (sem).
  const temDdi = d.startsWith(pais.ddi) && d.length > pais.local;
  return pais.ddi + (temDdi ? d.slice(pais.ddi.length) : d);
}

/**
 * Serve para barrar o que quebraria o servidor de mensagens. No Brasil confere
 * DDD de verdade e o formato de celular ou fixo; fora, confere o tamanho que a
 * E.164 permite, porque não dá para conhecer a regra de cada país.
 */
export function telefoneValido(valor, ddi = '55') {
  const e164 = normalizarTelefone(valor, ddi);
  if (e164.length < 8 || e164.length > 15) return false;
  const pais = paisDoTelefone(e164);
  if (!pais) return true;
  const local = e164.slice(pais.ddi.length);
  if (pais.iso === 'BR') {
    return DDDS.has(local.slice(0, 2)) && /^(9\d{8}|[2-5]\d{7})$/.test(local.slice(2));
  }
  return local.length >= 6 && local.length <= pais.local;
}

/**
 * Para quem recebe ora valor guardado, ora digitado (checkout, importação).
 * Se os dígitos já começam com um código de país conhecido, respeita-os; se
 * não, trata como número digitado e completa com o país. Evita os dois erros:
 * inventar país em cima de quem já tem, e deixar sem país quem não tem.
 */
export function lerTelefone(valor, ddi = '55') {
  const guardado = lerGuardado(valor);
  return guardado && paisDoTelefone(guardado) ? guardado : normalizarTelefone(valor, ddi);
}

/** Como o número aparece na tela: código do país à vista e DDD entre parênteses. */
export function mascaraTelefone(guardado) {
  const d = soDigitos(guardado);
  if (!d) return '';
  const pais = paisDoTelefone(d);
  if (!pais) return `+${d}`;
  const local = d.slice(pais.ddi.length);
  if (pais.iso === 'BR' && (local.length === 10 || local.length === 11)) {
    const corte = local.length === 11 ? 7 : 6;
    return `+55 (${local.slice(0, 2)}) ${local.slice(2, corte)}-${local.slice(corte)}`;
  }
  if (pais.iso === 'US' && local.length === 10) {
    return `+1 (${local.slice(0, 3)}) ${local.slice(3, 6)}-${local.slice(6)}`;
  }
  return `+${pais.ddi} ${local.replace(/(\d{3})(?=\d)/g, '$1 ')}`.trimEnd();
}

/**
 * Chave para parear conversa com cliente. No Brasil o WhatsApp ainda usa muito
 * o número sem o nono dígito (no banco há 50 conversas assim), então os dois
 * viram a mesma chave. Fora do Brasil isso NÃO vale: compara o número inteiro,
 * senão dois países diferentes colidiriam pelo fim do número.
 */
export function chaveTelefone(valor) {
  const d = lerGuardado(valor);
  if (!d) return '';
  const pais = paisDoTelefone(d);
  if (pais?.iso !== 'BR') return d;
  const local = d.slice(2);
  return `55${local.length === 11 && local[2] === '9' ? local.slice(0, 2) + local.slice(3) : local}`;
}
