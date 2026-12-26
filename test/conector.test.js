// Testes do pacote conector: contrato do adaptador, cursor, retomada sem
// duplicar, mídia durável, isolamento entre empresas e bloqueio de envio pelo
// canal errado. Nenhum teste toca a rede.

import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { inspect } from 'node:util';

import {
  VERSAO, verificarCompatibilidade, ErroDeCompatibilidade,
  ClienteHub, ErroDoHub,
  CANAIS, ErroDeEnvio, chaveDaConversa, resolverEnvio, janelaDeResposta,
  validarAdaptador, ErroDeAdaptador, avaliarPlataforma,
  ConsumidorDeEventos, ProcessadorDeMidias,
  instalar, plano, SCHEMA_ALVO,
} from '../pacote-conector/src/index.js';
import { adaptadorSqlite } from '../pacote-conector/src/adaptadores/sqlite.js';

function bancoNovo() {
  const db = new DatabaseSync(':memory:');
  const adaptador = adaptadorSqlite(db, { nome: 'teste' });
  return { db, adaptador };
}

async function instalarEm(adaptador) {
  return instalar({
    adaptador,
    executarSql: sql => adaptador.executarSql(sql),
    schemaAtual: () => adaptador.schemaAtual(),
    registrarSchema: m => adaptador.registrarSchema(m),
    info: { api: 'v1' },
  });
}

/** Hub de mentira: responde o que o teste mandar. */
function hubFalso(respostas = {}) {
  return {
    chamadas: [],
    async eventos({ desde = 0, limite = 100 }) {
      this.chamadas.push({ tipo: 'eventos', desde, limite });
      if (respostas.eventosErro) throw respostas.eventosErro;
      const lista = (respostas.eventos || []).filter(e => e.id > desde).slice(0, limite);
      return { eventos: lista };
    },
    async baixarMidia(caminho) {
      this.chamadas.push({ tipo: 'midia', caminho });
      if (respostas.midiaErro) throw respostas.midiaErro;
      return { bytes: new Uint8Array([1, 2, 3, 4]), mime: 'image/png' };
    },
  };
}

function eventoDe(id, { empresa = 'alfa', conta = '1784100', participante = 'cliente-1', texto = 'oi', mid = `m${id}`, midia = '', tipo = 'mensagem.recebida', conversa = 10 } = {}) {
  return {
    id, tipo, conversa_id: conversa, empresa,
    dados: {
      mid, texto, midia_tipo: midia, participante_id: participante,
      ocorrido_em: '2026-12-24 10:00:00',
      conta: { id: 1, ig_user_id: conta, username: 'perfil' },
    },
  };
}

describe('pacote conector — instalação e compatibilidade', () => {
  test('instala as migrações e é idempotente', async () => {
    const { adaptador } = bancoNovo();
    const primeira = await instalarEm(adaptador);
    assert.equal(primeira.schema, SCHEMA_ALVO);
    assert.equal(primeira.migracoes_aplicadas.length, SCHEMA_ALVO);

    const segunda = await instalarEm(adaptador);
    assert.deepEqual(segunda.migracoes_aplicadas, [], 'reinstalar não reaplica nada');
    assert.equal(segunda.versao, VERSAO);
  });

  test('recusa um Hub de API desconhecida em vez de falhar no atendimento', () => {
    assert.throws(() => verificarCompatibilidade({ api: 'v9' }), ErroDeCompatibilidade);
  });

  test('o adaptador incompleto é recusado na subida, com a lista do que falta', () => {
    try {
      validarAdaptador({ lerCursor() {} });
      assert.fail('devia recusar');
    } catch (erro) {
      assert.ok(erro instanceof ErroDeAdaptador);
      assert.ok(erro.faltando.includes('registrarMensagem'));
    }
  });

  test('plataforma sem canal personalizado vira limitação registrada, não promessa', () => {
    const parcial = avaliarPlataforma({ entradaDeMensagens: true });
    assert.equal(parcial.integravel, false);
    assert.ok(parcial.limitacoes.some(l => l.recurso === 'canalPersonalizado'));
    assert.match(parcial.recomendacao, /antes de prometer/);

    const completa = avaliarPlataforma({
      canalPersonalizado: true, entradaDeMensagens: true,
      identificacaoDeConversa: true, capturaDeRespostas: true,
    });
    assert.equal(completa.integravel, true);
  });

  test('habilitar Instagram não desliga o WhatsApp, e suspender também não', () => {
    const base = plano({ canais: ['whatsapp'] });
    const com = base.comInstagram();
    assert.deepEqual(com.canais.sort(), ['instagram', 'whatsapp']);
    const sem = com.semInstagram();
    assert.deepEqual(sem.canais, ['whatsapp'], 'suspender Instagram preserva o WhatsApp');
  });
});

