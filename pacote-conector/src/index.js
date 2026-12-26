// Conector reutilizável do Maninho Hub.
//
// Integre uma vez no backend do CRM e habilite por empresa. O Hub continua
// responsável por falar com a Meta; este pacote só consome a API v1 e entrega
// as mensagens ao chat que o CRM já tem.
//
// Leia o README antes de ligar em produção: há um ponto de integração que só
// pode ser validado no primeiro CRM real, e ele está marcado lá.

export { VERSAO, API_SUPORTADA, SCHEMA_MINIMO, verificarCompatibilidade, ErroDeCompatibilidade } from './versao.js';
export { ClienteHub, ErroDoHub } from './cliente.js';
export { CANAIS, CANAIS_VALIDOS, ErroDeEnvio, chaveDaConversa, resolverEnvio, janelaDeResposta, rotuloDoCanal } from './canal.js';
export { METODOS_OBRIGATORIOS, METODOS_OPCIONAIS, ErroDeAdaptador, validarAdaptador, avaliarPlataforma } from './adaptador.js';
export { ConsumidorDeEventos } from './eventos.js';
export { ProcessadorDeMidias, TIPOS_DE_MIDIA, tipoLegivel } from './midias.js';
export { MIGRACOES, SCHEMA_ALVO } from './migracoes.js';
export { instalar, plano } from './instalador.js';
