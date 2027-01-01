// O que a Manitinha muda no proprio sistema quando o dono pede: a trava de uma conversa, configuracoes
// do CRM e permissoes. Mesmo contrato de crm-escrita.js: preparar* confere e devolve a previa.
//
// So entra o que esta nas listas daqui. Pix, telefones, senhas e chaves ficam na tela: trocar um deles por
// conversa desviaria dinheiro ou o comando dela.

import { McpError, oneOf, permissoesDesligadas, requireText } from './_shared.js';
import { crmDb } from './crm.js';
import { ACOES } from './approvals.js';
import { definirPermissao, TODAS_LEITURAS } from './permissoes.js';

const recusa = (mensagem, codigo = 'campo_invalido') => { throw new McpError(mensagem, codigo); };
const NA_TELA = 'https://crm.maninhocriativos.com.br/claude';
const registro = (env, entity, id, metadata) => crmDb(env).prepare(
  `INSERT INTO audit_logs (id, user_id, action, entity, entity_id, metadata, ip_address, user_agent, created_at)
   VALUES (?, NULL, 'update', ?, ?, ?, NULL, 'maninho-mcp', datetime('now'))`
).bind(crypto.randomUUID(), entity, id, JSON.stringify({ via: 'Manitinha, a pedido do dono', ...metadata }));

// ── uma conversa ──

const NOME = "COALESCE(NULLIF(apelido, ''), NULLIF(name, ''), NULLIF(push_name, ''))";

/** Telefone inteiro ganha. Pelo final, so se houver uma conversa: travar a pessoa errada deixaria um cliente sem resposta. */
export async function conversaCerta(env, telefone) {
  const numero = String(telefone || '').replace(/\D/g, '');
  if (numero.length < 8) recusa('Informe o telefone da conversa, de manitinha_consultar conversas');
  const { results } = await crmDb(env).prepare(`SELECT phone, ${NOME} AS nome FROM whatsapp_chats WHERE phone = ?1 OR phone LIKE ?2`).bind(numero, `%${numero.slice(-8)}`).all();
  const certa = results.find(c => c.phone === numero) || (results.length === 1 ? results[0] : null);
  if (!certa) recusa(results.length ? 'Há mais de uma conversa com esse final. Copie o telefone inteiro da lista.' : 'Não achei conversa com esse número. Veja em conversas.', 'nao_encontrado');
  if (!/^\d{8,15}$/.test(certa.phone)) recusa('Em grupo eu já não respondo');
  return certa;
}

const EFEITOS = {
  travar: ['Travar', 'Paro de responder esta conversa até você liberar'],
  liberar: ['Liberar', 'Volto a responder o que a pessoa escrever daqui para a frente'],
  retomar: ['Voltar a responder', 'Respondo o que a pessoa escreveu enquanto você atendia'],
  resolver: ['Tirar da espera', 'O Thiago já resolveu com esta pessoa: sai da lista de quem espera por ele'],
  arquivar: ['Arquivar', 'Sai da lista. Volta sozinha se a pessoa escrever'],
  desarquivar: ['Desarquivar', 'Volta para a lista'],
};
export const prepararConversa = fazer => async (env, args, pedido) => {
  const c = await conversaCerta(env, args.telefone);
  // Travar a conversa dele tiraria dele o jeito de destravar.
  if (c.phone === pedido.phone) recusa('Esta é a conversa dele com você. Para te desligar aqui, ele usa a tela do CRM.', 'so_na_tela');
  if (fazer === 'retomar' && (await crmDb(env).prepare('SELECT ligada FROM manitinha_conversas WHERE phone = ?').bind(c.phone).first())?.ligada === 0) recusa('Esta conversa está travada. Para voltar, use liberar_conversa.', 'travada');
  if (fazer === 'resolver' && (await crmDb(env).prepare('SELECT esperando_dono FROM manitinha_conversas WHERE phone = ?').bind(c.phone).first())?.esperando_dono !== 1) recusa(`${c.nome || c.phone} já não está na lista de espera. Diga isso a ele, sem preparar nada.`, 'sem_mudanca');
  const [verbo, efeito] = EFEITOS[fazer];
  return { title: `${verbo} a conversa com ${c.nome || c.phone}`, summary: efeito, preview: `Quem: ${c.nome || 'sem nome'} (${c.phone})\n${efeito}`, payload: { fazer, phone: c.phone, nome: c.nome || c.phone } };
};

