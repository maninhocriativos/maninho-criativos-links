// O que o assistente pode ver e fazer, do jeito que o dono escolheu na tela.
// Ações têm três modos: desligado, aprovacao (padrão) e automatico.
// Consultas têm dois: desligado e automatico (ligada, o padrão).

import { audit, McpError, permissoesDesligadas } from './_shared.js';
import { ACOES, definirPolitica, listarPoliticas } from './approvals.js';
import { READ_TOOLS } from './tools-read.js';

const CRM = 'Consultas no CRM';
const SITE = 'Consultas no site e no sistema';

export const LEITURAS = [
  { tool: 'ler.crm.cobrancas', rotulo: 'Ver cobranças', area: CRM, ferramentas: ['crm_listar_cobrancas'] },
  { tool: 'ler.crm.atrasados', rotulo: 'Ver atrasados com multa e juros', area: CRM, ferramentas: ['crm_listar_atrasados'] },
  { tool: 'ler.crm.lembretes', rotulo: 'Ver lembretes de cobrança', area: CRM, ferramentas: ['crm_listar_lembretes'] },
  { tool: 'ler.crm.despesas', rotulo: 'Ver despesas e contas a pagar', area: CRM, ferramentas: ['crm_listar_despesas'] },
  { tool: 'ler.crm.resumo', rotulo: 'Ver o resumo financeiro do mês', area: CRM, ferramentas: ['crm_resumo_financeiro'] },
  { tool: 'ler.crm.categorias', rotulo: 'Ver as categorias do Financeiro', area: CRM, ferramentas: ['crm_listar_categorias'] },
  { tool: 'ler.crm.clientes', rotulo: 'Ver a lista de clientes', area: CRM, ferramentas: ['crm_listar_clientes'] },
  { tool: 'ler.crm.orcamentos', rotulo: 'Ver pedidos de orçamento', area: CRM, ferramentas: ['crm_listar_orcamentos'] },
  { tool: 'ler.crm.recibos', rotulo: 'Ver recibos', area: CRM, ferramentas: ['crm_listar_recibos'] },
  { tool: 'ler.crm.mensagens', rotulo: 'Ver mensagens programadas', area: CRM, ferramentas: ['crm_listar_mensagens'] },
  { tool: 'ler.crm.erros', rotulo: 'Ver o que deu errado no sistema', area: CRM, ferramentas: ['crm_listar_erros'] },
  { tool: 'ler.crm.conversas', rotulo: 'Ver conversas do WhatsApp', area: CRM, ferramentas: ['crm_listar_conversas', 'crm_ler_conversa'] },
  { tool: 'ler.crm.escuta', rotulo: 'Avaliar os áudios da Manitinha', area: CRM, ferramentas: ['crm_ouvir_manitinha'] },
  { tool: 'ler.instagram.direct', rotulo: 'Ver o Direct do Instagram', area: CRM, ferramentas: [] },
  { tool: 'ler.instagram.fotos', rotulo: 'Ver as publicações do Instagram', area: CRM, ferramentas: [] },
  { tool: 'ler.instagram.comentarios', rotulo: 'Ver os comentários do Instagram', area: CRM, ferramentas: [] },
  { tool: 'ler.facebook', rotulo: 'Ver a Página do Facebook e o Messenger', area: CRM, ferramentas: [] },
  { tool: 'ler.anuncios', rotulo: 'Ver as suas campanhas de anúncio', area: CRM, ferramentas: [] },
  { tool: 'ler.google.drive', rotulo: 'Ver o seu Google Drive (só a Manitinha, a seu pedido)', area: CRM, ferramentas: [] },
  { tool: 'ler.notion', rotulo: 'Ver as páginas do seu Notion (só a Manitinha, a seu pedido)', area: CRM, ferramentas: [] },
  { tool: 'ler.crm.consulta', rotulo: 'Fazer pesquisas livres nos dados', area: CRM, ferramentas: ['crm_esquema_banco', 'crm_consultar_banco'] },
  {
    tool: 'ler.site.dados', rotulo: 'Ver clientes, projetos e financeiro do site', area: SITE,
    ferramentas: ['resumo_geral', 'relatorio_financeiro', 'listar_cobrancas', 'listar_clientes', 'detalhe_cliente',
      'listar_projetos', 'listar_recibos', 'listar_papelaria', 'search', 'fetch'],
  },
  { tool: 'ler.site.consulta', rotulo: 'Fazer pesquisas livres nos dados do site', area: SITE, ferramentas: ['consultar_banco', 'esquema_banco'] },
  { tool: 'ler.codigo', rotulo: 'Ler o código do site', area: SITE, ferramentas: ['listar_arquivos_codigo', 'ler_arquivo_codigo'] },
  { tool: 'ler.status', rotulo: 'Ver a situação do sistema', area: SITE, ferramentas: ['status_sistema'] },
];
// Fazem parte da própria aprovação: sem elas o assistente não acha a proposta.
const SEMPRE = ['listar_acoes', 'detalhe_acao'];

