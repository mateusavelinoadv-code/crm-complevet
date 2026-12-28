// Servidor do WhatsApp do CRM CompleVET.
//
// É ESTE servidor que gera o código de pareamento e mantém a sessão do
// WhatsApp conectada. A página do CRM (GitHub Pages) é estática e só chama
// este servidor: ela manda o número digitado + o token de login do Supabase,
// e mostra o código/estado que o servidor devolve.
//
// Segurança:
// - Nenhuma chave secreta vai para o GitHub Pages. A service_role (opcional,
//   para gravar leads e backup da sessão) fica SÓ nas variáveis de ambiente
//   deste servidor.
// - Todo pedido precisa do token de login do CRM; o servidor confere no
//   Supabase se a pessoa é membro ativo da equipe antes de gerar código.
// - CORS liberado só para a origem do CRM (ORIGENS_PERMITIDAS).
//
// Variáveis de ambiente: ver .env.example / README.md desta pasta.
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");

const PORTA = Number(process.env.PORT || 10000);
const SUPABASE_URL = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || "";
const SERVICE_ROLE = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
// Usuário robô (membro da equipe): caminho local sem service_role. O servidor
// loga como ele para gravar recebidas e enviar a fila do CRM.
const BOT_EMAIL = process.env.SUPABASE_BOT_EMAIL || "";
const BOT_PASSWORD = process.env.SUPABASE_BOT_PASSWORD || "";
const AUTH_DIR = process.env.WA_AUTH_DIR || path.join(__dirname, "auth");
// Caixa local de mensagens: o CRM (logado como membro) busca daqui e grava no
// Supabase com os direitos da própria equipe — assim funciona sem service_role.
const INBOX_FILE = process.env.WA_INBOX_FILE || path.join(__dirname, "inbox.json");
const ORIGENS = (process.env.ORIGENS_PERMITIDAS ||
  "https://mateusavelinoadv-code.github.io,http://localhost:8000,http://127.0.0.1:8000")
  .split(",").map(s => s.trim()).filter(Boolean);
// Depois de um rate-overlimit do WhatsApp, não pedir código de novo por um tempo.
const BLOQUEIO_MS = Number(process.env.WA_BLOQUEIO_MINUTOS || 15) * 60 * 1000;
// Atendimento automático (IA respondendo sozinha): DESLIGADO por padrão, a
// pedido de Mateus em 28/12/2026. As conversas chegam na aba Conversas e
// quem responde é ele, pelo CRM. Só religa com ATENDIMENTO_AUTOMATICO=1.
const ATENDIMENTO_AUTOMATICO = /^(1|true|sim)$/i.test(process.env.ATENDIMENTO_AUTOMATICO || "");

function normalizarNumero(bruto) {
  let d = String(bruto || "").replace(/\D/g, "");
  // Contato salvo com zero de tronco (ex.: 062 98487-6321) ou 55 + 0 + DDD:
  // sem tirar o zero, o número passava de 13 dígitos e a fila rejeitava.
  d = d.replace(/^0+/, "");
  if (d.startsWith("55")) d = "55" + d.slice(2).replace(/^0+/, "");
  const n = d.startsWith("55") ? d : "55" + d;
  return n.length >= 12 && n.length <= 13 ? n : null;
}

// ---------- Estado da conexão ----------
const estado = {
  conexao: "desconectado", // desconectado | aguardando_codigo | aguardando_confirmacao | conectado
  numero: null,
  codigo: null,
  codigoGeradoEm: 0,
  bloqueioAte: 0,
  ultimoErro: null,
  conectadoEm: null
};
let sock = null;
let iniciando = null; // Promise da inicialização do socket
let resolverCodigo = null; // resolve quando o WhatsApp entrega o código

function statusPublico() {
  return {
    estado: estado.conexao,
    numero: estado.numero,
    codigo: estado.conexao === "aguardando_confirmacao" ? estado.codigo : null,
    bloqueioRestanteSegundos: Math.max(0, Math.ceil((estado.bloqueioAte - Date.now()) / 1000)),
    erro: estado.ultimoErro,
    conectadoEm: estado.conectadoEm,
    atendimentoAutomatico: ATENDIMENTO_AUTOMATICO
  };
}