export async function mudarConversa(env, p) {
  const db = crmDb(env), agora = new Date().toISOString();
  if (p.fazer === 'arquivar' || p.fazer === 'desarquivar') {
    const { meta } = await db.prepare('UPDATE whatsapp_chats SET arquivada = ? WHERE phone = ?').bind(p.fazer === 'arquivar' ? 1 : 0, p.phone).run();
    if (!meta?.changes) throw new Error('A conversa não foi encontrada');
  } else if (p.fazer === 'resolver') {
    await db.prepare('UPDATE manitinha_conversas SET esperando_dono = 0, motivo = NULL WHERE phone = ? AND esperando_dono = 1').bind(p.phone).run();
  } else if (p.fazer === 'retomar') {
    // O mesmo que o botao Reativar da tela: o CRM pega o que ficou sem resposta no proximo ciclo.
    await db.prepare(
      `INSERT INTO manitinha_conversas (phone, reativada_em) VALUES (?1, ?2)
       ON CONFLICT(phone) DO UPDATE SET reativada_em = excluded.reativada_em, esperando_dono = 0, motivo = NULL`
    ).bind(p.phone, agora).run();
  } else {
    // O mesmo que a chave da tela faz (functions/api/whatsapp/manitinha.ts, no CRM). Com ligada_em, mensagem antiga nao e respondida.
    await db.prepare(
      `INSERT INTO manitinha_conversas (phone, ligada, ligada_em) VALUES (?1, ?2, ?3)
       ON CONFLICT(phone) DO UPDATE SET ligada = excluded.ligada, ligada_em = excluded.ligada_em, esperando_dono = 0, motivo = NULL`
    ).bind(p.phone, p.fazer === 'liberar' ? 1 : 0, agora).run();
  }
  await registro(env, 'manitinha', p.phone, { fazer: p.fazer }).run();
  if (p.fazer === 'travar') return `conversa com ${p.nome} travada no sistema. Você não responde mais essa pessoa até o Thiago liberar.`;
  if (p.fazer === 'resolver') return `${p.nome} saiu da lista de quem espera resposta.`;
  if (p.fazer === 'retomar') return `voltei a cuidar da conversa com ${p.nome}. A resposta sai em um ou dois minutos.`;
  if (p.fazer === 'liberar') return `conversa com ${p.nome} liberada. Você responde o que chegar a partir de agora.`;
  return `conversa com ${p.nome} ${p.fazer === 'arquivar' ? 'arquivada' : 'de volta à lista'}.`;
}

// ── configuracoes ──

