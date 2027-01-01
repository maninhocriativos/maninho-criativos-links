import test from 'node:test';
import assert from 'node:assert/strict';
import { horarioDosClientes } from '../workers/mcp/manitinha-contexto.js';
import { AJUSTES } from '../workers/mcp/manitinha-sistema.js';

test('expediente: ela sabe de quem é a vez, e só aceita horário e dia de verdade', () => {
  assert.deepEqual(horarioDosClientes({ expediente: 0 }), {});
  assert.deepEqual(horarioDosClientes(null), {});
  const t = horarioDosClientes({ expediente: 1, exp_de: '09:00', exp_ate: '17:00', sem_exp: '2027-02-09' }).horario_dos_clientes;
  assert.match(t, /das 09:00 às 17:00.*2027-02-09/);
  const aceita = (k, v) => AJUSTES[k][3](v);
  assert.deepEqual([aceita('expediente_termina', '17:30'), aceita('expediente_termina', '25:00'), aceita('expediente_termina', ''), aceita('dia_sem_expediente', '2027-02-09'), aceita('dia_sem_expediente', ''), aceita('dia_sem_expediente', 'amanhã')], [true, false, false, true, true, false]);
});