// ---------- Supabase (REST) ----------
async function supabaseFetch(caminho, { metodo = "GET", token, chave, corpo, prefer } = {}) {
  const headers = { apikey: chave || SUPABASE_ANON_KEY, "Content-Type": "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  if (prefer) headers.Prefer = prefer;
  const resp = await fetch(SUPABASE_URL + caminho, {
    method: metodo, headers, body: corpo ? JSON.stringify(corpo) : undefined
  });
  const texto = await resp.text();
  let dados = null;
  if (texto) { try { dados = JSON.parse(texto); } catch (_) { dados = texto; } }
  if (!resp.ok) throw new Error("supabase " + resp.status + ": " +
    ((dados && (dados.message || dados.msg || dados.error)) || texto.slice(0, 120)));
  return dados;
}

// Confere o token do CRM e se a pessoa é membro ativo da equipe.
const cacheMembros = new Map();
async function autorizar(req) {
  const auth = req.headers.authorization || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  if (!token) return null;
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) throw new Error("servidor sem SUPABASE_URL/SUPABASE_ANON_KEY");
  const cache = cacheMembros.get(token);
  if (cache && cache.ate > Date.now()) return cache.membro;
  const user = await supabaseFetch("/auth/v1/user", { token }).catch(() => null);
  if (!user || !user.id) return null;
  const linhas = await supabaseFetch(
    "/rest/v1/equipe_membros?select=user_id,email,nome,papel,ativo&user_id=eq." +
    encodeURIComponent(user.id), { token }).catch(() => []);
  const membro = Array.isArray(linhas) && linhas[0] && linhas[0].ativo ? linhas[0] : null;
  cacheMembros.set(token, { membro, ate: Date.now() + 60 * 1000 });
  return membro;
}

// Sessão do usuário robô no Supabase (renova sozinha; tenta de novo se a
// conta ainda não foi liberada em equipe_membros pelo SQL de instalação).
let sessaoBot = null;
async function tokenBot() {
  if (SERVICE_ROLE) return SERVICE_ROLE;
  if (!BOT_EMAIL || !BOT_PASSWORD || !SUPABASE_URL || !SUPABASE_ANON_KEY) return null;
  if (sessaoBot && sessaoBot.expiraEm - Date.now() > 60000) return sessaoBot.token;
  try {
    const dados = await supabaseFetch("/auth/v1/token?grant_type=password", {
      metodo: "POST", corpo: { email: BOT_EMAIL, password: BOT_PASSWORD } });
    sessaoBot = { token: dados.access_token,
      expiraEm: Date.now() + Number(dados.expires_in || 3600) * 1000 };
    console.log("BOT_SUPABASE logado");
    return sessaoBot.token;
  } catch (e) {
    console.log("BOT_SUPABASE login falhou (conta liberada?):", e.message);
    return null;
  }
}

// Grava lead + conversa no CRM. Lead/conversa existentes não são sobrescritos
// (ignore-duplicates): etapa e ficha que a equipe mexeu ficam intactas.
async function gravarNoCrm(numero, nome, direcao, texto, mensagemId, em) {
  const token = await tokenBot();
  if (!token || !numero || !texto) return false;
  const leadId = "wa-" + numero;
  try {
    await supabaseFetch("/rest/v1/leads?on_conflict=client_id", {
      metodo: "POST", token, chave: SERVICE_ROLE || SUPABASE_ANON_KEY,
      prefer: "resolution=ignore-duplicates,return=minimal",
      corpo: [{ client_id: leadId,
        nome: nome && nome !== "CompleVET" ? nome : numero, contato: numero,
        origem: "WhatsApp", etapa: "Novo lead" }]
    });
    await supabaseFetch("/rest/v1/conversas?on_conflict=client_id", {
      metodo: "POST", token, chave: SERVICE_ROLE || SUPABASE_ANON_KEY,
      prefer: "resolution=ignore-duplicates,return=minimal",
      corpo: [{ client_id: mensagemId || ("wa-local-" + Date.now()),
        lead_client_id: leadId, canal: "WhatsApp", direcao,
        autor: direcao === "entrada" ? (nome || numero) : "CompleVET",
        texto, criado_em: em || new Date().toISOString() }]
    });
    return true;
  } catch (e) { console.log("CRM_GRAVAR_ERRO", e.message); return false; }
}