const simNao = v => typeof v === 'boolean', inteiro = (a, b) => v => Number.isInteger(v) && v >= a && v <= b, numero = (a, b) => v => typeof v === 'number' && v >= a && v <= b;
const texto = max => v => typeof v === 'string' && v.trim().length >= 10 && v.length <= max;
const hora = v => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const horarios = v => Array.isArray(v) && v.length === 3 && v.every(h => /^([01]\d|2[0-3]):[0-5]\d$/.test(h)) && v[0] >= '08:00' && v[2] <= '20:00' && v[0] < v[1] && v[1] < v[2];
// argumento: [chave em settings, campo, rotulo, confere, como preencher, valor quando vazio]
export const AJUSTES = {
  manitinha_ligada: ['manitinha', 'ligada', 'Manitinha respondendo o WhatsApp', v => v === false, 'só false: desliga você para todo mundo, e religar é na tela', false],
  manitinha_atende: ['manitinha', 'modo', 'Quem a Manitinha atende', v => ['todas', 'escolhidas'].includes(v), 'todas ou escolhidas', 'escolhidas'],
  pausa_min: ['manitinha', 'pausaMin', 'Minutos até ela voltar, quando você entrou na conversa e o cliente ficou sem resposta', inteiro(10, 1440), 'de 10 a 1440', 20],
  aviso_na_pausa_min: ['manitinha', 'avisoNaPausaMin', 'Minutos até te avisar de cliente sem a sua resposta', inteiro(0, 240), 'de 0 a 240; 0 desliga', 20],
  expediente: ['manitinha', 'expediente', 'De segunda a sexta, no seu expediente, quem atende os clientes é você', simNao, 'true ou false', false],
  expediente_comeca: ['manitinha', 'expedienteDe', 'Hora em que você começa a atender', hora, 'HH:MM', '09:00'],
  expediente_termina: ['manitinha', 'expedienteAte', 'Hora em que a Manitinha assume os clientes', hora, 'HH:MM', '17:00'],
  dia_sem_expediente: ['manitinha', 'semExpedienteEm', 'Dia de folga ou feriado em que a Manitinha atende o dia todo', v => v === '' || /^\d{4}-\d{2}-\d{2}$/.test(v), 'AAAA-MM-DD, um dia só; vazio tira', ''],
  duracao_da_reuniao: ['manitinha', 'reuniaoMin', 'Duração padrão das reuniões, em minutos', inteiro(15, 240), 'de 15 a 240', 30],
  folga_entre_reunioes: ['manitinha', 'reuniaoFolga', 'Minutos livres entre reuniões', inteiro(0, 120), 'de 0 a 120', 15],
  limite_diario: ['manitinha', 'limiteDiario', 'Respostas dela por dia', inteiro(1, 500), 'de 1 a 500', 30],
  iniciativas_por_dia: ['manitinha', 'iniciativasPorDia', 'Vezes por dia que ela puxa assunto com você', inteiro(0, 8), 'de 0 a 8', 0],
  revisao_da_noite: ['manitinha', 'revisaoDaNoite', 'Revisão do dia às 20h30', simNao, 'true ou false', true],
  cobranca_automatica: ['company', 'billingEnabled', 'Cobrança automática do sistema', simNao, 'true ou false', false],
  horarios_dos_lembretes: ['company', 'billingTimes', 'Horários dos lembretes de cobrança', horarios, 'três horários HH:MM, em ordem, das 08:00 às 20:00', ['09:00', '13:00', '17:00']],
  lembrete_dias_antes: ['company', 'billingBeforeDays', 'Dias antes do vencimento para o lembrete antecipado', inteiro(0, 10), 'de 0 a 10; 0 desliga', 3],
  lembrete_dias_depois: ['company', 'billingAfterDays', 'Dias depois do vencimento para cobrar quem não pagou', inteiro(0, 10), 'de 0 a 10; 0 desliga', 1],
  multa: ['company', 'lateFeePercent', 'Multa por atraso (%)', numero(0, 20), 'de 0 a 20', 0],
  juros: ['company', 'lateInterestPercent', 'Juros por mês (%)', numero(0, 10), 'de 0 a 10', 0],
  imagem_na_cobranca: ['company', 'chargeCard', 'Imagem junto da cobrança', simNao, 'true ou false', true],
  recibo_automatico: ['company', 'autoReceiptOnPayment', 'Recibo automático quando o cliente paga', simNao, 'true ou false', false],
  resposta_ao_orcamento: ['company', 'leadReplyEnabled', 'Mensagem automática para quem pede orçamento', simNao, 'true ou false', false],
  texto_do_orcamento: ['company', 'leadReplyMessage', 'Texto para quem pede orçamento', texto(1000), 'texto de 10 a 1000 letras', ''],
  texto_da_cobranca: ['company', 'chargeReminderMessage', 'Texto da mensagem de cobrança', texto(1500), 'texto de 10 a 1500 letras', ''],
};
const lerAjustes = async env => {
  const { results } = await crmDb(env).prepare("SELECT key, value FROM settings WHERE key IN ('manitinha', 'company')").all();
  const de = k => { try { return JSON.parse(results.find(r => r.key === k)?.value || 'null'); } catch { return null; } };
  return { manitinha: de('manitinha'), company: de('company') };
};
const valorDe = (tudo, [chave, campo, , , , padrao]) => tudo[chave]?.[campo] ?? padrao;
const dizer = v => (v === true ? 'ligado' : v === false ? 'desligado' : Array.isArray(v) ? v.join(', ') : v === '' ? 'vazio' : String(v));