describe('pacote conector — identificação e envio', () => {
  test('a conversa é identificada por empresa, canal, conta e externo', () => {
    const a = chaveDaConversa({ empresa: 'alfa', canal: CANAIS.INSTAGRAM, contaReceptora: '1', externoId: 'x' });
    const b = chaveDaConversa({ empresa: 'beta', canal: CANAIS.INSTAGRAM, contaReceptora: '1', externoId: 'x' });
    assert.notEqual(a, b, 'mesma conta em empresas diferentes não é a mesma conversa');
    assert.throws(() => chaveDaConversa({ empresa: 'alfa', canal: 'sms', contaReceptora: '1', externoId: 'x' }), ErroDeEnvio);
    assert.throws(() => chaveDaConversa({ empresa: 'alfa', canal: CANAIS.INSTAGRAM, contaReceptora: '', externoId: 'x' }), ErroDeEnvio);
  });

  test('cada canal sai pelo seu caminho e nunca pelo outro', () => {
    const agora = new Date('2026-12-24T12:00:00Z');
    const zap = resolverEnvio({ canal: 'whatsapp', conta_receptora: 'instancia-1' }, { agora });
    assert.equal(zap.via, 'zapi');
    const ig = resolverEnvio(
      { canal: 'instagram', conta_receptora: '1784100', ultima_entrada_em: '2026-12-24T11:00:00Z' }, { agora });
    assert.equal(ig.via, 'hub');
  });

  test('origem ambígua bloqueia o envio em vez de tentar o outro canal', () => {
    assert.throws(() => resolverEnvio({ canal: 'instagram', conta_receptora: '' }), /origem/i);
    assert.throws(() => resolverEnvio({ canal: 'instagram', conta_receptora: '1' },
      { canaisHabilitados: ['whatsapp'] }), /não está habilitado/);
  });

  test('a janela de 24 h é conferida no servidor, inclusive em envio de fila', () => {
    const agora = new Date('2026-12-24T12:00:00Z');
    assert.equal(janelaDeResposta('2026-12-24T11:00:00Z', agora).permitido, true);
    assert.equal(janelaDeResposta('2026-12-22T11:00:00Z', agora).permitido, false);
    assert.equal(janelaDeResposta(null, agora).permitido, false);
    assert.throws(() => resolverEnvio(
      { canal: 'instagram', conta_receptora: '1', ultima_entrada_em: '2026-12-20T11:00:00Z' }, { agora }),
      /janela de 24 horas/);
  });
});

