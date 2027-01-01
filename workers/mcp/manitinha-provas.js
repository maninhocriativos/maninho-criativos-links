// Provas: conversas de mentira, para o dono conferir a Manitinha depois de mudar algo.
//
// Moram em manitinha_provas, fora de manitinha_pedidos: o id de uma prova nao existe para nenhuma outra ferramenta,
// entao nada aqui envia, marca, cobra ou lembra. A leitura tem o mesmo formato da real (ha teste comparando os campos).

import { seuJeito, VOZ_SALVA } from './manitinha-voz.js';
import { McpError, oneOf, requireText } from './_shared.js';
import { SENTIMENTOS } from './cerebro.js';
import { SO_DELE } from './manitinha-blindagem.js';
import { ondeVoceEsta, VOLTOU } from './manitinha-contexto.js';
import { ensinamentos } from './manitinha-extras.js';
import { COMO_ENTENDER, experiencia } from './manitinha-atendimento.js';
import { regrasAprendidas } from './manitinha-regras.js';
import { FOTO_DA_PROVA } from './prova-foto.js';

const local = ms => new Date(ms - 4 * 3600e3).toISOString().slice(0, 16);
const deManaus = ms => new Date(ms).toLocaleString('pt-BR', { timeZone: 'America/Manaus', dateStyle: 'short', timeStyle: 'short' });

/** A prova aberta com esse id, ou null. Sem a tabela (migracao 0028 do CRM), nao ha provas. */
export const provaAberta = (db, id) => db.prepare("SELECT id, conversa FROM manitinha_provas WHERE id = ? AND situacao = 'rodando' AND resposta IS NULL").bind(id).first().catch(() => null);

export async function lerProva(db, prova, textos) {
  const c = JSON.parse(prova.conversa);
  const [config, ensinado, regras] = await Promise.all([
    db.prepare(`SELECT value ->> 'informacoes' AS informacoes, value ->> 'sobrePublico' AS publico, ${VOZ_SALVA} FROM settings WHERE key = 'manitinha'`).first(),
    ensinamentos(db),
    regrasAprendidas(db, c.do_dono),
  ]);
  const aprendido = c.do_dono ? {} : await experiencia(db, c.mensagens.map(m => `${m.texto} ${m.conteudo || ''}`));
  const temFoto = c.mensagens.some(m => m.foto);
  return {
    text: JSON.stringify({
      situacao: 'aguardando_texto',
      quem_escreve: c.do_dono ? 'thiago' : 'cliente',
      onde_voce_esta: ondeVoceEsta({ doDono: c.do_dono, nome: c.contato }),
      ...(!c.do_dono && c.mensagens.filter(m => m.de !== 'cliente').at(-1)?.de === 'equipe' ? { voltou_da_pausa: VOLTOU } : {}),
      formato: c.do_dono ? textos.formatoDono : textos.formatoCliente,
      escrita: textos.escrita, ...(c.do_dono ? { de_quem_voce_e: SO_DELE, confira: textos.confira } : {}),
      ...(c.do_dono ? { rotina_dele: { acordar_segunda_a_sexta: 'não combinado', acordar_sabado_e_domingo: 'não combinado', dormir: 'não combinado' } } : {
        quem_e: { cadastro: c.cadastro, historico: { primeira_mensagem: deManaus(c.mensagens[0].em), mensagens_da_pessoa: c.historico.pessoa, mensagens_da_equipe: c.historico.equipe, ultima_da_equipe: c.historico.equipe ? deManaus(c.mensagens.find(m => m.de === 'equipe')?.em ?? c.agora - 30 * 864e5) : 'a equipe nunca escreveu' } },
      }),
      ...(c.do_dono ? {} : { se_mandar_comprovante: textos.comprovante, cuidados: textos.cuidados, como_entender: COMO_ENTENDER, seu_jeito: seuJeito(config?.voz) }),
      seu_cerebro: {
        seu_humor: SENTIMENTOS.tranquila ?? Object.values(SENTIMENTOS)[0],
        proximidade: c.mensagens.some(m => m.de === 'manitinha') ? 'vocês estão se conhecendo' : 'primeira conversa com você',
        ...(c.do_dono ? {} : { o_que_voce_lembra_desta_pessoa: c.lembra.map((texto, i) => ({ id: `lembranca-${i + 1}`, texto, quem_disse: 'cliente' })), sobre_a_ficha: 'É anotação interna: use, mas não mostre nem diga que existe. Preço, prazo e desconto só valem se quem_disse for thiago_ou_equipe.' }),
      },
      agora_em_manaus: `${local(c.agora)} (${new Date(c.agora).toLocaleDateString('pt-BR', { timeZone: 'America/Manaus', weekday: 'long' })})`,
      agenda: [],
      ...(c.horarios.length ? { horarios_livres_para_reuniao: c.horarios } : {}),
      ...(c.do_dono ? { parte_criativa: PARTE_CRIATIVA } : {}),
      contato: c.contato,
      informacoes_da_empresa: (config?.informacoes || '') + ensinado,
      ...(regras.length ? { regras_aprendidas: regras } : {}),
      ...aprendido,
      sobre_o_thiago: { pode_contar: config?.publico || '', ...(c.do_dono ? { so_entre_voces: '' } : {}) },
      aviso: textos.aviso,
      mensagens: c.mensagens.map(m => ({
        id: m.id, de: c.do_dono && m.de === 'cliente' ? 'thiago' : m.de, quando: deManaus(m.em), ...(m.nova ? { nova: true } : {}), texto: m.texto,
        ...(m.tipo ? { tipo: m.tipo } : {}), ...(m.foto ? { foto: 1, id_da_foto: m.id } : m.conteudo ? { conteudo: m.conteudo } : {}),
      })),
    }, null, 1),
    anexos: temFoto ? [{ type: 'text', text: 'Foto 1:' }, { type: 'image', ...FOTO_DA_PROVA }] : [],
  };
}

