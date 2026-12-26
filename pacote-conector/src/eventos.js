// Consumo de eventos por cursor, em processo de servidor independente do
// navegador.
//
// Ordem que não pode mudar: grava a mensagem e as tarefas duráveis de mídia,
// DEPOIS avança o cursor. Se o processo morrer no meio, a próxima rodada lê
// de novo a partir do último cursor gravado e o `registrarMensagem` do
// adaptador devolve `novo: false` — retomada sem duplicar.

import { validarAdaptador } from './adaptador.js';
import { CANAIS, chaveDaConversa } from './canal.js';

const ESPERA_PADRAO_MS = 15000;

export class ConsumidorDeEventos {
  /**
   * @param {{cliente: object, adaptador: object, empresa: string, lote?: number, intervaloMs?: number, registrar?: Function}} opcoes
   */
  constructor({ cliente, adaptador, empresa, lote = 100, intervaloMs = ESPERA_PADRAO_MS, registrar = () => {} }) {
    validarAdaptador(adaptador);
    if (!empresa) throw new Error('O consumidor exige a empresa.');
    this.cliente = cliente;
    this.adaptador = adaptador;
    this.empresa = empresa;
    this.lote = lote;
    this.intervaloMs = intervaloMs;
    this.registrar = registrar;
    this.rodando = false;
    this.relogio = null;
    this.emAndamento = null;
  }

  /**
   * Uma rodada. Devolve o que aconteceu, para o CRM poder monitorar.
   */
  async rodada() {
    // Duas rodadas ao mesmo tempo duplicariam leitura: a notificação assinada
    // só acelera quando não há uma rodada em curso.
    if (this.emAndamento) return this.emAndamento;
    this.emAndamento = this.#rodadaInterna().finally(() => { this.emAndamento = null; });
    return this.emAndamento;
  }

  async #rodadaInterna() {
    const resumo = { lidos: 0, gravados: 0, repetidos: 0, isolados: 0, midias: 0, cursor: 0, erro: '' };
    try {
      const desde = await this.adaptador.lerCursor(this.empresa);
      const resposta = await this.cliente.eventos({ desde, limite: this.lote });
      const eventos = resposta?.eventos || [];
      resumo.lidos = eventos.length;

      let ultimo = desde;
      for (const evento of eventos) {
        try {
          const resultado = await this.#aplicar(evento);
          if (resultado.isolado) resumo.isolados += 1;
          else if (resultado.novo) resumo.gravados += 1;
          else resumo.repetidos += 1;
          resumo.midias += resultado.midias || 0;
        } catch (erro) {
          // Um evento problemático não pode travar a fila nem sumir: fica
          // isolado para diagnóstico e o cursor segue.
          await this.adaptador.isolarEvento(this.empresa, { evento, motivo: String(erro?.message || erro).slice(0, 300) });
          resumo.isolados += 1;
        }
        // O cursor só avança depois de a gravação durável terminar.
        ultimo = Number(evento.id) || ultimo;
        await this.adaptador.gravarCursor(this.empresa, ultimo);
      }
      resumo.cursor = ultimo;
    } catch (erro) {
      // Falha de rede não avança cursor: a próxima rodada retoma do mesmo ponto.
      resumo.erro = String(erro?.message || erro);
      this.registrar({ nivel: 'erro', escopo: 'conector:eventos', empresa: this.empresa, mensagem: resumo.erro });
    }
    return resumo;
  }

  async #aplicar(evento) {
    const dados = evento?.dados || {};
    const conta = dados.conta || {};
    const contaReceptora = String(conta.ig_user_id || '');
    const externoId = String(dados.participante_id || '');

    if (!contaReceptora || !externoId || !evento.conversa_id) {
      await this.adaptador.isolarEvento(this.empresa, { evento, motivo: 'evento sem vínculo de conta ou interlocutor' });
      return { isolado: true };
    }

    if (evento.tipo === 'mensagem.confirmada') {
      await this.adaptador.registrarMensagem(this.empresa, {
        canal: CANAIS.INSTAGRAM, hubConversaId: evento.conversa_id,
        externoId: dados.mid, direcao: 'saida', confirmacao: true,
        ocorridoEm: dados.ocorrido_em,
      });
      return { novo: false };
    }

    const chave = chaveDaConversa({
      empresa: this.empresa, canal: CANAIS.INSTAGRAM, contaReceptora, externoId,
    });

    let conversa = await this.adaptador.acharConversa(this.empresa, { chave });
    if (!conversa) {
      conversa = await this.adaptador.registrarConversa(this.empresa, {
        chave, canal: CANAIS.INSTAGRAM, contaReceptora,
        contaArroba: conta.username || '', externoId,
        hubConversaId: evento.conversa_id, ocorridoEm: dados.ocorrido_em,
      });
    }

    const direcao = evento.tipo === 'mensagem.enviada' ? 'saida' : 'entrada';
    const gravada = await this.adaptador.registrarMensagem(this.empresa, {
      conversaLocalId: conversa.id, canal: CANAIS.INSTAGRAM,
      hubConversaId: evento.conversa_id, externoId: dados.mid, direcao,
      texto: dados.texto || '', aviso: dados.aviso || '',
      midiaTipo: dados.midia_tipo || '', ocorridoEm: dados.ocorrido_em,
    });

    let midias = 0;
    // A tarefa de mídia é gravada ANTES do cursor avançar: se o download
    // falhar depois, a tarefa continua lá para ser tentada de novo.
    if (gravada.novo && dados.midia_tipo) {
      await this.adaptador.registrarTarefaMidia(this.empresa, {
        mensagemLocalId: gravada.id, hubConversaId: evento.conversa_id,
        externoId: dados.mid, tipo: dados.midia_tipo,
      });
      midias = 1;
    }
    return { novo: gravada.novo, midias };
  }

  /** Laço de fundo. Independente do navegador, como manda o desenho. */
  iniciar() {
    if (this.rodando) return;
    this.rodando = true;
    const passo = async () => {
      if (!this.rodando) return;
      await this.rodada();
      if (this.rodando) this.relogio = setTimeout(passo, this.intervaloMs);
    };
    passo();
  }

  parar() {
    this.rodando = false;
    if (this.relogio) clearTimeout(this.relogio);
    this.relogio = null;
  }

  /**
   * Aceleração por notificação assinada. A notificação só adianta a leitura;
   * a recuperação continua sendo o cursor, então uma notificação perdida não
   * perde mensagem.
   */
  async acelerar({ assinatura, corpo, segredo, verificar }) {
    const confere = typeof verificar === 'function'
      ? await verificar({ assinatura, corpo, segredo })
      : false;
    if (!confere) {
      this.registrar({ nivel: 'aviso', escopo: 'conector:eventos', empresa: this.empresa, mensagem: 'notificação recusada: assinatura inválida' });
      return { aceito: false };
    }
    const resumo = await this.rodada();
    return { aceito: true, resumo };
  }
}
