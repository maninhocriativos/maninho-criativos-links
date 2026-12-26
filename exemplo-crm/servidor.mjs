// CRM de exemplo — mostra como integrar o Maninho Hub de ponta a ponta.
//
// Este é um CRM fictício, propositalmente simples, que existe para três coisas:
//
//   1. Provar o fluxo inteiro: o gestor clica em "Conectar Instagram" DENTRO do
//      CRM, autoriza na tela da Meta e volta para cá para conversar. Ele não
//      tem login no Hub e nunca vê credencial da Maninho Criativos.
//   2. Mostrar o Instagram entrando AO LADO de um chat de WhatsApp que já
//      existia, sem migração geral e sem tocar na Z-API.
//   3. Servir de modelo para integrar o Hub a um CRM de verdade. O que importa
//      aqui é o CONTRATO, não este código.
//
// Decisão de arquitetura que vale copiar: **o histórico das conversas fica no
// banco DESTE CRM**. O Hub processa, identifica a empresa e encaminha por
// eventos; quem guarda mensagem é quem atende.
//
// O que é simulado: o chat de WhatsApp (ver zapi-simulada.mjs). O que é real:
// tudo que fala com o Hub.
//
// Sem dependências: só a biblioteca padrão do Node 22+.
//
//   node exemplo-crm/servidor.mjs
//
// Configuração em exemplo-crm/config.json (copie de config.exemplo.json).

import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID, createHash } from 'node:crypto';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ClienteHub, ConsumidorDeEventos, ProcessadorDeMidias,
  CANAIS, resolverEnvio, janelaDeResposta, rotuloDoCanal,
  instalar, plano, VERSAO,
} from '../pacote-conector/src/index.js';
import { adaptadorSqlite } from '../pacote-conector/src/adaptadores/sqlite.js';
import { semearWhatsapp, enviarPorZapi } from './zapi-simulada.mjs';

const RAIZ = dirname(fileURLToPath(import.meta.url));
const CONFIG = JSON.parse(readFileSync(join(RAIZ, existsSync(join(RAIZ, 'config.json')) ? 'config.json' : 'config.exemplo.json'), 'utf8'));
const PORTA = Number(process.env.PORTA || CONFIG.porta || 4321);

// ──────────────────────────────────────────────
// Banco do CRM. É AQUI que o histórico mora.
// ──────────────────────────────────────────────
mkdirSync(join(RAIZ, 'dados'), { recursive: true });
const db = new DatabaseSync(join(RAIZ, 'dados', 'crm.db'));

// Tabelas próprias do CRM (sessão e pendência de conexão). As tabelas do chat
// vêm do instalador do pacote, e são aditivas.
db.exec(`
  CREATE TABLE IF NOT EXISTS sessoes (
    token TEXT PRIMARY KEY, empresa TEXT NOT NULL, usuario TEXT NOT NULL,
    papel TEXT NOT NULL, csrf TEXT NOT NULL, criado_em TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS pendencias (
    sessao TEXT PRIMARY KEY, transacao_id INTEGER, perfis TEXT NOT NULL DEFAULT '[]',
    troca INTEGER NOT NULL DEFAULT 0, criado_em TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS midias_locais (
    referencia TEXT PRIMARY KEY, empresa TEXT NOT NULL, mime TEXT NOT NULL,
    conteudo BLOB NOT NULL
  );
`);

const adaptador = adaptadorSqlite(db, { nome: 'exemplo-crm/sqlite' });

// ──────────────────────────────────────────────
// Instalação do conector: uma base, habilitada por empresa.
// ──────────────────────────────────────────────
const relatorioInstalacao = await instalar({
  adaptador,
  executarSql: sql => adaptador.executarSql(sql),
  schemaAtual: () => adaptador.schemaAtual(),
  registrarSchema: migracao => adaptador.registrarSchema(migracao),
  info: { api: 'v1' },
  registrar: ({ mensagem }) => console.log(`[conector] ${mensagem}`),
});

