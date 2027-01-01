// Cópia de packages/shared/explicacaoDeErro.ts do CRM, sem os tipos. Mudou lá? Gere de novo aqui.
/**
 * O que cada erro quer dizer, em português de gente.
 *
 * A tabela `erros` guarda a mensagem crua, que é de programador. Esta lista
 * traduz as que já apareceram de verdade neste sistema. O que não casa com
 * nenhum padrão vira a explicação genérica — e é sinal de que falta um padrão
 * aqui, não de que o erro é menos importante.
 *
 * Regra: NUNCA invente a causa. Se não dá para saber pela mensagem, diga que
 * não dá e aponte onde olhar.
 */

const PADROES = [
  {
    quando: /^Confirma(ç|c)ão recusada/i,
    titulo: "Ela não aceitou o seu “sim”",
    significado: "Você respondeu a uma prévia da Manitinha, e o sistema preferiu perguntar de novo a executar na dúvida. O motivo está na mensagem. Nada foi feito naquela hora.",
    oQueFazer: "A prévia voltou na resposta dela: confirme de novo se ainda quiser. Se o seu “sim” estava claro, leve este registro para corrigir a leitura.",
    gravidade: "baixa"
  },
  {
    quando: /no such table|no such column|has no column named/i,
    titulo: "O banco está atrás do código",
    significado: "O código publicado usa uma tabela ou coluna que ainda não existe no banco de produção.",
    oQueFazer: "Aplicar a migração que falta no D1 remoto. Até lá, a tela que depende disso não funciona.",
    gravidade: "alta"
  },
  {
    quando: /UNIQUE constraint failed/i,
    titulo: "Tentou gravar algo que já existe",
    significado: "O banco barrou um registro repetido — mesmo id, mesmo número ou mesma chave de outro já gravado.",
    oQueFazer: "Ver qual chave repetiu na mensagem. Em geral é um clique duplo ou um reenvio, e o dado certo já está lá.",
    gravidade: "media"
  },
  {
    quando: /FOREIGN KEY constraint failed/i,
    titulo: "Apontou para um registro que não existe",
    significado: "A gravação citou um cliente, cobrança ou recibo que já foi apagado.",
    oQueFazer: "Conferir se o registro de origem ainda existe antes de repetir a operação.",
    gravidade: "media"
  },
  {
    quando: /D1_ERROR|SQL logic error|database is locked|Too many API requests/i,
    titulo: "O banco recusou a operação",
    significado: "O D1 respondeu com erro. Pode ser consulta inválida, excesso de chamadas ao mesmo tempo ou indisponibilidade momentânea.",
    oQueFazer: "Ver a rota e a hora: se foi uma vez só, provavelmente passou. Se repete, é a consulta que está errada.",
    gravidade: "alta"
  },
  {
    quando: /Failed to fetch|NetworkError|Load failed|ERR_INTERNET|network error/i,
    onde: "tela",
    titulo: "A página não alcançou o servidor",
    significado: "O navegador tentou falar com o CRM e não conseguiu: internet caiu, o Wi-Fi trocou ou a aba ficou sem rede.",
    oQueFazer: "Quase sempre é a conexão de quem estava usando, não defeito. Se vier de vários lugares na mesma hora, aí é o servidor.",
    gravidade: "baixa"
  },
  {
    quando: /Arquivo não carregou|Falha ao carregar/i,
    onde: "tela",
    titulo: "Arquivo da página não carregou",
    significado: "Um arquivo da página (script, estilo ou imagem) não chegou. O caso mais comum: a aba estava aberta com uma versão antiga quando uma nova foi publicada, e os arquivos da antiga deixaram de existir.",
    oQueFazer: "Recarregar com Ctrl+Shift+R resolve. Se acontece sem publicação nova, aí é problema de rede ou de cache.",
    gravidade: "baixa"
  },
  {
    quando: /Unexpected token '?<'?|is not valid JSON|JSON\.parse/i,
    titulo: "Veio HTML onde era esperado dado",
    significado: "A chamada recebeu uma página em vez da resposta da API — normalmente uma tela de erro ou de login no lugar do endereço certo.",
    oQueFazer: "Conferir a rota na mensagem: ou ela não existe no servidor, ou a sessão caiu e a resposta virou redirecionamento.",
    gravidade: "media"
  },
  {
    quando: /Cannot read propert(y|ies) of (undefined|null)|undefined is not an object|null is not an object/i,
    onde: "tela",
    titulo: "A tela contou com um dado que não veio",
    significado: "O código leu um campo de algo vazio. É defeito de programação, não do uso.",
    oQueFazer: "A pilha mostra o arquivo e a linha. Costuma ser registro sem um campo opcional preenchido.",
    gravidade: "alta"
  },
  {
    quando: /is not a function|is not iterable/i,
    titulo: "Chamou algo que não existe",
    significado: "O código chamou uma função que não está ali. Em geral é versão antiga do arquivo em cache, ou um nome trocado.",
    oQueFazer: "Recarregar forçado primeiro. Se persistir, é defeito no código publicado.",
    gravidade: "alta"
  },
  {
    quando: /WhatsApp não configurado|GATEWAY_NOT_CONFIGURED/i,
    titulo: "O WhatsApp não está ligado",
    significado: "Não há cartão do gateway preenchido, então nenhuma mensagem sai.",
    oQueFazer: "Configurações → API Hub, preencher o cartão do gateway e reconectar o WhatsApp.",
    gravidade: "alta"
  },
  {
    quando: /desconectado|aguardando_qr|QR/i,
    titulo: "O WhatsApp caiu",
    significado: "O número saiu do ar e as mensagens ficam esperando na fila em vez de serem mandadas.",
    oQueFazer: "Tela WhatsApp e ler o QR de novo. Nada se perde: a fila sai quando reconectar, até um dia depois.",
    gravidade: "alta"
  },
  {
    quando: /Confira o (telefone|número|e-mail|CPF|CNPJ)|Dados inválidos|VALIDATION/i,
    titulo: "Dado digitado fora do formato",
    significado: "Alguém preencheu um campo de um jeito que o sistema não aceita. Não é defeito: é a validação funcionando.",
    oQueFazer: "Nada no código. Se o mesmo campo aparece muito aqui, o aviso na tela está confuso.",
    gravidade: "baixa"
  },
  {
    quando: /Checkout desligado|infinitepay|InfinitePay/i,
    titulo: "A InfinitePay recusou",
    significado: "O pedido de link de pagamento ou a conferência do pagamento voltou com erro da InfinitePay.",
    oQueFazer: "Configurações → API Hub: conferir a InfiniteTag e a chave de API. Sem a chave, o checkout ignora as opções.",
    gravidade: "alta"
  },
  {
    quando: /401|Unauthorized|sessão|sess[aã]o expirou|UNAUTHENTICATED/i,
    titulo: "A sessão não valia mais",
    significado: "A pessoa ficou tempo demais com a tela aberta, ou entrou em outro aparelho e a sessão daqui caiu.",
    oQueFazer: "Entrar de novo. Se acontece a toda hora, o problema é no cookie de sessão, não no uso.",
    gravidade: "baixa"
  },
  {
    quando: /exceeded|CPU time|Worker threw|script will never generate a response|timeout|timed out/i,
    titulo: "A operação passou do tempo",
    significado: "O servidor demorou mais do que o permitido e foi interrompido no meio.",
    oQueFazer: "Ver a rota: alguma consulta ou laço está pesado demais para o volume de hoje.",
    gravidade: "alta"
  },
  {
    quando: /R2|FILES_BUCKET|bucket/i,
    titulo: "O arquivo não foi guardado ou lido",
    significado: "O armazenamento de arquivos (recibos, anexos, logo) não respondeu como esperado.",
    oQueFazer: "Conferir se o binding do R2 existe no projeto Pages. Sem ele, recibo e anexo falham em silêncio.",
    gravidade: "alta"
  },
  {
    quando: /INTEGRATIONS_KEY|cofre|decrypt|cifra/i,
    titulo: "Não deu para abrir um segredo guardado",
    significado: "A chave que abre os tokens salvos não está disponível ou não bate com o que foi gravado.",
    oQueFazer: "Conferir a variável INTEGRATIONS_KEY no projeto. Trocar essa chave torna ilegível tudo o que já estava salvo.",
    gravidade: "alta"
  }
];

const GENERICA = {
  titulo: "Erro ainda sem explicação",
  significado: "Este erro não casa com nenhum padrão conhecido do sistema.",
  oQueFazer: "Olhar a rota, a pilha e a hora. Quando a causa aparecer, vale acrescentar o padrão em explicacaoDeErro.ts.",
  gravidade: "media"
};

export function explicarErro(e) {
  const texto = `${e.mensagem} ${e.rota ?? ""}`;
  for (const p of PADROES) {
    if (p.onde && p.onde !== e.onde) continue;
    if (p.quando.test(texto)) return { titulo: p.titulo, significado: p.significado, oQueFazer: p.oQueFazer, gravidade: p.gravidade };
  }
  return GENERICA;
}

export const COR_DA_GRAVIDADE = { alta: "#dc2626", media: "#c2410c", baixa: "#64748b" };
export const ROTULO_DA_GRAVIDADE = { alta: "Atrapalha o uso", media: "Vale olhar", baixa: "Normal acontecer" };
