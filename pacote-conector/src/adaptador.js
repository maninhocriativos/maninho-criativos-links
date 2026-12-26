// Contrato do adaptador.
//
// O pacote NUNCA fala com o banco do CRM direto. Tudo passa por estes
// métodos, que cada família de CRM implementa uma vez. É o que permite
// entregar o mesmo pacote para bases diferentes sem copiar código nem criar
// uma versão por cliente.

/** Métodos que todo adaptador precisa ter. */
export const METODOS_OBRIGATORIOS = Object.freeze([
  // Cursor de eventos, por empresa.
  'lerCursor',
  'gravarCursor',
  // Conversas, identificadas por empresa + canal + conta receptora + externo.
  'acharConversa',
  'registrarConversa',
  'atualizarContato',
  // Mensagens. Devolve { novo: boolean } — é o que impede duplicata.
  'registrarMensagem',
  // Tarefas duráveis de mídia: gravadas ANTES de o cursor avançar.
  'registrarTarefaMidia',
  'tarefasDeMidiaPendentes',
  'concluirTarefaMidia',
  'falharTarefaMidia',
  // Evento sem vínculo válido: fica isolado para diagnóstico e NUNCA é
  // entregue a uma empresa padrão.
  'isolarEvento',
]);

/** Métodos que o pacote usa se existirem. */
export const METODOS_OPCIONAIS = Object.freeze([
  'registrarAuditoria',
  'schemaAtual',
  'aplicarMigracao',
]);

export class ErroDeAdaptador extends Error {
  constructor(mensagem, faltando = []) {
    super(mensagem);
    this.name = 'ErroDeAdaptador';
    this.faltando = faltando;
  }
}

/**
 * Confere o adaptador antes de qualquer operação. Falhar aqui, na subida, é
 * muito melhor do que falhar no meio de um atendimento.
 */
export function validarAdaptador(adaptador) {
  if (!adaptador || typeof adaptador !== 'object') {
    throw new ErroDeAdaptador('Adaptador ausente.', METODOS_OBRIGATORIOS.slice());
  }
  const faltando = METODOS_OBRIGATORIOS.filter(nome => typeof adaptador[nome] !== 'function');
  if (faltando.length) {
    throw new ErroDeAdaptador(
      `O adaptador não implementa: ${faltando.join(', ')}.`,
      faltando,
    );
  }
  return {
    nome: String(adaptador.nome || 'adaptador sem nome'),
    opcionais: METODOS_OPCIONAIS.filter(nome => typeof adaptador[nome] === 'function'),
  };
}

/**
 * Checagem que precede uma promessa de ativação em outra família de CRM.
 * Se o fornecedor não permite integrar ao chat, isto registra a limitação em
 * vez de prometer.
 *
 * @param {{canalPersonalizado?: boolean, entradaDeMensagens?: boolean, identificacaoDeConversa?: boolean, capturaDeRespostas?: boolean}} recursos
 */
export function avaliarPlataforma(recursos = {}) {
  const exigidos = {
    canalPersonalizado: 'criar um canal próprio no chat',
    entradaDeMensagens: 'injetar mensagens recebidas',
    identificacaoDeConversa: 'identificar a conversa por chave externa',
    capturaDeRespostas: 'capturar a resposta que o atendente escreve',
  };
  const limitacoes = Object.entries(exigidos)
    .filter(([chave]) => recursos[chave] !== true)
    .map(([chave, texto]) => ({ recurso: chave, limitacao: `A plataforma não permite ${texto}.` }));

  return {
    integravel: limitacoes.length === 0,
    limitacoes,
    // Sem um dos quatro, a resposta honesta é registrar a limitação.
    recomendacao: limitacoes.length === 0
      ? 'Plataforma compatível: dá para escrever um adaptador reutilizável para toda essa família.'
      : 'Registre a limitação com o cliente antes de prometer ativação. Não simule um número de WhatsApp para contornar.',
  };
}
