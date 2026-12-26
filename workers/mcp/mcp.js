// Protocolo MCP sobre HTTP (JSON-RPC 2.0). Expoe as ferramentas de leitura
// e as de proposta, e deixa claro ao modelo que ele nao decide nada sozinho.

import { audit, json, McpError, noStore } from './_shared.js';
import { READ_TOOLS } from './tools-read.js';
import { WRITE_TOOLS } from './tools-write.js';

export const PROTOCOL_VERSION = '2025-06-18';
const SUPPORTED_PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER_VERSION = '1.1.0';

export const ALL_TOOLS = [...READ_TOOLS, ...WRITE_TOOLS];
const BY_NAME = new Map(ALL_TOOLS.map(tool => [tool.name, tool]));

const INSTRUCTIONS = `Você está conectado ao sistema interno da Maninho Criativos (design gráfico, Manaus/AM).

REGRA PRINCIPAL: você não altera nada sozinho. As ferramentas que começam com
"propor_" ou "crm_propor_" apenas registram uma proposta numa fila; o proprietário abre a tela de
aprovações, confere e só então o sistema executa. Nunca diga que algo foi criado,
lançado, publicado ou alterado logo após chamar uma ferramenta dessas: diga que
ficou aguardando a aprovação dele e informe o id da ação.

SÃO DOIS SISTEMAS, com bancos separados. Não some nem misture os dois:
- CRM (crm.maninhocriativos.com.br): ferramentas "crm_". É onde ficam as cobranças,
  os clientes, os recibos e o financeiro do dia a dia, e os pedidos de orçamento.
  Valores em reais; o id é um texto longo.
- Site de links e painel (links.maninhocriativos.com.br): as demais ferramentas de
  dados (listar_*, propor_* etc.). Valores sempre em centavos inteiros
  (R$ 250,00 = 25000); o id é um número.

Como trabalhar:
- Cobrança, cliente, recibo ou financeiro sem dizer de qual sistema: comece pelo CRM
  (crm_resumo_financeiro, crm_listar_cobrancas) e diga na resposta de onde veio.
- Para o panorama do site e painel, use resumo_geral.
- Datas de negócio usam o fuso America/Manaus (UTC-4), formato AAAA-MM-DD.
- Antes de propor qualquer coisa, consulte os dados atuais (crm_listar_cobrancas,
  listar_clientes, listar_cobrancas, ler_arquivo_codigo etc.) para não propor com base em suposição.
- Antes de propor_alteracao_codigo, leia os arquivos envolvidos com
  ler_arquivo_codigo e envie o conteúdo COMPLETO do arquivo alterado.
- consultar_banco e crm_consultar_banco só aceitam SELECT. Não tente contornar isso.
- Responda em português do Brasil.`;