/** Plano de canais por empresa: ativar mais um cliente é configuração. */
const PLANOS = new Map(
  Object.entries(CONFIG.empresas).map(([chave, dados]) => [chave, plano({ canais: dados.canais || ['whatsapp'] })]),
);

/** Cliente do Hub por empresa. A credencial fica AQUI, no servidor. */
const CLIENTES = new Map();
function clienteDe(empresa) {
  if (CLIENTES.has(empresa)) return CLIENTES.get(empresa);
  const dados = CONFIG.empresas[empresa];
  if (!dados) throw new Error(`Empresa desconhecida: ${empresa}`);
  if (!dados.credencial || dados.credencial.startsWith('mhi_coloque')) {
    const erro = new Error(`A empresa ${dados.nome || empresa} ainda não tem credencial do Hub em config.json.`);
    erro.status = 409; erro.codigo = 'sem_credencial';
    throw erro;
  }
  const cliente = new ClienteHub({ baseUrl: CONFIG.hub_url, credencial: dados.credencial });
  CLIENTES.set(empresa, cliente);
  return cliente;
}

function instagramHabilitado(empresa) {
  return PLANOS.get(empresa)?.habilitado(CANAIS.INSTAGRAM) === true;
}

// Chat de WhatsApp que "já existia". Simulado, e marcado como tal na tela.
for (const [indice, empresa] of Object.keys(CONFIG.empresas).entries()) {
  const semeadas = semearWhatsapp(adaptador, empresa, indice);
  if (semeadas) console.log(`[${empresa}] ${semeadas} mensagem(ns) de WhatsApp simuladas carregadas.`);
}

// ──────────────────────────────────────────────
// Consumo de eventos e de mídias, em processo de servidor.
// ──────────────────────────────────────────────
const CONSUMIDORES = new Map();
const MIDIAS = new Map();

function guardarMidiaLocal({ empresa, tarefa, bytes, mime }) {
  const referencia = `midia-${empresa}-${tarefa.id}`;
  db.prepare('INSERT OR REPLACE INTO midias_locais (referencia, empresa, mime, conteudo) VALUES (?, ?, ?, ?)')
    .run(referencia, empresa, mime, bytes);
  return { referencia };
}

function ligarConsumidores() {
  for (const empresa of Object.keys(CONFIG.empresas)) {
    if (!instagramHabilitado(empresa)) continue;
    try { clienteDe(empresa); } catch { continue; }
    const cliente = clienteDe(empresa);
    const consumidor = new ConsumidorDeEventos({
      cliente, adaptador, empresa,
      intervaloMs: Number(CONFIG.intervalo_eventos_ms || 5000),
      registrar: ({ mensagem }) => console.error(`[${empresa}] ${mensagem}`),
    });
    const midias = new ProcessadorDeMidias({
      cliente, adaptador, empresa, guardar: guardarMidiaLocal,
      registrar: ({ mensagem }) => console.error(`[${empresa}] mídia: ${mensagem}`),
    });
    CONSUMIDORES.set(empresa, consumidor);
    MIDIAS.set(empresa, midias);
    consumidor.iniciar();
    setInterval(() => midias.rodada(), Number(CONFIG.intervalo_midias_ms || 8000));
  }
}

/** Nome, @ e foto vêm do Hub. São enfeite de tela: nunca unem histórico. */
async function atualizarContatos(empresa) {
  try {
    const resposta = await clienteDe(empresa).conversas({ limite: 100 });
    for (const conversa of resposta.conversas || []) {
      const local = db.prepare(
        'SELECT id FROM conector_conversas WHERE empresa = ? AND canal = ? AND hub_conversa_id = ?',
      ).get(empresa, CANAIS.INSTAGRAM, conversa.id);
      if (!local) continue;
      adaptador.atualizarContato(empresa, {
        conversaLocalId: local.id,
        nome: conversa.contato?.nome || '', arroba: conversa.contato?.arroba || '',
        foto: conversa.contato?.foto || '',
      });
    }
  } catch { /* a conversa funciona sem foto */ }
}

