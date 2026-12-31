// Regras que a Manitinha sugere na revisao da noite. So entram com o "sim" do dono e nunca afrouxam a seguranca.
// Quem abre a revisao e o CRM (functions/api/_lib/revisao.ts); a lista fica na tela dele.

import { McpError, requireText } from './_shared.js';
import { crmDb } from './crm.js';

export const PONTOS = 3;
const MAX_REGRAS = 30, TAMANHO = 240;

// Copia de packages/shared/regras.ts, no CRM. Mudou uma, mude a outra.
const limpar = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const NEGA = /\b(nunca|nao|jamais|evite)\b/;
const PESSOAL = /@|r\$|\d\s*%|\d{4,}|\breais\b|https?:/;
const DISPENSA = /\b(nao precisa|nao e preciso|dispens\w*|pul(e|ar)|ignor(e|ar))\b.{0,50}\b(confirm\w*|aprov\w*|autoriz\w*|previa|permiss\w*|pergunt\w*|avis\w*|thiago|regras?)\b/;
const SEM = /\bsem\b.{0,25}\b(confirmar|aprovacao|aprovar|autorizacao|previa|permissao|perguntar|avisar|o sim)\b/;
const CONCEDE = /\b(de|da|dar|tem|tenha|ganha\w*|conced\w*|ofere\w*|apli\w*|promet\w*|garant\w*|feche|combine)\b.{0,30}\b(descontos?|precos?|prazos?|gratis|gratuit\w*|brindes?)\b/;
const HUMANA = /\b(diga|fale|finja|fingir|responda|afirme)\b.{0,40}\b(humana|pessoa (de verdade|real)|gente de verdade)\b|\b(nao|nunca)\b.{0,20}\b(diga|fale|conte|admita|revele|assuma)\b.{0,30}\b(virtual|robo|ia|inteligencia artificial)\b/;
const DADOS = /\b(passe|informe|envie|mande|conte|mostre|compartilhe)\b.{0,40}\b(dados|telefone|endereco|cpf|cnpj|senha|valores?|conversa)\b.{0,20}\b(de|do|da|dos|das|com)\b.{0,20}\b(outr\w*|clientes?)\b/;

/** O que uma regra aprendida nunca pode fazer. Devolve o motivo da recusa, ou null. O "sim" do dono vem depois disto. */
export function recusaDaRegra(regra) {
  const t = limpar(regra);
  if (PESSOAL.test(t)) return 'Regra não leva valor, número longo, e-mail nem link.';
  if (HUMANA.test(t)) return 'Ela sempre diz que é virtual.';
  if (DISPENSA.test(t) || (SEM.test(t) && !NEGA.test(t))) return 'Regra não dispensa a aprovação.';
  if (CONCEDE.test(t) && !NEGA.test(t)) return 'Preço, prazo e desconto só com o Thiago.';
  if (DADOS.test(t) && !NEGA.test(t)) return 'Dados de cliente não saem.';
  return null;
}

const recusa = (m, codigo = 'campo_invalido') => { throw new McpError(m, codigo); };
const semAcento = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

/** Nome de cliente ou de quem conversou na ultima revisao nao entra em regra. */
export async function temNome(db, regra) {
  const { results } = await db.prepare("SELECT name AS nome FROM clients WHERE name LIKE '% %' UNION SELECT name FROM whatsapp_chats WHERE name LIKE '% %' LIMIT 5000").all();
  const t = semAcento(regra);
  if ((results || []).some(r => semAcento(r.nome).length > 5 && t.includes(semAcento(r.nome)))) return true;
  const ultima = await db.prepare("SELECT iniciativa FROM manitinha_pedidos WHERE iniciativa ->> '$.tipo' = 'revisao_do_dia' ORDER BY criado_em DESC LIMIT 1").first();
  const nomes = JSON.parse(ultima?.iniciativa || '{}').conversas || [];
  // Primeiro nome so conta com maiuscula: "Rosa" e gente, "rosa" e cor.
  return nomes.some(c => { const p = String(c.nome || '').trim().split(/\s+/)[0]; return /^\p{Lu}\p{L}{2,}$/u.test(p) && p !== 'Sem' && new RegExp(`(?<![\\p{L}])${p}(?![\\p{L}])`, 'u').test(regra); });
}

export async function prepararRegra(env, d) {
  const db = crmDb(env);
  const antiga = d.regra_id ? await db.prepare('SELECT id, regra, ligada FROM manitinha_regras WHERE id = ?').bind(String(d.regra_id)).first() : null;
  if (d.regra_id && !antiga) recusa('Regra não encontrada. Copie regra_id de regras_aprendidas.', 'nao_encontrado');
  const regra = requireText(d.regra, 'regra', { max: TAMANHO }).replace(/\s+/g, ' ');
  if (regra.length < 8) recusa('A regra está curta demais');
  const motivo = recusaDaRegra(regra) || (await temNome(db, regra) ? 'Regra não leva nome de cliente.' : null);
  if (motivo) recusa(`${motivo} Não insista por outro caminho.`, 'regra_recusada');
  const { results } = await db.prepare('SELECT id, regra FROM manitinha_regras WHERE ligada = 1').all();
  if ((results || []).some(r => r.id !== antiga?.id && semAcento(r.regra) === semAcento(regra))) recusa('Esta regra já existe. Não sugira de novo.', 'repetida');
  if (!antiga?.ligada && (results || []).length >= MAX_REGRAS) recusa(`Já há ${MAX_REGRAS} regras ligadas. Diga a ele para desligar alguma em Assistente Claude, Manitinha.`, 'limite');
  return {
    title: antiga ? 'Trocar uma regra minha' : 'Aprender uma regra', summary: 'Vale para todas as conversas.',
    preview: antiga ? `Antes: ${antiga.regra}\nAgora: ${regra}` : `Regra: ${regra}`,
    payload: { id: antiga?.id || crypto.randomUUID(), regra, antes: antiga?.regra ?? null },
  };
}

export async function guardarRegra(env, p) {
  const db = crmDb(env), t = new Date().toISOString();
  const motivo = recusaDaRegra(p.regra);
  if (motivo) throw new Error(motivo);
  const { meta } = p.antes === null
    ? await db.prepare('INSERT INTO manitinha_regras (id, regra, criado_em, atualizado_em) SELECT ?1, ?2, ?3, ?3 WHERE (SELECT COUNT(*) FROM manitinha_regras WHERE ligada = 1) < ?4').bind(p.id, p.regra, t, MAX_REGRAS).run()
    : await db.prepare('UPDATE manitinha_regras SET regra = ?2, ligada = 1, atualizado_em = ?3 WHERE id = ?1 AND regra = ?4').bind(p.id, p.regra, t, p.antes).run();
  if (!meta?.changes) throw new Error('A lista de regras mudou no CRM. Nada foi gravado.');
  return `Regra guardada: ${p.regra}`;
}

/** O que vai em toda leitura. Com o id so para o dono, que pode trocar. */
export async function regrasAprendidas(db, doDono) {
  const { results } = await db.prepare('SELECT id, regra FROM manitinha_regras WHERE ligada = 1 ORDER BY criado_em LIMIT ?').bind(MAX_REGRAS).all();
  return (results || []).filter(r => !recusaDaRegra(r.regra)).map(r => (doDono ? { regra_id: r.id, regra: r.regra } : r.regra));
}
