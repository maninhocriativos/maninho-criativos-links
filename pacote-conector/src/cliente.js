// Cliente de servidor da API v1 do Hub.
//
// Roda no BACKEND do CRM. A credencial (mhi_…) fica no cofre do backend e
// nunca aparece no JavaScript do navegador, em link, em log ou na tela do
// cliente — por isso o cliente nunca ecoa o segredo, nem em erro.

import { VERSAO } from './versao.js';

export class ErroDoHub extends Error {
  constructor(mensagem, { status = 0, codigo = '', corpo = null } = {}) {
    super(mensagem);
    this.name = 'ErroDoHub';
    this.status = status;
    this.codigo = codigo;
    this.corpo = corpo;
  }
  /** Erro que vale tentar de novo: queda de rede ou falha temporária do Hub. */
  get temporario() {
    return this.status === 0 || this.status === 429 || this.status >= 500;
  }
}

const PADRAO = {
  tentativas: 3,
  esperaInicialMs: 400,
  tempoLimiteMs: 20000,
};

export class ClienteHub {
  /**
   * @param {{baseUrl: string, credencial: string, buscar?: Function, agora?: Function, tentativas?: number, esperaInicialMs?: number, tempoLimiteMs?: number}} opcoes
   */
  constructor(opcoes) {
    if (!opcoes?.baseUrl) throw new Error('ClienteHub exige baseUrl.');
    if (!opcoes?.credencial) throw new Error('ClienteHub exige a credencial da instalação.');
    this.baseUrl = String(opcoes.baseUrl).replace(/\/+$/, '');
    // A credencial NÃO entra em ajustes: senão um JSON.stringify do cliente
    // (num log de erro, por exemplo) derramaria o segredo.
    const { credencial: _segredo, buscar: _b, ...resto } = opcoes;
    this.ajustes = { ...PADRAO, ...resto };
    this.buscar = opcoes.buscar || globalThis.fetch;
    this.agora = opcoes.agora || (() => Date.now());
    // Guardado fora de propriedade enumerável: um console.log do objeto não
    // pode derramar a credencial.
    Object.defineProperty(this, 'credencial', { value: String(opcoes.credencial), enumerable: false, writable: false });
  }

  async chamar(caminho, { metodo = 'GET', corpo = null, cabecalhos = {}, idempotencia = '' } = {}) {
    const url = `${this.baseUrl}${caminho}`;
    const cabecalho = {
      authorization: `Bearer ${this.credencial}`,
      accept: 'application/json',
      'user-agent': `conector-hub/${VERSAO}`,
      ...cabecalhos,
    };
    if (corpo) cabecalho['content-type'] = 'application/json';
    if (idempotencia) cabecalho['idempotency-key'] = idempotencia;

    let ultimo = null;
    for (let tentativa = 1; tentativa <= this.ajustes.tentativas; tentativa += 1) {
      try {
        const controle = new AbortController();
        const relogio = setTimeout(() => controle.abort(), this.ajustes.tempoLimiteMs);
        let resposta;
        try {
          resposta = await this.buscar(url, {
            method: metodo, headers: cabecalho,
            body: corpo ? JSON.stringify(corpo) : undefined,
            signal: controle.signal,
          });
        } finally { clearTimeout(relogio); }

        const texto = await resposta.text();
        let dados = null;
        try { dados = texto ? JSON.parse(texto) : null; } catch { dados = { bruto: texto.slice(0, 200) }; }

        if (resposta.ok) return dados;
        const erro = new ErroDoHub(
          dados?.erro || `O Hub respondeu ${resposta.status} em ${caminho}.`,
          { status: resposta.status, codigo: dados?.codigo || '', corpo: dados },
        );
        if (!erro.temporario) throw erro;
        ultimo = erro;
      } catch (erro) {
        if (erro instanceof ErroDoHub && !erro.temporario) throw erro;
        ultimo = erro instanceof ErroDoHub ? erro : new ErroDoHub(`Falha de rede ao falar com o Hub em ${caminho}.`, { status: 0 });
      }
      if (tentativa < this.ajustes.tentativas) {
        await esperar(this.ajustes.esperaInicialMs * (2 ** (tentativa - 1)));
      }
    }
    throw ultimo;
  }

