// Ambiente de teste do Maninho Hub.
//
// Em vez de um banco falso, isto roda a migração 0022 de verdade num SQLite em
// memória e expõe a mesma interface do D1 (prepare/bind/first/all/run/batch).
// Assim os testes cobrem o SQL que vai para produção — índices únicos, CHECKs e
// ON CONFLICT inclusive — e não só o caminho do JavaScript.

import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

// O D1 recusa undefined e booleanos; normalizamos igual a ele.
function normalizar(args) {
  return (args || []).map(valor => {
    if (valor === undefined) return null;
    if (valor === true) return 1;
    if (valor === false) return 0;
    return valor;
  });
}

function adaptarD1(db) {
  return {
    _sqlite: db,
    prepare(sql) {
      const statement = {
        sql,
        args: [],
        bind(...args) { statement.args = args; return statement; },
        async first(coluna) {
          const linha = db.prepare(sql).get(...normalizar(statement.args));
          if (!linha) return null;
          return coluna ? linha[coluna] : linha;
        },
        async all() {
          return { results: db.prepare(sql).all(...normalizar(statement.args)), success: true, meta: {} };
        },
        async run() {
          const preparado = db.prepare(sql);
          // Um INSERT ... RETURNING devolve linha: o node:sqlite exige get/all
          // para essas, e run() lançaria.
          if (/\bRETURNING\b/i.test(sql)) {
            const linhas = preparado.all(...normalizar(statement.args));
            return { success: true, meta: { changes: linhas.length, last_row_id: 0 } };
          }
          const info = preparado.run(...normalizar(statement.args));
          return { success: true, meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } };
        },
      };
      return statement;
    },
    async batch(statements) {
      const saida = [];
      db.exec('BEGIN');
      try {
        for (const statement of statements) saida.push(await statement.run());
        db.exec('COMMIT');
      } catch (erro) {
        db.exec('ROLLBACK');
        throw erro;
      }
      return saida;
    },
  };
}

/** Banco novo, com as tabelas do painel que o Hub referencia e a migração 0022. */
export function bancoDeTeste() {
  const db = new DatabaseSync(':memory:');
  // Mínimo do painel que o Hub usa: contas e limitador de tentativas.
  db.exec(`
    CREATE TABLE admin_users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'editor',
      status TEXT NOT NULL DEFAULT 'pending',
      email_verified_at TEXT,
      senha_redefinida_em TEXT
    );
    CREATE TABLE rate_limits (key TEXT, bucket INTEGER, count INTEGER, PRIMARY KEY (key, bucket));
  `);
  // Todas as migrações do Hub, em ordem: o teste roda contra o schema real.
  for (const arquivo of ['0022_maninho_hub.sql', '0023_hub_perfis_e_eco.sql', '0024_hub_instalacoes_crm.sql', '0025_hub_midia.sql', '0026_hub_seguranca.sql', '0031_hub_pedidos.sql', '0032_hub_contatos_comentarios.sql', '0033_hub_entrada_pelo_crm.sql', '0034_hub_anuncios.sql', '0035_hub_recursos_por_empresa.sql', '0036_hub_vigia_de_anuncios.sql', '0037_hub_limite_de_gasto.sql', '0038_hub_facebook.sql', '0039_hub_comentarios_da_pagina.sql']) {
    db.exec(readFileSync(join(raiz, 'migrations', arquivo), 'utf8'));
  }
  return adaptarD1(db);
}

/** Chave mestra de 32 bytes em base64, só para teste. */
export function chaveDeTeste(semente = 7) {
  return Buffer.from(Uint8Array.from({ length: 32 }, (_, i) => (i * 31 + semente) % 251)).toString('base64');
}

/**
 * Ambiente completo. `respostas` é uma lista de respostas da Meta, consumida em
 * ordem por chamada; cada entrada é { teste(url, opcoes), status, corpo }.
 */
/**
 * Liga a integração externa NESTE ambiente de teste, para simular a futura
 * liberação comercial. Em produção isto exige, além da variável, a decisão
 * gravada no banco e o Hub em ambiente de produção.
 */
export function liberarExterno(env) {
  env.HUB_EXTERNO = 'ligado';
  env.HUB_AMBIENTE = 'producao';
  env.DB.prepare(
    `INSERT INTO hub_flags (chave, valor, motivo, alterado_por) VALUES ('integracao_externa', 'ligado', 'teste', 'teste')
     ON CONFLICT (chave) DO UPDATE SET valor = 'ligado'`
  ).run();
  return env;
}