// ---------- Caixa local de mensagens (para a aba Conversas) ----------
let inbox = { seq: 0, mensagens: [] };
try {
  if (fs.existsSync(INBOX_FILE)) inbox = JSON.parse(fs.readFileSync(INBOX_FILE, "utf8"));
} catch (_) { inbox = { seq: 0, mensagens: [] }; }
if (!Array.isArray(inbox.mensagens)) inbox = { seq: 0, mensagens: [] };
function registrarMensagem({ id, numero, nome, direcao, texto, em }) {
  if (!texto || !numero) return null;
  const chave = id ? "wa-" + id : null;
  if (chave && inbox.mensagens.some(m => m.id === chave)) return null;
  const registro = { seq: ++inbox.seq, id: chave || ("wa-local-" + inbox.seq),
    numero, nome: nome || "", direcao, texto,
    em: em || new Date().toISOString() };
  inbox.mensagens.push(registro);
  if (inbox.mensagens.length > 1000) inbox.mensagens = inbox.mensagens.slice(-1000);
  try {
    fs.mkdirSync(path.dirname(INBOX_FILE), { recursive: true });
    fs.writeFileSync(INBOX_FILE, JSON.stringify(inbox));
  } catch (e) { console.log("INBOX_GRAVAR_ERRO", e.message); }
  gravarNoCrm(numero, nome, direcao, texto, registro.id, registro.em)
    .catch(() => {});
  return registro;
}
// Reenvia a caixa local ao Supabase (dedupe por id): cobre mensagens que
// chegaram antes de a conta robô ser liberada.
async function sincronizarInbox() {
  const token = await tokenBot();
  if (!token) return;
  for (const m of inbox.mensagens.slice(-300)) {
    await gravarNoCrm(m.numero, m.nome, m.direcao, m.texto, m.id, m.em);
  }
}
// Número real do contato: resolve o formato @lid pelo JID alternativo.
function numeroDoJid(msg) {
  const jid = msg.key.remoteJid || "";
  const alt = msg.key.remoteJidAlt || msg.key.participantAlt || "";
  const fonte = jid.endsWith("@lid") && alt ? alt : jid;
  return fonte.split("@")[0].split(":")[0];
}

// ---------- Atendimento CompleVET (breve, humanizado, sem inventar) ----------
const leads = {};
const pausas = {};
const enviados = new Set();
const sleep = ms => new Promise(r => setTimeout(r, ms));
function fluxo(lead, texto, pushName) {
  if (!lead.etapa) {
    const primeiro = (pushName || "").trim().split(/\s+/)[0];
    if (primeiro && primeiro.length > 1 && !/^\d+$/.test(primeiro)) {
      lead.nome = pushName.trim(); lead.etapa = "curso";
      return `Olá, ${primeiro}, tudo bem? Aqui é da CompleVET. Qual curso você tem interesse?`;
    }
    lead.etapa = "nome";
    return "Olá, tudo bem? Aqui é da CompleVET. Qual é o seu nome?";
  }
  if (lead.etapa === "nome") {
    lead.nome = texto.trim(); lead.etapa = "curso";
    return `Prazer, ${lead.nome.split(" ")[0]}. Qual curso você tem interesse?`;
  }
  if (lead.etapa === "curso") {
    lead.curso = texto.trim(); lead.etapa = "concluido";
    return `Perfeito, ${lead.nome.split(" ")[0]}. Já anotei seu interesse e te retorno com as informações do curso.`;
  }
  return null; // concluído: silêncio, atendimento humano assume
}
async function responder(s, jid, texto) {
  await sleep(3000 + Math.random() * 5000);
  await s.sendPresenceUpdate("composing", jid).catch(() => {});
  await sleep(Math.min(1200 + texto.length * 30, 6000));
  const sent = await s.sendMessage(jid, { text: texto });
  if (sent?.key?.id) enviados.add(sent.key.id);
  registrarMensagem({ id: sent?.key?.id, numero: jid.split("@")[0],
    nome: "CompleVET", direcao: "saida", texto });
  await s.sendPresenceUpdate("paused", jid).catch(() => {});
  return sent;
}