  // ── Conexão do perfil (o gestor nunca entra no painel do Hub) ──
  //
  // gestorRef e sessaoRef são referências OPACAS do CRM (um hash, nunca o
  // e-mail nem o token): o Hub só as usa para conferir que quem termina a
  // conexão é quem a começou, no mesmo navegador.
  iniciarConexao({ gestorRef, sessaoRef, retornoUrl = '' }) {
    return this.chamar('/api/v1/instagram/conexoes/iniciar', {
      metodo: 'POST',
      corpo: { gestor_ref: gestorRef, sessao_ref: sessaoRef, ...(retornoUrl ? { retorno_url: retornoUrl } : {}) },
    });
  }
  resgatarConexao({ referencia, gestorRef, sessaoRef }) {
    return this.chamar('/api/v1/instagram/conexoes/resgatar', {
      metodo: 'POST', corpo: { referencia, gestor_ref: gestorRef, sessao_ref: sessaoRef },
    });
  }
  confirmarConexao({ transacaoId, igUserIds = [], confirmarTroca = false }) {
    return this.chamar('/api/v1/instagram/conexoes/confirmar', {
      metodo: 'POST',
      corpo: { transacao_id: transacaoId, ig_user_ids: igUserIds, confirmar_troca: confirmarTroca === true },
    });
  }
  testarPerfil(id) { return this.chamar(`/api/v1/instagram/perfis/${id}/testar`, { metodo: 'POST' }); }
  inscreverPerfil(id) { return this.chamar(`/api/v1/instagram/perfis/${id}/inscrever`, { metodo: 'POST' }); }

  // ── Leitura ──
  perfis() { return this.chamar('/api/v1/instagram/perfis'); }
  desconectarPerfil(id) { return this.chamar(`/api/v1/instagram/perfis/${id}`, { metodo: 'DELETE' }); }
  conversas({ limite = 50, pagina = 1 } = {}) {
    return this.chamar(`/api/v1/instagram/conversas?limite=${limite}&pagina=${pagina}`);
  }
  mensagens(conversaId, { limite = 40, antesDe = 0 } = {}) {
    const antes = antesDe ? `&antes_de=${antesDe}` : '';
    return this.chamar(`/api/v1/instagram/conversas/${conversaId}/mensagens?limite=${limite}${antes}`);
  }

  // ── Envio ──
  responder(conversaId, { texto, idempotencia }) {
    return this.chamar(`/api/v1/instagram/conversas/${conversaId}/mensagens`, {
      metodo: 'POST', corpo: { texto }, idempotencia,
    });
  }

  // ── Eventos (cursor) ──
  eventos({ desde = 0, limite = 100 } = {}) {
    return this.chamar(`/api/v1/instagram/eventos?depois_de=${desde}&limite=${limite}`);
  }

  /**
   * Baixa um arquivo de mídia. Devolve bytes, não JSON — por isso não passa
   * pelo `chamar`.
   */
  async baixarMidia(caminho) {
    const resposta = await this.buscar(`${this.baseUrl}${caminho}`, {
      headers: { authorization: `Bearer ${this.credencial}`, 'user-agent': `conector-hub/${VERSAO}` },
    });
    if (!resposta.ok) {
      throw new ErroDoHub(`O Hub respondeu ${resposta.status} ao servir a mídia.`, { status: resposta.status });
    }
    return {
      bytes: new Uint8Array(await resposta.arrayBuffer()),
      mime: resposta.headers.get('content-type') || 'application/octet-stream',
    };
  }
}

function esperar(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