export function ambienteDeTeste({ respostas = [], ambiente = 'teste', origem = 'https://hub.teste', extra = {} } = {}) {
  const chamadas = [];
  const fila = [...respostas];
  // R2 em memória: o mesmo contrato que o Worker usa (put/get/delete).
  const objetos = new Map();

  const env = {
    DB: bancoDeTeste(),
    HUB_AMBIENTE: ambiente,
    PUBLIC_HUB_URL: origem,
    HUB_ENCRYPTION_KEY: chaveDeTeste(),
    ADMIN_EMAIL: 'dono@maninho.test',
    ADMIN_PASSWORD: 'senha-do-dono-bem-longa',
    chamadas,
    midiaGuardada: objetos,
    MIDIA: {
      async put(chave, corpo, opcoes = {}) {
        objetos.set(chave, { corpo, mime: opcoes?.httpMetadata?.contentType || 'application/octet-stream' });
        return { key: chave };
      },
      async get(chave, opcoes = {}) {
        const objeto = objetos.get(chave);
        if (!objeto) return null;
        const bytes = objeto.corpo?.byteLength ?? objeto.corpo?.length ?? 0;
        const fatia = opcoes.range
          ? objeto.corpo.slice(opcoes.range.offset, opcoes.range.offset + opcoes.range.length)
          : objeto.corpo;
        return { body: fatia, size: bytes, httpMetadata: { contentType: objeto.mime } };
      },
      async delete(chave) { objetos.delete(chave); },
    },
    /** Acrescenta respostas à fila no meio do teste. */
    enfileirar(...novas) { fila.push(...novas.flat()); },
    async FETCH(url, opcoes = {}) {
      chamadas.push({ url: String(url), metodo: opcoes.method || 'GET', headers: opcoes.headers || {}, corpo: opcoes.body });
      const indice = fila.findIndex(item => !item.teste || item.teste(String(url), opcoes));
      if (indice === -1) throw new Error(`Chamada inesperada à Meta: ${String(url).split('?')[0]}`);
      const [resposta] = fila.splice(indice, 1);
      // Resposta binária (download de anexo) ou JSON.
      if (resposta.bytes) {
        return {
          ok: (resposta.status ?? 200) < 400,
          status: resposta.status ?? 200,
          headers: new Headers({ 'content-type': resposta.mime || 'application/octet-stream' }),
          async arrayBuffer() { return resposta.bytes; },
          async text() { return ''; },
        };
      }
      const texto = typeof resposta.corpo === 'string' ? resposta.corpo : JSON.stringify(resposta.corpo ?? {});
      return {
        ok: (resposta.status ?? 200) < 400,
        status: resposta.status ?? 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        async text() { return texto; },
        async json() { return JSON.parse(texto); },
      };
    },
    ...extra,
  };
  return env;
}

/** Cria uma empresa e devolve o id. */
export async function criarEmpresa(env, nome, slug) {
  const linha = await env.DB.prepare(`INSERT INTO hub_companies (nome, slug) VALUES (?, ?) RETURNING id`)
    .bind(nome, slug).first();
  return linha.id;
}

export async function vincularUsuario(env, { companyId, email, papel = 'gestor' }) {
  await env.DB.prepare(`INSERT INTO hub_company_users (company_id, email, papel) VALUES (?, ?, ?)`)
    .bind(companyId, email, papel).run();
}

/** Sessão pronta, com o token do cookie e o valor do CSRF. */
export async function criarSessao(env, { email, papelPlataforma = 'operador', empresaAtiva = null } = {}) {
  const { abrirSessao } = await import('../../hub/functions/api/_hub.js');
  const { token, csrf } = await abrirSessao(env, { userId: null, email, papelPlataforma, empresaAtiva });
  const sessao = await env.DB.prepare(`SELECT id FROM hub_sessions WHERE email = ? ORDER BY id DESC`).bind(email).first();
  return { token, csrf, id: sessao.id };
}

/** Grava o App Secret e o token de verificação cifrados, como a tela faria. */
export async function configurarApp(env, { appId = '1234567890', configId = '9876543210', appSecret = 'segredo-de-teste-abcdef', verifyToken = 'token-de-verificacao-teste' } = {}) {
  const { cifrar } = await import('../../hub/functions/api/_cripto.js');
  const { contextoSegredo, ambienteAtual } = await import('../../hub/functions/api/_hub.js');
  const ambiente = ambienteAtual(env);

  await env.DB.prepare(`UPDATE hub_meta_app SET app_id = ?, config_id = ? WHERE ambiente = ?`)
    .bind(appId, configId, ambiente).run();

  for (const [escopo, valor] of [['meta_app_secret', appSecret], ['webhook_verify_token', verifyToken]]) {
    if (!valor) continue;
    const cifrado = await cifrar(env, valor, contextoSegredo(escopo, ambiente));
    await env.DB.prepare(
      `INSERT INTO hub_secrets (escopo, ambiente, cifra, iv, versao_chave, aad) VALUES (?, ?, ?, ?, ?, ?)`
    ).bind(escopo, ambiente, cifrado.cifra, cifrado.iv, cifrado.versao_chave, cifrado.aad).run();
  }
  return { appId, configId, appSecret, verifyToken };
}