// Ferramenta de leitura nova e ainda sem grupo ganha a própria chave na tela.
const agrupadas = new Set(LEITURAS.flatMap(l => l.ferramentas));
export const TODAS_LEITURAS = [
  ...LEITURAS,
  ...READ_TOOLS.filter(t => !agrupadas.has(t.name) && !SEMPRE.includes(t.name))
    .map(t => ({ tool: `ler.${t.name}`, rotulo: t.title, area: t.name.startsWith('crm_') ? CRM : SITE, ferramentas: [t.name] })),
];
const POR_FERRAMENTA = new Map(TODAS_LEITURAS.flatMap(l => l.ferramentas.map(nome => [nome, l.tool])));

export const permissaoDaFerramenta = ferramenta => ferramenta.acao || POR_FERRAMENTA.get(ferramenta.name) || null;

export async function ferramentasLigadas(env, ferramentas) {
  const fora = await permissoesDesligadas(env);
  return ferramentas.filter(f => !fora.has(permissaoDaFerramenta(f)));
}

export async function conferirFerramenta(env, ferramenta) {
  const chave = permissaoDaFerramenta(ferramenta);
  if (chave && (await permissoesDesligadas(env)).has(chave)) {
    throw new McpError('O proprietário desligou esta permissão no CRM. Avise-o e não tente por outro caminho.', 'desligada');
  }
}

export async function listarPermissoes(env) {
  const [acoes, fora] = await Promise.all([listarPoliticas(env), permissoesDesligadas(env)]);
  return [
    ...acoes.map(a => ({ ...a, tipo: 'acao', mode: fora.has(a.tool) ? 'desligado' : a.mode })),
    ...TODAS_LEITURAS.map(({ tool, rotulo, area }) => ({ tool, rotulo, area, tipo: 'leitura', mode: fora.has(tool) ? 'desligado' : 'automatico' })),
  ];
}

export async function definirPermissao(env, tool, mode, quem) {
  const leitura = TODAS_LEITURAS.some(l => l.tool === tool);
  if (!leitura && !ACOES.some(a => a.tool === tool)) throw new McpError(`Permissão desconhecida: ${tool}`, 'acao_desconhecida');
  if (!(leitura ? ['desligado', 'automatico'] : ['desligado', 'aprovacao', 'automatico']).includes(mode)) throw new McpError('Modo inválido', 'campo_invalido');
  if (mode === 'desligado') {
    await env.DB.prepare(
      `INSERT INTO mcp_tool_blocked (tool, updated_by) VALUES (?, ?)
       ON CONFLICT(tool) DO UPDATE SET updated_by = excluded.updated_by, updated_at = datetime('now')`
    ).bind(tool, quem).run();
    await audit(env, 'permissao_alterada', { tool, detail: mode, subject: quem });
    return { tool, mode };
  }
  // Primeiro o modo, depois a liberação: nunca fica ligada com um "direto" antigo.
  if (!leitura) await definirPolitica(env, tool, mode, quem);
  await env.DB.prepare('DELETE FROM mcp_tool_blocked WHERE tool = ?').bind(tool).run();
  if (leitura) await audit(env, 'permissao_alterada', { tool, detail: 'ligado', subject: quem });
  return { tool, mode };
}