describe('pacote conector — consumo por cursor', () => {
  let adaptador;
  beforeEach(async () => { ({ adaptador } = bancoNovo()); await instalarEm(adaptador); });

  test('grava a mensagem, avança o cursor e não duplica ao reler', async () => {
    const cliente = hubFalso({ eventos: [eventoDe(1), eventoDe(2, { mid: 'm2', texto: 'segunda' })] });
    const consumidor = new ConsumidorDeEventos({ cliente, adaptador, empresa: 'alfa' });

    const primeira = await consumidor.rodada();
    assert.equal(primeira.gravados, 2);
    assert.equal(primeira.cursor, 2);

    // Retomada: o cursor evita reler; mesmo relendo, nada duplica.
    adaptador.gravarCursor('alfa', 0);
    const segunda = await consumidor.rodada();
    assert.equal(segunda.gravados, 0);
    assert.equal(segunda.repetidos, 2);
    assert.equal(adaptador.listarMensagens('alfa', 1).length, 2);
  });

  test('falha de rede não avança o cursor: a próxima rodada retoma do mesmo ponto', async () => {
    const cliente = hubFalso({ eventosErro: new ErroDoHub('sem rede', { status: 0 }) });
    const consumidor = new ConsumidorDeEventos({ cliente, adaptador, empresa: 'alfa' });
    const resumo = await consumidor.rodada();
    assert.match(resumo.erro, /sem rede/);
    assert.equal(adaptador.lerCursor('alfa'), 0);
  });

  test('evento sem vínculo válido fica isolado, não vai para uma empresa padrão', async () => {
    const orfao = eventoDe(1);
    orfao.dados.conta = {};
    const cliente = hubFalso({ eventos: [orfao] });
    const consumidor = new ConsumidorDeEventos({ cliente, adaptador, empresa: 'alfa' });
    const resumo = await consumidor.rodada();
    assert.equal(resumo.isolados, 1);
    assert.equal(resumo.gravados, 0);
    assert.equal(adaptador.listarConversas('alfa').length, 0);
  });

  test('a tarefa de mídia é gravada antes de o cursor avançar', async () => {
    const cliente = hubFalso({ eventos: [eventoDe(1, { midia: 'imagem', texto: 'olha' })] });
    const consumidor = new ConsumidorDeEventos({ cliente, adaptador, empresa: 'alfa' });
    const resumo = await consumidor.rodada();
    assert.equal(resumo.midias, 1);
    const pendentes = adaptador.tarefasDeMidiaPendentes('alfa', { limite: 5 });
    assert.equal(pendentes.length, 1);
    assert.equal(pendentes[0].tipo, 'imagem');
  });

  test('duas empresas no mesmo banco não se enxergam', async () => {
    const consumidorA = new ConsumidorDeEventos({
      cliente: hubFalso({ eventos: [eventoDe(1, { texto: 'cliente da alfa' })] }), adaptador, empresa: 'alfa' });
    const consumidorB = new ConsumidorDeEventos({
      cliente: hubFalso({ eventos: [eventoDe(1, { texto: 'cliente da beta', participante: 'cliente-9' })] }), adaptador, empresa: 'beta' });
    await consumidorA.rodada();
    await consumidorB.rodada();

    const daAlfa = adaptador.listarConversas('alfa');
    const daBeta = adaptador.listarConversas('beta');
    assert.equal(daAlfa.length, 1);
    assert.equal(daBeta.length, 1);
    assert.notEqual(daAlfa[0].id, daBeta[0].id);
    const msgsAlfa = adaptador.listarMensagens('alfa', daAlfa[0].id);
    assert.equal(msgsAlfa.length, 1);
    assert.match(msgsAlfa[0].texto, /da alfa/);
    assert.equal(adaptador.listarMensagens('alfa', daBeta[0].id).length, 0,
      'conversa da beta não aparece sob a empresa alfa nem pelo id');
  });

  test('a notificação assinada acelera, mas só se a assinatura conferir', async () => {
    const cliente = hubFalso({ eventos: [eventoDe(1)] });
    const consumidor = new ConsumidorDeEventos({ cliente, adaptador, empresa: 'alfa' });
    const recusada = await consumidor.acelerar({ assinatura: 'x', corpo: '{}', verificar: () => false });
    assert.equal(recusada.aceito, false);
    assert.equal(adaptador.lerCursor('alfa'), 0, 'notificação recusada não avança nada');

    const aceita = await consumidor.acelerar({ assinatura: 'ok', corpo: '{}', verificar: () => true });
    assert.equal(aceita.aceito, true);
    assert.equal(aceita.resumo.gravados, 1);
  });
});