// ---------- Socket do WhatsApp (Baileys) ----------
async function iniciarSocket() {
  if (iniciando) return iniciando;
  iniciando = (async () => {
    const { default: makeWASocket, useMultiFileAuthState, DisconnectReason,
      fetchLatestBaileysVersion } = require("@whiskeysockets/baileys");
    const pino = require("pino");
    fs.mkdirSync(AUTH_DIR, { recursive: true });
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    const { version } = await fetchLatestBaileysVersion();
    let agent;
    if (process.env.https_proxy || process.env.HTTPS_PROXY) {
      try {
        const { HttpsProxyAgent } = require("https-proxy-agent");
        agent = new HttpsProxyAgent(process.env.https_proxy || process.env.HTTPS_PROXY);
      } catch (_) { agent = undefined; }
    }
    const s = makeWASocket({ version, auth: state, agent, fetchAgent: agent,
      logger: pino({ level: "silent" }),
      printQRInTerminal: false, browser: ["Ubuntu", "Chrome", "20.0.04"] });
    sock = s;
    s.ev.on("creds.update", saveCreds);
    s.ev.on("connection.update", async (u) => {
      const { connection, lastDisconnect, qr } = u;
      if (qr && !s.authState.creds.registered && resolverCodigo) {
        const { numero, resolve, reject } = resolverCodigo;
        resolverCodigo = null;
        try {
          const codigo = await s.requestPairingCode(numero);
          estado.codigo = String(codigo).toUpperCase();
          estado.codigoGeradoEm = Date.now();
          estado.conexao = "aguardando_confirmacao";
          estado.ultimoErro = null;
          console.log("PAIRING_CODE gerado para", numero);
          resolve(estado.codigo);
        } catch (e) {
          const msg = String(e.message || e);
          console.log("PAIRING_ERRO", msg);
          estado.conexao = "desconectado";
          if (/rate-overlimit|rate overlimit|429/i.test(msg)) {
            estado.bloqueioAte = Date.now() + BLOQUEIO_MS;
            estado.ultimoErro = "O WhatsApp limitou novas tentativas de código. Aguarde alguns minutos e tente de novo.";
          } else {
            estado.ultimoErro = "Não foi possível gerar o código agora: " + msg;
          }
          reject(new Error(estado.ultimoErro));
        }
      }
      if (connection === "open") {
        estado.conexao = "conectado";
        estado.codigo = null;
        estado.conectadoEm = new Date().toISOString();
        estado.numero = (s.user?.id || "").split(":")[0].split("@")[0] || estado.numero;
        console.log("CONECTADO", estado.numero);
        console.log("ATENDIMENTO_AUTOMATICO", ATENDIMENTO_AUTOMATICO ? "ligado" : "desligado (IA não responde; Mateus responde pelo CRM)");
      }
      if (connection === "close") {
        const code = lastDisconnect?.error?.output?.statusCode;
        console.log("DESCONECTADO", code);
        if (estado.conexao !== "aguardando_confirmacao") estado.conexao = "desconectado";
        sock = null; iniciando = null;
        if (code === DisconnectReason.loggedOut) {
          estado.conexao = "desconectado"; estado.numero = null; estado.codigo = null;
          fs.rmSync(AUTH_DIR, { recursive: true, force: true });
        } else if (fs.existsSync(path.join(AUTH_DIR, "creds.json"))) {
          // Sessão salva existe: reconecta sempre (antes só reconectava se
          // já estivesse "conectado", e uma queda 428 deixava a fila parada).
          setTimeout(() => iniciarSocket().catch(e => console.log("RECONECTAR_ERRO", e.message)), 5000);
        }
      }
    });
    s.ev.on("messages.upsert", async ({ messages, type }) => {
      if (type !== "notify") return;
      for (const msg of messages) {
        const jid = msg.key.remoteJid;
        if (!jid || jid.endsWith("@g.us") || jid === "status@broadcast") continue;
        const texto = msg.message?.conversation || msg.message?.extendedTextMessage?.text || "";
        const numero = numeroDoJid(msg);
        const em = msg.messageTimestamp
          ? new Date(Number(msg.messageTimestamp) * 1000).toISOString() : undefined;
        if (msg.key.fromMe) {
          // Mensagem que Mateus mandou pelo celular: entra na conversa do CRM
          // e pausa o atendimento automático. As do próprio bot/CRM já foram
          // registradas no envio (dedupe pelo id).
          if (texto && !enviados.has(msg.key.id)) {
            pausas[jid] = Date.now() + 12 * 3600 * 1000;
            registrarMensagem({ id: msg.key.id, numero, nome: "CompleVET",
              direcao: "saida", texto, em });
          }
          continue;
        }
        if (!texto) continue;
        // Toda mensagem recebida aparece na aba Conversas, mesmo com o
        // atendimento automático pausado; a pausa só silencia a resposta.
        registrarMensagem({ id: msg.key.id, numero, nome: msg.pushName || "",
          direcao: "entrada", texto, em });
        // IA desligada: a conversa fica disponível na aba Conversas para
        // Mateus responder pelo CRM; nenhuma resposta automática é enviada.
        if (!ATENDIMENTO_AUTOMATICO) continue;
        if (pausas[jid] && pausas[jid] > Date.now()) continue;
        leads[jid] = leads[jid] || { numero };
        const resposta = fluxo(leads[jid], texto, msg.pushName);
        if (resposta) await responder(s, jid, resposta);
      }
    });
    return s;
  })();
  try { return await iniciando; } catch (e) { iniciando = null; throw e; }
}

