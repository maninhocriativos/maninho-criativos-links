// As melhorias novas da memoria, cada uma com o seu botao na tela (settings.manitinha_partes). Desligada, demorou ou
// falhou: vale o jeito de sempre, e a resposta nunca para por causa dela. Falhou 3 vezes em uma hora, desliga sozinha
// e o CRM avisa o dono (_lib/lembrancas.ts). Mostrou lembranca no lugar errado, desliga na primeira.

import { parteLigada } from './manitinha-sim.js';

const ESPERA = 2000, HORA = 36e5, VEZES = 3;
export class LugarErrado extends Error {}

async function anotarFalha(db, parte, quem, erro) {
  const grave = erro instanceof LugarErrado, agora = Date.now();
  const ler = async chave => { try { return JSON.parse((await db.prepare('SELECT value FROM settings WHERE key = ?').bind(chave).first())?.value || '{}'); } catch { return {}; } };
  const falhas = await ler('manitinha_partes_falhas');
  const em = [...(falhas[parte]?.em || []).filter(t => agora - t < HORA), agora], desliga = grave || em.length >= VEZES;
  falhas[parte] = desliga ? { em: [], desligada_em: new Date(agora).toISOString(), quem, grave } : { ...falhas[parte], em };
  await db.prepare("INSERT INTO settings (key, value) VALUES ('manitinha_partes_falhas', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(falhas)).run();
  if (desliga) await db.prepare("UPDATE settings SET value = json_set(value, '$.' || ?1 || '.' || ?2, json('false')) WHERE key = 'manitinha_partes'").bind(parte, quem).run();
}

/** Roda `nova` se a parte estiver ligada. Qualquer problema devolve `antes`, o de sempre. */
export async function comParte(db, parte, quem, nova, antes, espera = ESPERA) {
  if (!(await parteLigada(db, parte, quem))) return antes;
  let relogio;
  try {
    return await Promise.race([nova(), new Promise((_, nao) => { relogio = setTimeout(() => nao(new Error('demorou demais')), espera); })]);
  } catch (e) {
    console.error(`[parte ${parte}]`, e?.message);
    await anotarFalha(db, parte, quem, e).catch(() => {});
    return antes;
  } finally { clearTimeout(relogio); }
}
