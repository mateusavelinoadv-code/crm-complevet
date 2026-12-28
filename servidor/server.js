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
const AUTH_DIR = process.env.WA_AUTH_DIR || path.join(__dirname, "auth");
const ORIGENS = (process.env.ORIGENS_PERMITIDAS ||
  "https://mateusavelinoadv-code.github.io,http://localhost:8000,http://127.0.0.1:8000")
  .split(",").map(s => s.trim()).filter(Boolean);
// Depois de um rate-overlimit do WhatsApp, não pedir código de novo por um tempo.
const BLOQUEIO_MS = Number(process.env.WA_BLOQUEIO_MINUTOS || 15) * 60 * 1000;

function normalizarNumero(bruto) {
  const d = String(bruto || "").replace(/\D/g, "");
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
    conectadoEm: estado.conectadoEm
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

// Grava lead + conversa no CRM (só com service_role no servidor).
async function gravarNoCrm(jid, nome, textoEntrada, textoSaida) {
  if (!SERVICE_ROLE) return;
  const numero = jid.split("@")[0];
  const leadId = "wa-" + numero;
  try {
    await supabaseFetch("/rest/v1/leads?on_conflict=client_id", {
      metodo: "POST", token: SERVICE_ROLE, chave: SERVICE_ROLE,
      prefer: "resolution=merge-duplicates",
      corpo: [{ client_id: leadId, nome: nome || numero, contato: numero,
        origem: "WhatsApp", etapa: "Novo lead" }]
    });
    const conversas = [{ client_id: "wa-msg-" + Date.now() + "-in", lead_client_id: leadId,
      canal: "WhatsApp", direcao: "entrada", autor: nome || numero, texto: textoEntrada }];
    if (textoSaida) conversas.push({ client_id: "wa-msg-" + Date.now() + "-out",
      lead_client_id: leadId, canal: "WhatsApp", direcao: "saida",
      autor: "CompleVET", texto: textoSaida });
    await supabaseFetch("/rest/v1/conversas", {
      metodo: "POST", token: SERVICE_ROLE, chave: SERVICE_ROLE, corpo: conversas });
  } catch (e) { console.log("CRM_GRAVAR_ERRO", e.message); }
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
  await s.sendPresenceUpdate("paused", jid).catch(() => {});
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
    const s = makeWASocket({ version, auth: state, logger: pino({ level: "silent" }),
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
      }
      if (connection === "close") {
        const code = lastDisconnect?.error?.output?.statusCode;
        console.log("DESCONECTADO", code);
        const eraConectado = estado.conexao === "conectado";
        if (estado.conexao !== "aguardando_confirmacao") estado.conexao = "desconectado";
        sock = null; iniciando = null;
        if (code === DisconnectReason.loggedOut) {
          estado.conexao = "desconectado"; estado.numero = null; estado.codigo = null;
          fs.rmSync(AUTH_DIR, { recursive: true, force: true });
        } else if (eraConectado) {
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
        if (msg.key.fromMe) {
          if (texto && !enviados.has(msg.key.id)) pausas[jid] = Date.now() + 12 * 3600 * 1000;
          continue;
        }
        if (!texto) continue;
        if (pausas[jid] && pausas[jid] > Date.now()) continue;
        leads[jid] = leads[jid] || { numero: jid.split("@")[0] };
        const resposta = fluxo(leads[jid], texto, msg.pushName);
        await gravarNoCrm(jid, leads[jid].nome || msg.pushName, texto, resposta);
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
  const jid = numero + "@s.whatsapp.net";
  const sent = await sock.sendMessage(jid, { text: texto });
  if (sent?.key?.id) enviados.add(sent.key.id);
  // Humano assumiu a conversa: o atendimento automático silencia por 12h.
  pausas[jid] = Date.now() + 12 * 3600 * 1000;
  return { enviado: true, numero };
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

if (require.main === module) {
  servidor.listen(PORTA, () => console.log("Servidor WhatsApp do CRM na porta", PORTA));
  // Se já existe sessão salva, reconecta sozinho ao subir.
  if (fs.existsSync(path.join(AUTH_DIR, "creds.json"))) {
    iniciarSocket().catch(e => console.log("SESSAO_ERRO", e.message));
  }
}
module.exports = { normalizarNumero, statusPublico, servidor };