async function gerarCodigo(numero) {
  if (estado.conexao === "conectado") return { jaConectado: true };
  if (Date.now() < estado.bloqueioAte) {
    const seg = Math.ceil((estado.bloqueioAte - Date.now()) / 1000);
    const erro = new Error(`O WhatsApp limitou novas tentativas. Aguarde ${Math.ceil(seg / 60)} min e tente de novo.`);
    erro.status = 429; throw erro;
  }
  // Código ainda válido para o mesmo número: devolve o mesmo, sem pedir outro.
  if (estado.conexao === "aguardando_confirmacao" && estado.numero === numero &&
      estado.codigo && Date.now() - estado.codigoGeradoEm < 55 * 1000) {
    return { codigo: estado.codigo };
  }
  // Número diferente do pareamento anterior: sessão nova.
  if (estado.numero && estado.numero !== numero && estado.conexao !== "conectado") {
    try { sock?.end(); } catch (_) {}
    sock = null; iniciando = null;
    fs.rmSync(AUTH_DIR, { recursive: true, force: true });
  }
  estado.numero = numero;
  estado.conexao = "aguardando_codigo";
  estado.codigo = null;
  const promessa = new Promise((resolve, reject) => {
    resolverCodigo = { numero, resolve, reject };
    setTimeout(() => {
      if (resolverCodigo && resolverCodigo.numero === numero) {
        resolverCodigo = null;
        reject(new Error("O WhatsApp não respondeu a tempo. Tente de novo."));
      }
    }, 45000);
  });
  await iniciarSocket();
  // Se já havia sessão registrada, o socket abre direto sem código.
  if (sock?.authState?.creds?.registered) {
    resolverCodigo = null;
    return { jaConectado: estado.conexao === "conectado", aguardandoSessao: true };
  }
  const codigo = await promessa;
  return { codigo };
}