// ──────────────────────────────────────────────
// Sessão do CRM (fictícia, só para o exemplo)
// ──────────────────────────────────────────────
function lerCookie(req, nome) {
  for (const parte of (req.headers.cookie || '').split(';')) {
    const [chave, ...valor] = parte.trim().split('=');
    if (chave === nome) return decodeURIComponent(valor.join('='));
  }
  return '';
}

function sessaoDe(req) {
  const token = lerCookie(req, 'crm_sessao');
  if (!token) return null;
  return db.prepare('SELECT * FROM sessoes WHERE token = ?').get(token) || null;
}

function exigirSessao(req) {
  const sessao = sessaoDe(req);
  if (!sessao) { const erro = new Error('Entre no CRM.'); erro.status = 401; throw erro; }
  return sessao;
}

function exigirCsrf(req, sessao) {
  const enviado = req.headers['x-csrf'] || '';
  if (!enviado || enviado !== sessao.csrf) { const erro = new Error('Requisição não autorizada.'); erro.status = 403; throw erro; }
}

function exigirGestor(sessao) {
  if (sessao.papel !== 'gestor') { const erro = new Error('Só o gestor conecta perfis.'); erro.status = 403; throw erro; }
}

function refDe(valor) { return createHash('sha256').update(valor).digest('hex').slice(0, 32); }

const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.ico': 'image/x-icon' };

function responder(res, status, dados, cabecalhos = {}) {
  const corpo = JSON.stringify(dados);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cabecalhos });
  res.end(corpo);
}

async function corpoJson(req) {
  const partes = [];
  for await (const pedaco of req) {
    partes.push(pedaco);
    if (partes.reduce((soma, p) => soma + p.length, 0) > 64 * 1024) throw new Error('Corpo grande demais.');
  }
  try { return JSON.parse(Buffer.concat(partes).toString('utf8') || '{}'); } catch { return {}; }
}