export async function prepararAjuste(env, args) {
  const ajuste = oneOf(args.configuracao, Object.keys(AJUSTES), 'configuracao'), linha = AJUSTES[ajuste];
  const [chave, campo, rotulo, confere, como] = linha, v = args.valor_novo;
  if (!confere(v)) recusa(`valor_novo de ${ajuste}: ${como}`);
  const tudo = await lerAjustes(env);
  if (!tudo[chave]) recusa('Essa parte ainda não foi salva na tela do CRM. Ele precisa salvar lá uma vez.', 'sem_configuracao');
  const antes = valorDe(tudo, linha);
  if (JSON.stringify(antes) === JSON.stringify(v)) recusa(`Já está assim: ${dizer(v)}`, 'sem_mudanca');
  if (campo === 'billingEnabled' && v) {
    // As mesmas travas da tela (functions/api/configuracoes, no CRM).
    const temChave = await crmDb(env).prepare("SELECT json_extract(secret_fields, '$.apiKey') IS NOT NULL AS ok FROM integrations WHERE provider = 'infinitpay' AND principal = 1").first();
    if (!temChave?.ok) recusa('Falta a chave de API da InfinitePay. Ele salva em Configurações, API Hub.', 'so_na_tela');
    if (tudo.company.billingTestMode !== false && !tudo.company.billingTestPhone) recusa('Está em modo de teste e falta o WhatsApp do teste. Ele salva em Configurações.', 'so_na_tela');
  }
  const nota = campo === 'ligada' ? '\nPara eu voltar, só você religando na tela do CRM' : campo === 'billingEnabled' && v && tudo.company.billingTestMode !== false ? '\nEstá em modo de teste: os lembretes vão só para você' : '';
  return { title: `Mudar configuração: ${rotulo}`.slice(0, 200), summary: 'Vale para o sistema todo.', preview: `Era: ${dizer(antes)}\nFica: ${dizer(v)}${nota}`, payload: { ajuste, valor: v, antes } };
}

export async function mudarAjuste(env, p) {
  const linha = AJUSTES[p.ajuste], [chave, campo, rotulo] = linha, db = crmDb(env), agora = new Date().toISOString();
  if (JSON.stringify(valorDe(await lerAjustes(env), linha)) !== JSON.stringify(p.antes)) throw new Error('Essa configuração mudou depois da prévia. Prepare de novo.');
  // Abrir para mais gente vale daqui para a frente: ninguem recebe resposta a mensagem antiga.
  const junto = campo === 'modo' ? ['ligadaEm', agora] : campo === 'leadReplyEnabled' && p.valor ? ['leadReplySince', agora] : null;
  const pares = [[campo, p.valor], ...(junto ? [junto] : [])];
  // json_set troca so estes campos: o resto da tela fica como esta.
  const { meta } = await db.prepare(`UPDATE settings SET value = json_set(value, ${pares.map(([c]) => `'$.${c}', json(?)`).join(', ')}), updated_at = datetime('now') WHERE key = ?`)
    .bind(...pares.map(([, v]) => JSON.stringify(v)), chave).run();
  if (!meta?.changes) throw new Error('A configuração não foi encontrada');
  await registro(env, 'settings', chave, { campo }).run();
  return `${rotulo}: ${dizer(p.valor)}.`;
}