// Envia uma mensagem pelo WhatsApp conectado (responder pelo CRM).
// Quem chama é a tela Conversas, com o token de um membro ativo da equipe.
async function enviarMensagem(numero, texto) {
  if (estado.conexao !== "conectado" || !sock) {
    const erro = new Error("WhatsApp não está conectado neste servidor.");
    erro.status = 409; throw erro;
  }
  // Resolve o JID real no WhatsApp (com/sem o 9 do celular): mandar para o
  // formato errado aceita na fila mas não entrega. Se não existe, erro claro.
  let jid = numero + "@s.whatsapp.net";
  try {
    const achados = await sock.onWhatsApp(numero);
    const contato = Array.isArray(achados) && achados[0];
    if (contato && contato.exists && contato.jid) jid = contato.jid;
    else if (contato && contato.exists === false) {
      const erro = new Error("Esse número não tem WhatsApp: " + numero);
      erro.status = 400; throw erro;
    }
  } catch (e) {
    if (e.status === 400) throw e;
    console.log("ONWHATSAPP_ERRO", e.message);
  }
  const sent = await sock.sendMessage(jid, { text: texto });
  if (sent?.key?.id) enviados.add(sent.key.id);
  const registro = registrarMensagem({ id: sent?.key?.id, numero,
    nome: "CompleVET", direcao: "saida", texto });
  // Humano assumiu a conversa: o atendimento automático silencia por 12h.
  pausas[jid] = Date.now() + 12 * 3600 * 1000;
  return { enviado: true, numero, mensagemId: registro ? registro.id : null };
}

async function desconectar() {
  try { await sock?.logout(); } catch (_) { try { sock?.end(); } catch (_) {} }
  sock = null; iniciando = null;
  fs.rmSync(AUTH_DIR, { recursive: true, force: true });
  estado.conexao = "desconectado"; estado.numero = null; estado.codigo = null;
  estado.conectadoEm = null;
}

// ---------- HTTP ----------
function responderJson(req, res, status, corpo) {
  const origem = req.headers.origin || "";
  const headers = { "Content-Type": "application/json; charset=utf-8" };
  if (ORIGENS.includes(origem)) {
    headers["Access-Control-Allow-Origin"] = origem;
    headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization";
    headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
  }
  res.writeHead(status, headers);
  res.end(JSON.stringify(corpo));
}
function lerCorpo(req) {
  return new Promise((resolve, reject) => {
    let dados = "";
    req.on("data", c => { dados += c; if (dados.length > 10000) req.destroy(); });
    req.on("end", () => {
      if (!dados) return resolve({});
      try { resolve(JSON.parse(dados)); } catch (_) { reject(new Error("JSON inválido")); }
    });
    req.on("error", reject);
  });
}

const servidor = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  try {
    if (req.method === "OPTIONS") return responderJson(req, res, 204, {});
    if (url.pathname === "/saude") return responderJson(req, res, 200, { ok: true, ...statusPublico(), codigo: undefined });
    if (!url.pathname.startsWith("/whatsapp/")) return responderJson(req, res, 404, { erro: "rota não encontrada" });
    const membro = await autorizar(req);
    if (!membro) return responderJson(req, res, 401, { erro: "faça login no CRM com uma conta liberada da equipe" });
    if (url.pathname === "/whatsapp/status" && req.method === "GET") {
      return responderJson(req, res, 200, statusPublico());
    }
    if (url.pathname === "/whatsapp/conversas" && req.method === "GET") {
      const desde = Number(url.searchParams.get("desde") || 0) || 0;
      const mensagens = inbox.mensagens.filter(m => m.seq > desde).slice(-300);
      return responderJson(req, res, 200, { mensagens, ultimoSeq: inbox.seq,
        ...statusPublico(), codigo: undefined });
    }
    if (url.pathname === "/whatsapp/codigo" && req.method === "POST") {
      const corpo = await lerCorpo(req);
      const numero = normalizarNumero(corpo.numero);
      if (!numero) return responderJson(req, res, 400, { erro: "Confira o número: use DDD + número, por exemplo 62 99999-9999." });
      const r = await gerarCodigo(numero);
      return responderJson(req, res, 200, { ...r, ...statusPublico() });
    }
    if (url.pathname === "/whatsapp/enviar" && req.method === "POST") {
      const corpo = await lerCorpo(req);
      const numero = normalizarNumero(corpo.numero);
      const texto = String(corpo.texto || "").trim();
      if (!numero) return responderJson(req, res, 400, { erro: "Confira o número do lead: use DDD + número." });
      if (!texto || texto.length > 4000) return responderJson(req, res, 400, { erro: "Escreva a mensagem (até 4000 caracteres)." });
      const r = await enviarMensagem(numero, texto);
      return responderJson(req, res, 200, { ...r, ...statusPublico() });
    }
    if (url.pathname === "/whatsapp/desconectar" && req.method === "POST") {
      await desconectar();
      return responderJson(req, res, 200, statusPublico());
    }
    return responderJson(req, res, 404, { erro: "rota não encontrada" });
  } catch (e) {
    return responderJson(req, res, e.status || 500, { erro: e.message, ...statusPublico(), codigo: undefined });
  }
});