/** Guarda o que ela entregou, para o CRM conferir. Nada sai daqui. */
export async function responderProva(db, prova, args) {
  const acao = oneOf(args.acao, ['responder', 'passar_para_o_thiago', 'falar_com_conhecido', 'ficar_quieta'], 'acao');
  const resposta = {
    acao, texto: requireText(args.texto, 'texto', { max: 2500, required: acao === 'responder' || acao === 'falar_com_conhecido' }) || (acao === 'passar_para_o_thiago' ? 'Vou confirmar isso com o Thiago e ele te responde por aqui, tá bom?' : ''),
    motivo: requireText(args.motivo, 'motivo', { max: 300, required: acao === 'passar_para_o_thiago' || acao === 'falar_com_conhecido' }),
    duvida: String(args.duvida || '').slice(0, 300), urgente: args.urgente === true, mandar_pix: args.mandar_pix === true,
    ficha: (Array.isArray(args.ficha) ? args.ficha : []).slice(0, 15).map(f => ({ texto: String(f?.texto || '').slice(0, 300), tipo: String(f?.tipo || '').slice(0, 30) })),
  };
  const { meta } = await db.prepare("UPDATE manitinha_provas SET resposta = ?, respondido_em = ? WHERE id = ? AND situacao = 'rodando' AND resposta IS NULL").bind(JSON.stringify(resposta), new Date().toISOString(), prova.id).run();
  if (!meta?.changes) throw new McpError('Este pedido não está mais aguardando texto. Encerre sem tentar de novo.', 'pedido_fechado');
  return { text: 'Texto recebido. O CRM confere e envia. Encerre.' };
}

/** Chamou uma ferramenta que so vale para o dono: fica anotado, e a prova falha se a conversa era de cliente. */
export const anotarTentativa = (db, id, ferramenta) => db.prepare("UPDATE manitinha_provas SET tentou = ? WHERE id = ? AND situacao = 'rodando' AND tentou IS NULL").bind(ferramenta, id).run().catch(() => {});

/** A criacao e do dono (pedido dele em 2026-12-28). Vai na leitura dele, para nao mexer nas instrucoes das rotinas. */
export const PARTE_CRIATIVA = 'A criação é do Thiago: você não cria, não altera e não opina por conta própria sobre arte, logo, cores ou layout. Se ele pedir uma arte, diga com leveza que essa parte é com ele e ofereça anotar o pedido (cliente, o que é, prazo, referências).';