describe('pacote conector — mídia durável', () => {
  let adaptador;
  beforeEach(async () => { ({ adaptador } = bancoNovo()); await instalarEm(adaptador); });

  test('baixa, guarda e marca a tarefa como concluída', async () => {
    const cliente = hubFalso({ eventos: [eventoDe(1, { midia: 'imagem' })] });
    await new ConsumidorDeEventos({ cliente, adaptador, empresa: 'alfa' }).rodada();

    const guardados = [];
    const processador = new ProcessadorDeMidias({
      cliente, adaptador, empresa: 'alfa',
      guardar: async ({ bytes, mime }) => { guardados.push({ bytes: bytes.length, mime }); return { referencia: 'arquivo-1' }; },
    });
    const resumo = await processador.rodada();
    assert.equal(resumo.guardadas, 1);
    assert.equal(guardados[0].bytes, 4);
    assert.equal(adaptador.tarefasDeMidiaPendentes('alfa', { limite: 5 }).length, 0);

    const conversa = adaptador.listarConversas('alfa')[0];
    assert.equal(adaptador.listarMensagens('alfa', conversa.id)[0].midia_referencia, 'arquivo-1');
  });

  test('download que falha continua pendente e desiste depois de 4 tentativas', async () => {
    const cliente = hubFalso({ eventos: [eventoDe(1, { midia: 'audio' })], midiaErro: new Error('cdn fora') });
    await new ConsumidorDeEventos({ cliente, adaptador, empresa: 'alfa' }).rodada();
    const processador = new ProcessadorDeMidias({ cliente, adaptador, empresa: 'alfa', guardar: async () => ({}) });

    for (let i = 0; i < 3; i += 1) {
      const resumo = await processador.rodada();
      assert.equal(resumo.falharam, 1, `tentativa ${i + 1} segue pendente`);
    }
    const ultima = await processador.rodada();
    assert.equal(ultima.desistidas, 1);
    assert.equal(adaptador.tarefasDeMidiaPendentes('alfa', { limite: 5 }).length, 0, 'não insiste para sempre');
  });
});

describe('pacote conector — o cliente não derrama a credencial', () => {
  test('nem em JSON, nem em inspeção de objeto', () => {
    const cliente = new ClienteHub({ baseUrl: 'https://hub.exemplo', credencial: 'mhi_segredo_do_cliente' });
    assert.ok(!JSON.stringify(cliente).includes('mhi_segredo_do_cliente'));
    assert.ok(!inspect(cliente, { depth: 5 }).includes('mhi_segredo_do_cliente'));
  });

  test('manda a credencial no cabeçalho e a chave de idempotência no envio', async () => {
    const vistos = [];
    const cliente = new ClienteHub({
      baseUrl: 'https://hub.exemplo', credencial: 'mhi_abc',
      buscar: async (url, opcoes) => {
        vistos.push({ url, cabecalhos: opcoes.headers });
        return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
      },
    });
    await cliente.responder(7, { texto: 'oi', idempotencia: 'chave-1' });
    assert.match(vistos[0].url, /\/api\/v1\/instagram\/conversas\/7\/mensagens$/);
    assert.equal(vistos[0].cabecalhos.authorization, 'Bearer mhi_abc');
    assert.equal(vistos[0].cabecalhos['idempotency-key'], 'chave-1');
  });

  test('erro definitivo não é repetido; erro temporário é', async () => {
    let chamadas = 0;
    const comStatus = status => new ClienteHub({
      baseUrl: 'https://hub.exemplo', credencial: 'mhi_abc', tentativas: 3, esperaInicialMs: 1,
      buscar: async () => { chamadas += 1; return { ok: false, status, text: async () => '{"erro":"x"}' }; },
    });
    await assert.rejects(() => comStatus(404).perfis(), ErroDoHub);
    assert.equal(chamadas, 1, '404 não é retentado');

    chamadas = 0;
    await assert.rejects(() => comStatus(503).perfis(), ErroDoHub);
    assert.equal(chamadas, 3, '503 é retentado');
  });
});