// Fila de envio: respostas que a equipe escreveu no CRM (tabela fila_envio).
let processandoFila = false;
async function processarFila() {
  if (processandoFila || estado.conexao !== "conectado") return;
  const token = await tokenBot();
  if (!token) return;
  processandoFila = true;
  try {
    const pendentes = await supabaseFetch(
      "/rest/v1/fila_envio?select=client_id,numero,texto&status=eq.pendente" +
      "&order=created_at.asc&limit=20",
      { token, chave: SERVICE_ROLE || SUPABASE_ANON_KEY });
    for (const item of pendentes || []) {
      const numero = normalizarNumero(item.numero);
      try {
        if (!numero) throw new Error("número inválido na fila");
        await enviarMensagem(numero, String(item.texto || ""));
        await supabaseFetch("/rest/v1/fila_envio?client_id=eq." +
          encodeURIComponent(item.client_id), {
          metodo: "PATCH", token, chave: SERVICE_ROLE || SUPABASE_ANON_KEY,
          prefer: "return=minimal", corpo: { status: "enviado", erro: "" } });
        console.log("FILA enviado para", numero);
      } catch (e) {
        await supabaseFetch("/rest/v1/fila_envio?client_id=eq." +
          encodeURIComponent(item.client_id), {
          metodo: "PATCH", token, chave: SERVICE_ROLE || SUPABASE_ANON_KEY,
          prefer: "return=minimal",
          corpo: { status: "erro", erro: String(e.message || e).slice(0, 200) } })
          .catch(() => {});
        console.log("FILA_ERRO", e.message);
      }
    }
  } catch (e) { console.log("FILA_LEITURA_ERRO", e.message); }
  finally { processandoFila = false; }
}

if (require.main === module) {
  process.on("unhandledRejection", e => console.log("ERRO_NAO_TRATADO", e && e.message || e));
  servidor.listen(PORTA, () => console.log("Servidor WhatsApp do CRM na porta", PORTA));
  sincronizarInbox().catch(() => {});
  setInterval(() => processarFila().catch(() => {}), 5000);
  setInterval(() => sincronizarInbox().catch(() => {}), 60000);
  // Vigia: sessão salva e desconectado = religa sozinho, sem esperar código.
  setInterval(() => {
    if (estado.conexao === "desconectado" &&
        fs.existsSync(path.join(AUTH_DIR, "creds.json"))) {
      iniciarSocket().catch(e => console.log("VIGIA_RECONECTAR_ERRO", e.message));
    }
  }, 30000);
  // Se já existe sessão salva, reconecta sozinho ao subir.
  if (fs.existsSync(path.join(AUTH_DIR, "creds.json"))) {
    iniciarSocket().catch(e => console.log("SESSAO_ERRO", e.message));
  }
}
module.exports = { normalizarNumero, statusPublico, servidor };