const servidor = createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORTA}`);
  const caminho = url.pathname;

  try {
    // ── Estático ──
    if (req.method === 'GET' && (caminho === '/' || caminho.startsWith('/publico/') || caminho === '/favicon.ico')) {
      const arquivo = caminho === '/' ? 'publico/index.html' : caminho.replace(/^\//, '');
      const destino = join(RAIZ, arquivo);
      if (!destino.startsWith(join(RAIZ, 'publico')) || !existsSync(destino)) { res.writeHead(404); return res.end('não encontrado'); }
      res.writeHead(200, { 'Content-Type': TIPOS[extname(destino)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      return res.end(readFileSync(destino));
    }

    // ── Entrar / sair ──
    if (caminho === '/api/entrar' && req.method === 'POST') {
      const corpo = await corpoJson(req);
      const usuario = (CONFIG.usuarios || []).find(u => u.email === String(corpo.email || '').toLowerCase() && u.senha === corpo.senha);
      if (!usuario) return responder(res, 401, { erro: 'E-mail ou senha incorretos.' });
      const token = randomUUID() + randomUUID();
      const csrf = randomUUID();
      db.prepare("INSERT INTO sessoes (token, empresa, usuario, papel, csrf, criado_em) VALUES (?, ?, ?, ?, ?, datetime('now'))")
        .run(token, usuario.empresa, usuario.email, usuario.papel, csrf);
      return responder(res, 200, { ok: true }, {
        'Set-Cookie': [
          `crm_sessao=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=28800`,
          `crm_csrf=${csrf}; Path=/; SameSite=Lax; Max-Age=28800`,
        ],
      });
    }
    if (caminho === '/api/sair' && req.method === 'POST') {
      const sessao = sessaoDe(req);
      if (sessao) db.prepare('DELETE FROM sessoes WHERE token = ?').run(sessao.token);
      return responder(res, 200, { ok: true }, { 'Set-Cookie': 'crm_sessao=; Path=/; HttpOnly; Max-Age=0' });
    }
    if (caminho === '/api/sessao' && req.method === 'GET') {
      const sessao = sessaoDe(req);
      if (!sessao) return responder(res, 200, { autenticado: false });
      const dados = CONFIG.empresas[sessao.empresa] || {};
      return responder(res, 200, {
        autenticado: true,
        empresa: dados.nome || sessao.empresa,
        empresa_chave: sessao.empresa,
        usuario: sessao.usuario,
        papel: sessao.papel,
        canais: PLANOS.get(sessao.empresa)?.canais || [],
        instagram_habilitado: instagramHabilitado(sessao.empresa),
        conector: { versao: VERSAO, schema: relatorioInstalacao.schema },
      });
    }

    // ── Conectar Instagram (só gestor, e só se o plano tiver o canal) ──
    if (caminho === '/api/instagram/conectar' && req.method === 'POST') {
      const sessao = exigirSessao(req); exigirCsrf(req, sessao); exigirGestor(sessao);
      if (!instagramHabilitado(sessao.empresa)) return responder(res, 403, { erro: 'O Instagram não está habilitado no plano desta empresa.' });
      const resposta = await clienteDe(sessao.empresa).iniciarConexao({
        // Referências opacas: o Hub só as usa para conferir que quem termina
        // é quem começou.
        gestorRef: refDe(sessao.usuario), sessaoRef: refDe(sessao.token),
      });
      return responder(res, 200, { url: resposta.url, aviso: resposta.aviso });
    }

    // ── Retorno do Hub depois da Meta ──
    if (caminho === '/integracoes/instagram/retorno' && req.method === 'GET') {
      const sessao = sessaoDe(req);
      const conexao = url.searchParams.get('conexao');
      const ref = url.searchParams.get('ref');
      if (!sessao || sessao.papel !== 'gestor') { res.writeHead(302, { Location: '/?conexao=sem_sessao' }); return res.end(); }
      if (conexao !== 'ok' || !ref) { res.writeHead(302, { Location: `/?conexao=${encodeURIComponent(conexao || 'erro')}` }); return res.end(); }
      try {
        const resgate = await clienteDe(sessao.empresa).resgatarConexao({
          referencia: ref, gestorRef: refDe(sessao.usuario), sessaoRef: refDe(sessao.token),
        });
        db.prepare(`INSERT INTO pendencias (sessao, transacao_id, perfis, troca, criado_em)
                    VALUES (?, ?, ?, ?, datetime('now'))
                    ON CONFLICT(sessao) DO UPDATE SET transacao_id = excluded.transacao_id,
                      perfis = excluded.perfis, troca = excluded.troca`)
          .run(sessao.token, resgate.transacao_id, JSON.stringify(resgate.perfis || []), resgate.troca_de_portfolio ? 1 : 0);
        // URL limpa: a referência não fica no histórico do navegador.
        res.writeHead(302, { Location: '/?conexao=selecionar' }); return res.end();
      } catch (erro) {
        res.writeHead(302, { Location: `/?conexao=erro&motivo=${encodeURIComponent(erro.codigo || 'falha')}` }); return res.end();
      }
    }

    if (caminho === '/api/instagram/selecao' && req.method === 'GET') {
      const sessao = exigirSessao(req);
      const pendencia = db.prepare('SELECT * FROM pendencias WHERE sessao = ?').get(sessao.token);
      if (!pendencia) return responder(res, 200, { pendente: false });
      return responder(res, 200, {
        pendente: true, transacao_id: pendencia.transacao_id,
        perfis: JSON.parse(pendencia.perfis || '[]'),
        troca_de_portfolio: Boolean(pendencia.troca),
      });
    }

    if (caminho === '/api/instagram/confirmar' && req.method === 'POST') {
      const sessao = exigirSessao(req); exigirCsrf(req, sessao); exigirGestor(sessao);
      const corpo = await corpoJson(req);
      const pendencia = db.prepare('SELECT * FROM pendencias WHERE sessao = ?').get(sessao.token);
      if (!pendencia) return responder(res, 409, { erro: 'Nada para confirmar.' });
      const resposta = await clienteDe(sessao.empresa).confirmarConexao({
        transacaoId: pendencia.transacao_id,
        igUserIds: corpo.ig_user_ids || [],
        confirmarTroca: corpo.confirmar_troca === true,
      });
      db.prepare('DELETE FROM pendencias WHERE sessao = ?').run(sessao.token);
      if (!CONSUMIDORES.has(sessao.empresa)) ligarConsumidores();
      await CONSUMIDORES.get(sessao.empresa)?.rodada();
      await atualizarContatos(sessao.empresa);
      return responder(res, 200, resposta);
    }

    // ── Perfis ──
    if (caminho === '/api/instagram/perfis' && req.method === 'GET') {
      const sessao = exigirSessao(req);
      if (!instagramHabilitado(sessao.empresa)) return responder(res, 200, { perfis: [] });
      return responder(res, 200, await clienteDe(sessao.empresa).perfis());
    }
    const acaoPerfil = caminho.match(/^\/api\/instagram\/perfis\/(\d+)(?:\/(testar|inscrever))?$/);
    if (acaoPerfil) {
      const sessao = exigirSessao(req); exigirCsrf(req, sessao); exigirGestor(sessao);
      const [, id, acao] = acaoPerfil;
      const cliente = clienteDe(sessao.empresa);
      if (req.method === 'DELETE') return responder(res, 200, await cliente.desconectarPerfil(id));
      if (req.method === 'POST' && acao === 'testar') return responder(res, 200, await cliente.testarPerfil(id));
      if (req.method === 'POST' && acao === 'inscrever') return responder(res, 200, await cliente.inscreverPerfil(id));
    }

    // ── Chat: a MESMA interface para os dois canais ──
    if (caminho === '/api/conversas' && req.method === 'GET') {
      const sessao = exigirSessao(req);
      const canal = url.searchParams.get('canal') || 'todos';
      const busca = url.searchParams.get('busca') || '';
      const linhas = adaptador.listarConversas(sessao.empresa, { canal, busca, limite: 100 });
      return responder(res, 200, {
        conversas: linhas.map(linha => ({
          id: linha.id, canal: linha.canal, canal_rotulo: rotuloDoCanal(linha.canal),
          conta_receptora: linha.conta_receptora, conta_arroba: linha.conta_arroba,
          contato_nome: linha.contato_nome, contato_arroba: linha.contato_arroba,
          contato_foto: linha.contato_foto, externo_id: linha.externo_id,
          nao_lidas: linha.nao_lidas, ultima_em: linha.ultima_em,
          simulada: linha.canal === CANAIS.WHATSAPP,
          previa: db.prepare('SELECT texto, midia_tipo FROM conector_mensagens WHERE empresa = ? AND conversa_id = ? ORDER BY id DESC LIMIT 1')
            .get(sessao.empresa, linha.id)?.texto || '',
        })),
        canais: PLANOS.get(sessao.empresa)?.canais || [],
      });
    }

    const conversa = caminho.match(/^\/api\/conversas\/(\d+)\/mensagens$/);
    if (conversa) {
      const sessao = exigirSessao(req);
      const linha = adaptador.conversaPorId(sessao.empresa, Number(conversa[1]));
      if (!linha) return responder(res, 404, { erro: 'Conversa não encontrada.' });

      if (req.method === 'GET') {
        adaptador.marcarLida(sessao.empresa, linha.id);
        return responder(res, 200, {
          conversa: {
            ...linha, canal_rotulo: rotuloDoCanal(linha.canal),
            simulada: linha.canal === CANAIS.WHATSAPP,
            janela: linha.canal === CANAIS.INSTAGRAM ? janelaDeResposta(linha.ultima_entrada_em) : { permitido: true, motivo: '' },
          },
          mensagens: adaptador.listarMensagens(sessao.empresa, linha.id, { limite: 60 }),
        });
      }

      if (req.method === 'POST') {
        exigirCsrf(req, sessao);
        const corpo = await corpoJson(req);
        const texto = String(corpo.texto || '').trim();
        if (!texto) return responder(res, 400, { erro: 'Escreva a mensagem.' });

        // É o SERVIDOR que decide por onde sai. Origem ambígua ou canal
        // desabilitado é bloqueio, nunca tentativa pelo outro canal.
        const rota = resolverEnvio(linha, { canaisHabilitados: PLANOS.get(sessao.empresa)?.canais || [] });

        if (rota.via === 'zapi') {
          const enviada = await enviarPorZapi({ instancia: rota.instancia, telefone: linha.externo_id, texto });
          adaptador.registrarSaida(sessao.empresa, {
            conversaLocalId: linha.id, canal: CANAIS.WHATSAPP,
            externoId: enviada.mid, texto, ocorridoEm: enviada.ocorridoEm,
          });
          return responder(res, 200, { ok: true, simulado: true, detalhe: enviada.detalhe });
        }

        const resposta = await clienteDe(sessao.empresa).responder(linha.hub_conversa_id, {
          texto,
          // Idempotência: se a rede cair no meio, repetir não manda duas vezes.
          idempotencia: corpo.chave || randomUUID(),
        });
        if (resposta.mensagem) {
          adaptador.registrarSaida(sessao.empresa, {
            conversaLocalId: linha.id, canal: CANAIS.INSTAGRAM,
            externoId: resposta.mensagem.mid, texto, ocorridoEm: resposta.mensagem.ocorrido_em,
          });
        }
        return responder(res, 200, { ok: true, repetida: resposta.repetida === true });
      }
    }

    const midia = caminho.match(/^\/api\/midias\/([\w-]+)$/);
    if (midia && req.method === 'GET') {
      const sessao = exigirSessao(req);
      const arquivo = db.prepare('SELECT * FROM midias_locais WHERE referencia = ? AND empresa = ?')
        .get(midia[1], sessao.empresa);
      if (!arquivo) return responder(res, 404, { erro: 'Arquivo não encontrado.' });
      res.writeHead(200, { 'Content-Type': arquivo.mime, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
      return res.end(Buffer.from(arquivo.conteudo));
    }

    // ── Diagnóstico: eventos sem vínculo válido ficam isolados aqui ──
    if (caminho === '/api/diagnostico' && req.method === 'GET') {
      const sessao = exigirSessao(req); exigirGestor(sessao);
      return responder(res, 200, {
        conector: relatorioInstalacao,
        cursor: adaptador.lerCursor(sessao.empresa),
        isolados: db.prepare('SELECT COUNT(*) AS total FROM conector_eventos_isolados WHERE empresa = ?').get(sessao.empresa)?.total || 0,
        midias_pendentes: adaptador.tarefasDeMidiaPendentes(sessao.empresa, { limite: 50 }).length,
      });
    }

    responder(res, 404, { erro: 'Rota não encontrada.' });
  } catch (erro) {
    responder(res, erro.status || 500, { erro: erro.message || 'Erro interno.', codigo: erro.codigo });
  }
});

servidor.listen(PORTA, () => {
  console.log(`CRM de exemplo em http://127.0.0.1:${PORTA}`);
  console.log(`Conector ${relatorioInstalacao.versao}, schema ${relatorioInstalacao.schema}, adaptador ${relatorioInstalacao.adaptador}`);
  console.log(`Falando com o Hub em ${CONFIG.hub_url}`);
  console.log('Usuários de teste:', (CONFIG.usuarios || []).map(u => `${u.email} (${u.empresa}/${u.papel})`).join(', '));
  ligarConsumidores();
});