function rpcResult(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function rpcError(id, code, message, data) {
  return { jsonrpc: '2.0', id, error: { code, message, ...(data ? { data } : {}) } };
}

function publicTool(tool) {
  return {
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: { ...tool.inputSchema, additionalProperties: false },
    annotations: {
      readOnlyHint: READ_TOOLS.includes(tool),
      destructiveHint: false,
      idempotentHint: READ_TOOLS.includes(tool),
      openWorldHint: false,
    },
  };
}

async function callTool(env, session, params) {
  const name = String(params?.name || '');
  const tool = BY_NAME.get(name);
  if (!tool) throw new McpError(`Ferramenta desconhecida: ${name}`, 'ferramenta_desconhecida');
  const args = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {};
  const output = await tool.handler(env, args, session);
  await audit(env, 'ferramenta', { tool: name, subject: session?.subject || '' });
  if (typeof output === 'string') return { content: [{ type: 'text', text: output }] };
  return {
    content: [{ type: 'text', text: output.text }],
    ...(output.structured ? { structuredContent: output.structured } : {}),
  };
}

export async function handleRpc(message, env, session) {
  const { id = null, method, params } = message || {};

  if (method === 'initialize') {
    const asked = String(params?.protocolVersion || PROTOCOL_VERSION);
    return rpcResult(id, {
      protocolVersion: SUPPORTED_PROTOCOLS.includes(asked) ? asked : PROTOCOL_VERSION,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'maninho-criativos', title: 'Maninho Criativos', version: SERVER_VERSION },
      instructions: INSTRUCTIONS,
    });
  }

  if (method === 'ping') return rpcResult(id, {});

  if (method === 'tools/list') {
    return rpcResult(id, { tools: ALL_TOOLS.map(publicTool) });
  }

  if (method === 'tools/call') {
    try {
      return rpcResult(id, await callTool(env, session, params));
    } catch (error) {
      if (error instanceof McpError) {
        // Erro de uso volta como resultado, para o modelo poder corrigir sozinho.
        return rpcResult(id, { content: [{ type: 'text', text: `Não deu certo: ${error.message}` }], isError: true });
      }
      console.error(JSON.stringify({ level: 'error', scope: 'tools/call', message: error?.message }));
      return rpcResult(id, {
        content: [{ type: 'text', text: 'Erro interno ao executar a ferramenta. Tente de novo em instantes.' }],
        isError: true,
      });
    }
  }

  if (method === 'resources/list') return rpcResult(id, { resources: [] });
  if (method === 'prompts/list') return rpcResult(id, { prompts: [] });

  return rpcError(id, -32601, `Método não suportado: ${method}`);
}

// O transporte HTTP do MCP aceita a resposta como JSON ou como um evento SSE.
// Vários clientes — o conector do ChatGPT entre eles — anunciam
// `Accept: text/event-stream` e só entendem essa forma, então respondemos no
// formato que o cliente pediu.
function querStream(request) {
  return (request.headers.get('Accept') || '').toLowerCase().includes('text/event-stream');
}

function sse(payload, headers = {}) {
  return new Response(`event: message\ndata: ${JSON.stringify(payload)}\n\n`, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      ...headers,
    },
  });
}

// GET /mcp abre o canal por onde o servidor poderia falar sem ser perguntado.
// Não temos nada a enviar por conta própria, mas deixar o canal aberto evita
// que o cliente trate a conexão como quebrada.
export function abrirStream(sessionId) {
  const stream = new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder();
      controller.enqueue(encoder.encode(': conectado\n\n'));
      const batida = setInterval(() => {
        try { controller.enqueue(encoder.encode(': keep-alive\n\n')); }
        catch { clearInterval(batida); }
      }, 15_000);
      setTimeout(() => { clearInterval(batida); try { controller.close(); } catch { /* já fechado */ } }, 10 * 60_000);
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'Mcp-Session-Id': sessionId,
    },
  });
}

export async function handleMcpRequest(request, env, session) {
  let message;
  try {
    message = await request.json();
  } catch {
    return json(rpcError(null, -32700, 'JSON inválido'), 400, noStore());
  }

  // Notificacoes nao tem id e nao recebem resposta.
  if (Array.isArray(message)) {
    return json(rpcError(null, -32600, 'Este servidor não aceita lotes de mensagens'), 400, noStore());
  }
  if (message && message.id === undefined && typeof message.method === 'string') {
    return new Response(null, { status: 202, headers: { 'Cache-Control': 'no-store' } });
  }

  // O identificador de sessão acompanha a conversa; aqui o estado todo mora no
  // banco, então ele serve só para o cliente amarrar as requisições.
  const sessionId = request.headers.get('Mcp-Session-Id')
    || (message?.method === 'initialize' ? crypto.randomUUID() : '');
  const extras = sessionId ? { 'Mcp-Session-Id': sessionId } : {};

  const response = await handleRpc(message, env, session);
  return querStream(request) ? sse(response, extras) : json(response, 200, noStore(extras));
}
