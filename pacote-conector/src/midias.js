// Tarefas duráveis de mídia.
//
// O evento traz o aviso de que existe um anexo; o arquivo vem depois, em
// tarefa própria. Assim uma CDN lenta nunca segura o cursor, e um download
// que falhou é tentado de novo sem reler a fila inteira.

const TENTATIVAS_MAXIMAS = 4;

export class ProcessadorDeMidias {
  /**
   * @param {{cliente: object, adaptador: object, empresa: string, guardar: Function, lote?: number, registrar?: Function}} opcoes
   * @param opcoes.guardar função do CRM que grava os bytes onde ele quiser
   */
  constructor({ cliente, adaptador, empresa, guardar, lote = 5, registrar = () => {} }) {
    if (typeof guardar !== 'function') throw new Error('O processador de mídias exige a função guardar.');
    this.cliente = cliente;
    this.adaptador = adaptador;
    this.empresa = empresa;
    this.guardar = guardar;
    this.lote = lote;
    this.registrar = registrar;
  }

  async rodada() {
    const resumo = { tentadas: 0, guardadas: 0, falharam: 0, desistidas: 0 };
    const tarefas = await this.adaptador.tarefasDeMidiaPendentes(this.empresa, { limite: this.lote });
    for (const tarefa of tarefas || []) {
      resumo.tentadas += 1;
      try {
        const { bytes, mime } = await this.cliente.baixarMidia(
          `/api/v1/instagram/conversas/${tarefa.hub_conversa_id}/midia/${encodeURIComponent(tarefa.externo_id || tarefa.mid)}`,
        );
        const guardada = await this.guardar({
          empresa: this.empresa, tarefa, bytes, mime,
        });
        await this.adaptador.concluirTarefaMidia(this.empresa, {
          id: tarefa.id, referencia: guardada?.referencia || '', mime, bytes: bytes.length,
        });
        resumo.guardadas += 1;
      } catch (erro) {
        const tentativas = Number(tarefa.tentativas || 0) + 1;
        const desistir = tentativas >= TENTATIVAS_MAXIMAS;
        await this.adaptador.falharTarefaMidia(this.empresa, {
          id: tarefa.id, tentativas, desistir,
          erro: String(erro?.message || erro).slice(0, 200),
        });
        if (desistir) resumo.desistidas += 1; else resumo.falharam += 1;
        this.registrar({ nivel: 'erro', escopo: 'conector:midia', empresa: this.empresa, mensagem: String(erro?.message || erro).slice(0, 200) });
      }
    }
    return resumo;
  }
}

/** Tipos que o chat sabe mostrar; o resto vira arquivo para baixar. */
export const TIPOS_DE_MIDIA = Object.freeze(['imagem', 'audio', 'video', 'arquivo']);

export function tipoLegivel(tipo) {
  if (tipo === 'imagem') return 'Foto';
  if (tipo === 'audio') return 'Mensagem de voz';
  if (tipo === 'video') return 'Vídeo';
  if (tipo === 'arquivo') return 'Arquivo';
  return 'Anexo';
}