// ── permissoes ──

export async function prepararPermissao(env, args) {
  const chave = requireText(args.permissao, 'permissao', { max: 60 });
  if (typeof args.ligar !== 'boolean') recusa('ligar deve ser true ou false', 'campo_ausente');
  const acao = ACOES.find(a => a.tool === chave), alvo = acao || TODAS_LEITURAS.find(l => l.tool === chave);
  if (!alvo) recusa('Permissão desconhecida. Copie a chave de manitinha_consultar configuracoes.', 'nao_encontrado');
  if (acao?.sensivel) recusa(`Código e publicação só mudam na tela: ${NA_TELA}`, 'so_na_tela');
  const ligada = !(await permissoesDesligadas(env)).has(chave);
  if (ligada === args.ligar) recusa(`Essa permissão já está ${ligada ? 'ligada' : 'desligada'}`, 'sem_mudanca');
  return {
    title: `${args.ligar ? 'Ligar' : 'Desligar'} permissão: ${alvo.rotulo}`.slice(0, 200), summary: 'Vale para a Manitinha e para o Claude.',
    preview: `Onde: ${alvo.area}\n${!args.ligar ? 'Eu e o Claude paramos de fazer isso' : acao ? 'Passa a valer, sempre perguntando antes' : 'Eu e o Claude passamos a ver isso'}`,
    payload: { permissao: chave, ligar: args.ligar, rotulo: alvo.rotulo },
  };
}

export async function mudarPermissao(env, p) {
  // Nunca liga em "direto": isso ele so escolhe na tela.
  const modo = !p.ligar ? 'desligado' : ACOES.some(a => a.tool === p.permissao) ? 'aprovacao' : 'automatico';
  await definirPermissao(env, p.permissao, modo, 'Thiago, pela Manitinha');
  return `Permissão "${p.rotulo}" ${p.ligar ? 'ligada' : 'desligada'}.`;
}

// ── falhas ──

export async function prepararErro(env, args) {
  const codigo = String(args.id || '');
  const e = /^[0-9a-f]{32}$/.test(codigo) ? await crmDb(env).prepare('SELECT mensagem, rota, vezes FROM erros WHERE impressao = ?').bind(codigo).first() : null;
  if (!e) recusa('Não achei essa falha. Copie o código de erros_do_sistema.', 'nao_encontrado');
  return { title: 'Marcar falha como resolvida', summary: 'Só tira da lista. Se acontecer de novo, ela volta.', preview: `Falha: ${String(e.mensagem).slice(0, 200)}\nOnde: ${e.rota || 'sem rota'}\nIsto só tira da lista, não conserta`, payload: { impressao: codigo } };
}

export async function resolverErro(env, p) {
  await crmDb(env).prepare('DELETE FROM erros WHERE impressao = ?').bind(p.impressao).run();
  await registro(env, 'erros', p.impressao, {}).run();
  return 'Falha tirada da lista.';
}

/** Como o sistema esta hoje, so com o que ela pode mudar. */
export async function configuracoesDeHoje(env) {
  const [tudo, fora, travadas] = await Promise.all([
    lerAjustes(env), permissoesDesligadas(env),
    crmDb(env).prepare(`SELECT k.phone AS telefone, ${NOME} AS nome FROM manitinha_conversas k LEFT JOIN whatsapp_chats c ON c.phone = k.phone WHERE k.ligada = 0 LIMIT 50`).all(),
  ]);
  return JSON.stringify({
    configuracoes: Object.fromEntries(Object.entries(AJUSTES).map(([k, l]) => [k, { o_que_e: l[2], hoje: valorDe(tudo, l), aceita: l[4] }])),
    permissoes: [...ACOES, ...TODAS_LEITURAS].map(a => ({ permissao: a.tool, o_que_e: a.rotulo, ligada: !fora.has(a.tool), ...(a.sensivel ? { so_na_tela: true } : {}) })),
    conversas_travadas: travadas.results || [],
  });
}