/** Autorização com token cifrado + contas vinculadas. Devolve os ids. */
// ambiente: segue o do Hub, para o fixture não nascer num ambiente e ser
// usado em outro quando o teste simula a liberação comercial.
export async function criarAutorizacao(env, { companyId, portfolio, token, contas = [], appId = '1234567890', ambiente = env.HUB_AMBIENTE || 'teste' }) {
  const { cifrar } = await import('../../hub/functions/api/_cripto.js');
  const { contextoDoToken } = await import('../../hub/functions/api/_instagram.js');

  const criada = await env.DB.prepare(
    `INSERT INTO hub_authorizations
       (company_id, app_slug, ambiente, meta_app_id, config_id, client_business_id,
        token_cifra, token_iv, token_versao_chave, token_aad, status, validado_em)
     VALUES (?, 'instagram-direct', ?, ?, '9876543210', ?, '', '', 1, '', 'autorizado', datetime('now'))
     RETURNING id`
  ).bind(companyId, ambiente, appId, portfolio).first();

  const cifrado = await cifrar(env, token, contextoDoToken({
    id: criada.id, ambiente, meta_app_id: appId, company_id: companyId,
  }));
  await env.DB.prepare(
    `UPDATE hub_authorizations SET token_cifra = ?, token_iv = ?, token_versao_chave = ?, token_aad = ? WHERE id = ?`
  ).bind(cifrado.cifra, cifrado.iv, cifrado.versao_chave, cifrado.aad, criada.id).run();

  const ids = [];
  for (const conta of contas) {
    const linha = await env.DB.prepare(
      `INSERT INTO hub_ig_accounts (authorization_id, company_id, ig_user_id, username, meta_app_id, ambiente, status)
       VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`
    ).bind(criada.id, companyId, conta.id, conta.username || '', appId, ambiente, conta.status || 'ativo').first();
    ids.push(linha.id);
  }
  return { autorizacaoId: criada.id, contaIds: ids };
}

/** Instalação de CRM com credencial emitida. O segredo volta só aqui. */
export async function criarInstalacao(env, { companyId, nome = 'CRM de teste', ambiente = env.HUB_AMBIENTE || 'teste', retornoUrl = 'https://crm.teste/retorno' }) {
  const { emitirCredencial } = await import('../../hub/functions/api/_instalacoes.js');
  const credencial = await emitirCredencial();
  const linha = await env.DB.prepare(
    `INSERT INTO hub_installations
       (company_id, nome, ambiente, retorno_url, credencial_hash, credencial_prefixo, credencial_emitida_em)
     VALUES (?, ?, ?, ?, ?, ?, datetime('now')) RETURNING id`
  ).bind(companyId, nome, ambiente, retornoUrl, credencial.hash, credencial.prefixo).first();
  return { id: linha.id, credencial: credencial.segredo, retornoUrl };
}

/** Requisição autenticada pela credencial da instalação (CRM → Hub). */
export function pedidoCrm(caminho, { metodo = 'GET', corpo, credencial, cabecalhos = {}, origem = 'https://hub.teste' } = {}) {
  const headers = { ...cabecalhos };
  if (credencial) headers.Authorization = `Bearer ${credencial}`;
  const texto = corpo === undefined ? undefined : JSON.stringify(corpo);
  if (texto) headers['Content-Type'] = 'application/json';
  return new Request(`${origem}${caminho}`, { method: metodo, headers, body: texto });
}

/** Lê o valor de um cookie de uma resposta. */
export function cookieDaResposta(resposta, nome) {
  for (const linha of resposta.headers.getSetCookie?.() || []) {
    const [par] = linha.split(';');
    const corte = par.indexOf('=');
    if (par.slice(0, corte).trim() === nome) return decodeURIComponent(par.slice(corte + 1));
  }
  return '';
}

/** Requisição com cookie de sessão e cabeçalho de CSRF. */
export function pedido(caminho, { metodo = 'GET', corpo, sessao, origem = 'https://hub.teste', comCsrf = true } = {}) {
  const headers = {};
  if (sessao?.token) headers.Cookie = `mh_sessao=${encodeURIComponent(sessao.token)}`;
  if (sessao?.csrf && comCsrf && metodo !== 'GET') headers['X-Hub-CSRF'] = sessao.csrf;
  const texto = corpo === undefined ? undefined : JSON.stringify(corpo);
  if (texto) headers['Content-Type'] = 'application/json';
  return new Request(`${origem}${caminho}`, { method: metodo, headers, body: texto });
}

/** Assina um corpo como a Meta assinaria, para o teste do webhook. */
export async function assinar(appSecret, corpoTexto) {
  const chave = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(appSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  const bits = await crypto.subtle.sign('HMAC', chave, new TextEncoder().encode(corpoTexto));
  return 'sha256=' + [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, '0')).join('');
}
