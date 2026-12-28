"use strict";
const Core = window.ComplevetCrmCore;
const supabase = new Core.SupabaseClient({
  url: (window.SUPABASE_CONFIG || {}).url,
  anonKey: (window.SUPABASE_CONFIG || {}).anonKey,
  storage: window.localStorage
});

let S = Core.estadoInicial();
let usuarioAtual = null;
let conversaSelecionadaId = null;
let rascunhoResposta = "";
let statusResposta = "";
let enviandoResposta = false;
let syncTimer = null;
let sincronizando = false;
let syncPendente = false;
let timerConversasWa = null;
let buscandoConversasWa = false;

const $ = id => document.getElementById(id);
const esc = v => String(v ?? "").replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const hojeIso = () => new Date().toISOString().slice(0, 10);
const fmtData = iso => {
  if (!iso) return "";
  const d = new Date(iso);
  return isNaN(d) ? "" : d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit",
    hour: "2-digit", minute: "2-digit" });
};
const fmtDia = iso => {
  if (!iso) return "";
  const [a, m, d] = String(iso).slice(0, 10).split("-");
  return d && m && a ? `${d}/${m}/${a}` : "";
};
const fmtPreco = v => {
  const n = Number(String(v).replace(",", "."));
  return v === "" || v === null || v === undefined || !Number.isFinite(n) ? "" :
    n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
};

// ---------- Sincronização ----------
function statusSync(texto) { $("sync-status").textContent = texto; }
function agendarSync() {
  statusSync("salvando...");
  clearTimeout(syncTimer);
  syncTimer = setTimeout(sincronizar, 600);
}
async function sincronizar() {
  if (sincronizando) { syncPendente = true; return; }
  sincronizando = true;
  try {
    await supabase.sincronizarEstado(S);
    statusSync("salvo na nuvem · " + new Date().toLocaleTimeString("pt-BR",
      { hour: "2-digit", minute: "2-digit" }));
  } catch (e) {
    statusSync("erro ao salvar: " + e.message);
  } finally {
    sincronizando = false;
    if (syncPendente) { syncPendente = false; agendarSync(); }
  }
}
function mudou() { render(); agendarSync(); }

// ---------- Login ----------
function avisoLogin(texto, tipo) {
  const el = $("login-aviso");
  el.textContent = texto;
  el.className = "aviso " + (tipo || "");
}
function configPendente() {
  if (supabase.configurado) return false;
  avisoLogin("Configuração pendente: falta colar a URL do projeto e a chave pública anon do Supabase no config.js.", "erro");
  return true;
}
async function aposLogin(user) {
  usuarioAtual = user;
  const membro = await supabase.minhaMembresia(user.id);
  $("tela-login").classList.add("oculto");
  if (!membro || !membro.ativo) {
    $("tela-app").classList.add("oculto");
    $("tela-aguardando").classList.remove("oculto");
    return;
  }
  $("tela-aguardando").classList.add("oculto");
  $("tela-app").classList.remove("oculto");
  $("usuario-email").textContent = (membro.nome ? membro.nome + " · " : "") + (user.email || "");
  statusSync("carregando...");
  S = await supabase.carregarEstado();
  statusSync("salvo na nuvem");
  render();
  buscarConversasWhatsApp();
  clearInterval(timerConversasWa);
  timerConversasWa = setInterval(() => {
    buscarConversasWhatsApp();
    buscarEstadoRemoto();
  }, 12000);
}
$("btn-entrar").onclick = async () => {
  if (configPendente()) return;
  const email = $("login-email").value.trim(), senha = $("login-senha").value;
  if (!email || !senha) return avisoLogin("Preencha e-mail e senha.", "erro");
  $("btn-entrar").disabled = true;
  try {
    const sessao = await supabase.entrar(email, senha);
    await aposLogin(sessao.user || await supabase.usuarioAtual());
  } catch (e) { avisoLogin("Não entrou: " + e.message, "erro"); }
  finally { $("btn-entrar").disabled = false; }
};
$("login-senha").addEventListener("keydown", e => {
  if (e.key === "Enter") $("btn-entrar").click();
});
$("link-criar-conta").onclick = async () => {
  if (configPendente()) return;
  const email = $("login-email").value.trim(), senha = $("login-senha").value;
  if (!email || senha.length < 6) {
    return avisoLogin("Para criar conta, preencha o e-mail e uma senha com pelo menos 6 caracteres.", "erro");
  }
  try {
    const r = await supabase.cadastrar(email, senha, window.location.href.split("#")[0]);
    if (r.sessao) await aposLogin(r.sessao.user || r.usuario);
    else avisoLogin("Conta criada. Confirme pelo e-mail que o Supabase enviou e depois entre.", "ok");
  } catch (e) { avisoLogin("Não criou: " + e.message, "erro"); }
};
$("link-recuperar").onclick = async () => {
  if (configPendente()) return;
  const email = $("login-email").value.trim();
  if (!email) return avisoLogin("Preencha o e-mail para recuperar a senha.", "erro");
  try {
    await supabase.recuperarSenha(email, window.location.href.split("#")[0]);
    avisoLogin("Se o e-mail tiver conta, o link de recuperação foi enviado.", "ok");
  } catch (e) { avisoLogin("Erro: " + e.message, "erro"); }
};
async function sair() {
  clearInterval(timerConversasWa);
  try { await supabase.sair(); } catch (_) { supabase.guardarSessao(null); }
  usuarioAtual = null;
  S = Core.estadoInicial();
  $("tela-app").classList.add("oculto");
  $("tela-aguardando").classList.add("oculto");
  $("tela-login").classList.remove("oculto");
}
$("btn-sair").onclick = sair;
$("btn-sair-aguardando").onclick = sair;

// ---------- Navegação ----------
document.querySelectorAll("#nav button").forEach(btn => {
  btn.onclick = () => {
    document.querySelectorAll("#nav button").forEach(b => b.classList.toggle("ativo", b === btn));
    for (const tela of ["funil", "caixa", "tarefas", "cursos", "modelos", "conexoes"]) {
      $("tela-" + tela).classList.toggle("oculto", tela !== btn.dataset.tela);
    }
    if (btn.dataset.tela === "caixa") buscarConversasWhatsApp();
  };
});

// ---------- Render ----------
function render() {
  renderFunil(); renderCaixa(); renderTarefas(); renderCursos(); renderModelos(); renderConexoes();
}
function tagOrigem(origem) {
  return `<span class="tag ${origem === "Instagram" ? "instagram" : ""}">${esc(origem || "Manual")}</span>`;
}
function renderFunil() {
  const st = Core.estatisticas(S);
  $("stats").innerHTML =
    `<div class="stat"><b>${st.total}</b><span>leads</span></div>` +
    `<div class="stat"><b>${st.porEtapa["Novo lead"]}</b><span>novos</span></div>` +
    `<div class="stat"><b>${st.matriculas}</b><span>matrículas/alunos</span></div>` +
    `<div class="stat"><b>${st.conversao}%</b><span>conversão</span></div>` +
    `<div class="stat"><b>${st.tarefasPendentes}</b><span>tarefas pendentes</span></div>`;
  const busca = $("busca").value.trim().toLowerCase();
  const combina = l => !busca ||
    [l.nome, l.contato, l.curso, l.responsavel].join(" ").toLowerCase().includes(busca);
  $("kanban").innerHTML = Core.ETAPAS.map(etapa => {
    const leads = S.leads.filter(l => Core.etapaValida(l.etapa) === etapa && combina(l));
    const cards = leads.map(l => {
      const ultima = Core.ultimaMensagem(S, l.id);
      const pendentes = Core.tarefasDoLead(S, l.id).filter(t => !t.feita).length;
      return `<div class="card" draggable="true" data-lead="${esc(l.id)}">
        <b>${esc(l.nome)}</b>
        ${tagOrigem(l.origem)} <small>${esc(l.curso || "")}</small><br>
        <small>${esc(l.contato || "")}${l.responsavel ? " · " + esc(l.responsavel) : ""}</small>
        ${ultima ? `<br><small>${esc(ultima.texto.slice(0, 70))}</small>` : ""}
        ${pendentes ? `<br><small>${pendentes} tarefa(s) pendente(s)</small>` : ""}
      </div>`;
    }).join("");
    return `<div class="col" data-etapa="${esc(etapa)}">
      <h3>${esc(etapa)} (${leads.length})</h3>${cards ||
      '<small style="color:var(--muted)">Nenhum lead aqui.</small>'}</div>`;
  }).join("");
  document.querySelectorAll(".card").forEach(card => {
    card.onclick = () => abrirLead(card.dataset.lead);
    card.ondragstart = e => e.dataTransfer.setData("text/plain", card.dataset.lead);
  });
  document.querySelectorAll(".col").forEach(col => {
    col.ondragover = e => { e.preventDefault(); col.classList.add("arrastando-sobre"); };
    col.ondragleave = () => col.classList.remove("arrastando-sobre");
    col.ondrop = e => {
      e.preventDefault();
      col.classList.remove("arrastando-sobre");
      const leadId = e.dataTransfer.getData("text/plain");
      if (leadId && Core.moverLead(S, leadId, col.dataset.etapa)) mudou();
    };
  });
}
$("busca").addEventListener("input", renderFunil);

function avisoConversas() {
  const wa = (window.CANAIS_CONFIG || {}).whatsapp || {};
  const el = $("conversas-aviso");
  if (endpointWhatsApp()) {
    el.className = "aviso-conversas ok";
    el.textContent = "WhatsApp ligado: as conversas que chegarem no número conectado aparecem aqui sozinhas. A IA não responde: quem responde é você, por esta tela, tocando numa conversa.";
  } else {
    el.className = "aviso-conversas ok";
    el.textContent = "WhatsApp conectado" + (wa.numero ? " no " + wa.numero : "") +
      ": as conversas que chegarem aparecem aqui sozinhas. A IA não responde: quem responde é você, tocando numa conversa nesta tela.";
  }
}

function renderCaixa() {
  avisoConversas();
  const canal = $("filtro-canal").value;
  const leads = Core.caixaDeEntrada(S)
    .filter(l => !canal || l.origem === canal);
  const comConversa = S.leads.filter(l => Core.mensagensDoLead(S, l.id).length).length;
  const badge = $("badge-conversas");
  badge.textContent = comConversa || "";
  badge.classList.toggle("oculto", !comConversa);
  if (conversaSelecionadaId && !S.leads.some(l => l.id === conversaSelecionadaId)) {
    conversaSelecionadaId = null;
  }
  $("caixa-lista").innerHTML = leads.length
    ? `<div class="lista">` + leads.map(l => {
        const ultima = Core.ultimaMensagem(S, l.id);
        const inicial = esc((l.nome || "?").trim().charAt(0).toUpperCase() || "?");
        return `<div class="item conversa-item ${l.id === conversaSelecionadaId ? "selecionada" : ""}" data-lead="${esc(l.id)}">
          <div class="avatar">${inicial}</div>
          <div class="cresce"><b>${esc(l.nome)}</b>
          <small>${ultima ? esc(ultima.texto) : "Sem mensagens registradas ainda. Toque para abrir."}</small></div>
          ${tagOrigem(l.origem)}
          <small>${ultima ? fmtData(ultima.em) : esc(Core.etapaValida(l.etapa))}</small>
        </div>`;
      }).join("") + `</div>`
    : `<div class="vazio"><b>Nenhuma conversa ainda.</b><br>
       Quando alguém mandar mensagem para o WhatsApp conectado, a conversa aparece aqui sozinha. Toque nela para responder pelo CRM.</div>`;
  document.querySelectorAll("#caixa-lista .item").forEach(el =>
    el.onclick = () => {
      conversaSelecionadaId = el.dataset.lead;
      rascunhoResposta = ""; statusResposta = "";
      renderCaixa();
      $("conversa-aberta").scrollIntoView({ behavior: "smooth", block: "start" });
    });
  renderConversaAberta();
}

function renderConversaAberta() {
  const layout = $("conversas-layout");
  const caixa = $("conversa-aberta");
  const l = S.leads.find(x => x.id === conversaSelecionadaId);
  layout.classList.toggle("com-conversa", !!l);
  if (!l) {
    caixa.innerHTML = `<div class="vazio" style="border:0;margin:auto">
      Toque numa conversa da lista para abrir aqui e responder.</div>`;
    return;
  }
  const msgs = Core.mensagensDoLead(S, l.id);
  const podeEnviar = l.origem === "WhatsApp";
  caixa.innerHTML = `
    <div class="conversa-cabecalho">
      <button id="btn-voltar-conversas" class="secundario">← Voltar</button>
      <div class="avatar">${esc((l.nome || "?").trim().charAt(0).toUpperCase() || "?")}</div>
      <div class="cresce" style="flex:1;min-width:0"><b>${esc(l.nome)}</b>
        <small>${esc(l.contato || "sem contato")} · ${esc(l.origem || "Manual")} · ${esc(Core.etapaValida(l.etapa))}</small></div>
      <button id="btn-ficha-conversa" class="secundario">Ficha</button>
    </div>
    <div class="conversa-mensagens" id="conversa-mensagens">
      ${msgs.length ? msgs.map(m =>
        `<div class="bolha ${m.direcao === "saida" ? "saida" : "entrada"}">${esc(m.texto)}
          <small>${m.direcao === "saida" ? esc(m.autor || "Equipe") : esc(l.nome)} · ${esc(m.canal || "")} · ${fmtData(m.em)}</small></div>`).join("")
        : `<div class="vazio" style="border:0">Nenhuma mensagem registrada nesta conversa ainda.</div>`}
    </div>
    <div class="responder">
      <label for="resposta-texto">Responder para ${esc(l.nome)}</label>
      <textarea id="resposta-texto" rows="2"
        placeholder="${podeEnviar ? "Escreva a resposta..." : "Escreva aqui para registrar no CRM..."}">${esc(rascunhoResposta)}</textarea>
      <div class="acoes">
        <button id="btn-enviar-resposta" ${podeEnviar && !enviandoResposta ? "" : "disabled"}>
          ${enviandoResposta ? "Enviando..." : "Enviar pelo WhatsApp"}</button>
        <button id="btn-registrar-resposta" class="secundario">Só registrar no CRM (não envia)</button>
      </div>
      <div class="responder-status" aria-live="polite">${esc(statusResposta)}</div>
    </div>`;
  const area = $("conversa-mensagens");
  area.scrollTop = area.scrollHeight;
  $("btn-voltar-conversas").onclick = () => {
    conversaSelecionadaId = null; rascunhoResposta = ""; statusResposta = "";
    renderCaixa();
  };
  $("btn-ficha-conversa").onclick = () => abrirLead(l.id);
  $("resposta-texto").addEventListener("input", e => { rascunhoResposta = e.target.value; });
  $("btn-registrar-resposta").onclick = () => registrarResposta(l, false);
  $("btn-enviar-resposta").onclick = () => registrarResposta(l, true);
}

async function acompanharFila(clientId) {
  // Confirma de verdade: a fila vira "enviado" quando o servidor entrega no
  // WhatsApp. Sem confirmação em 30s, avisa em vez de fingir que foi.
  for (const espera of [6000, 6000, 8000, 10000]) {
    await new Promise(r => setTimeout(r, espera));
    try {
      await supabase.renovarSePreciso();
      const linhas = await supabase.request(
        "/rest/v1/fila_envio?select=status,erro&client_id=eq." +
        encodeURIComponent(clientId), { method: "GET" });
      const item = Array.isArray(linhas) && linhas[0];
      if (item && item.status === "enviado") {
        statusResposta = "Mensagem enviada pelo WhatsApp.";
        renderCaixa(); return;
      }
      if (item && item.status === "erro") {
        statusResposta = "Não enviou: " + (item.erro || "erro no servidor do WhatsApp.");
        renderCaixa(); return;
      }
    } catch (_) { /* tenta de novo na próxima volta */ }
  }
  statusResposta = "Ainda na fila: o servidor do WhatsApp não confirmou o envio. " +
    "A mensagem sai sozinha quando ele religar; não precisa mandar de novo.";
  renderCaixa();
}

async function registrarResposta(l, enviar) {
  let idMensagemEnviada = null;
  let idFila = null;
  const texto = ($("resposta-texto")?.value || rascunhoResposta || "").trim();
  if (!texto) { statusResposta = "Escreva a mensagem primeiro."; renderCaixa(); return; }
  if (enviar) {
    const digitos = String(l.contato || "").replace(/\D/g, "").replace(/^0+/, "");
    if (digitos.length < 10) {
      statusResposta = "Este lead não tem número de WhatsApp válido na ficha. Abra a Ficha e confira o contato.";
      renderCaixa(); return;
    }
    enviandoResposta = true; statusResposta = "Enviando pelo WhatsApp..."; renderCaixa();
    try {
      if (endpointWhatsApp()) {
        const r = await chamarServidorWhatsApp("/whatsapp/enviar", {
          method: "POST", body: JSON.stringify({ numero: digitos, texto })
        });
        idMensagemEnviada = r.mensagemId || null;
      } else {
        // Sem servidor hospedado: a resposta entra na fila do Supabase e o
        // servidor local envia pelo WhatsApp conectado em poucos segundos.
        await supabase.renovarSePreciso();
        idFila = Core.novoId("fila");
        await supabase.request("/rest/v1/fila_envio", {
          method: "POST", headers: { Prefer: "return=minimal" },
          body: JSON.stringify([{ client_id: idFila,
            numero: digitos, texto }])
        });
      }
    } catch (e) {
      enviandoResposta = false;
      statusResposta = "Não enviou: " + e.message;
      renderCaixa(); return;
    }
    enviandoResposta = false;
  }
  if (!idMensagemEnviada || !S.conversas.some(m => m.id === idMensagemEnviada)) S.conversas.push({
    id: idMensagemEnviada || Core.novoId("co"), leadId: l.id, canal: l.origem || "Manual",
    direcao: "saida", autor: usuarioAtual?.email || "Equipe",
    texto, em: new Date().toISOString()
  });
  rascunhoResposta = "";
  statusResposta = enviar
    ? (endpointWhatsApp() ? "Mensagem enviada pelo WhatsApp."
      : "Enviando pelo WhatsApp... confirmando a entrega.")
    : "Registrado no CRM. Nada foi enviado para o lead.";
  mudou();
  if (idFila) acompanharFila(idFila);
}

$("filtro-canal").addEventListener("change", renderCaixa);

function renderTarefas() {
  const tarefas = [...S.tarefas].sort((a, b) =>
    (a.feita === b.feita ? 0 : a.feita ? 1 : -1) ||
    String(a.vencimento || "9999").localeCompare(String(b.vencimento || "9999")));
  $("tarefas-lista").innerHTML = tarefas.length
    ? `<div class="lista">` + tarefas.map(t => {
        const lead = S.leads.find(l => l.id === t.leadId);
        const atrasada = !t.feita && t.vencimento && t.vencimento < hojeIso();
        return `<div class="item">
          <input type="checkbox" data-tarefa="${esc(t.id)}" ${t.feita ? "checked" : ""}
            style="width:auto;margin:0">
          <div class="cresce"><b style="${t.feita ? "text-decoration:line-through" : ""}">${esc(t.titulo)}</b>
          <small>${lead ? esc(lead.nome) + " · " : ""}${t.vencimento ?
            `<span class="${atrasada ? "atrasada" : ""}">vence ${fmtDia(t.vencimento)}</span>` : "sem vencimento"}` +
            `${t.responsavel ? " · " + esc(t.responsavel) : ""}</small></div>
          <button class="perigo" data-excluir-tarefa="${esc(t.id)}">Excluir</button>
        </div>`;
      }).join("") + `</div>`
    : `<div class="vazio">Nenhuma tarefa. Crie a primeira.</div>`;
  document.querySelectorAll("[data-tarefa]").forEach(chk => chk.onchange = () => {
    const t = S.tarefas.find(x => x.id === chk.dataset.tarefa);
    if (t) { t.feita = chk.checked; mudou(); }
  });
  document.querySelectorAll("[data-excluir-tarefa]").forEach(btn => btn.onclick = () => {
    S.tarefas = S.tarefas.filter(x => x.id !== btn.dataset.excluirTarefa);
    mudou();
  });
}

function renderCursos() {
  $("cursos-lista").innerHTML = S.cursos.length
    ? `<div class="lista">` + S.cursos.map(c => `<div class="item" data-curso="${esc(c.id)}">
        <div class="cresce"><b>${esc(c.nome)}</b>
        <small>${[c.modalidade, fmtPreco(c.preco),
          c.dataInicio ? "início " + fmtDia(c.dataInicio) : "",
          c.ativo === false ? "inativo" : ""].filter(Boolean).join(" · ")}</small></div>
      </div>`).join("") + `</div>`
    : `<div class="vazio">Nenhum curso cadastrado ainda.</div>`;
  document.querySelectorAll("[data-curso]").forEach(el =>
    el.onclick = () => abrirCurso(el.dataset.curso));
}

function renderModelos() {
  $("modelos-lista").innerHTML = S.modelos.length
    ? `<div class="lista">` + S.modelos.map(m => `<div class="item" data-modelo="${esc(m.id)}">
        <div class="cresce"><b>${esc(m.titulo)}</b><small>${esc(m.texto)}</small></div>
        ${tagOrigem(m.canal)}
        <button class="secundario" data-copiar="${esc(m.id)}">Copiar</button>
      </div>`).join("") + `</div>`
    : `<div class="vazio">Nenhum modelo de mensagem ainda.</div>`;
  document.querySelectorAll("[data-modelo]").forEach(el =>
    el.onclick = e => { if (!e.target.dataset.copiar) abrirModelo(el.dataset.modelo); });
  document.querySelectorAll("[data-copiar]").forEach(btn => btn.onclick = async () => {
    const m = S.modelos.find(x => x.id === btn.dataset.copiar);
    if (m) { await navigator.clipboard.writeText(m.texto); btn.textContent = "Copiado"; }
  });
}

const waConfigInicial = window.CANAIS_CONFIG?.whatsapp || {};
const conexaoWa = {
  numero: localStorage.getItem("crm-complevet-whatsapp-numero") || waConfigInicial.numero || "",
  codigo: "",
  estadoServidor: "",
  numeroConectado: waConfigInicial.estado === "conectado" ? (waConfigInicial.numero || "") : "",
  status: waConfigInicial.estado === "conectado"
    ? "WhatsApp conectado" + (waConfigInicial.numero ? " no número " + waConfigInicial.numero : "") + "."
    : "Digite o número e toque em Gerar código. O código aparece aqui.",
  gerando: false,
  timerStatus: null
};

function endpointWhatsApp() {
  return String((window.CANAIS_CONFIG?.whatsapp || {}).endpoint || "").replace(/\/$/, "");
}
async function chamarServidorWhatsApp(caminho, opcoes = {}) {
  const endpoint = endpointWhatsApp();
  if (!endpoint) throw new Error("servidor do WhatsApp ainda não ligado neste CRM");
  await supabase.renovarSePreciso();
  const token = supabase.session?.access_token;
  if (!token) throw new Error("faça login de novo no CRM");
  const resp = await fetch(endpoint + caminho, {
    ...opcoes,
    headers: { "Content-Type": "application/json",
      Authorization: "Bearer " + token, ...(opcoes.headers || {}) }
  });
  const dados = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(dados.erro || ("o servidor respondeu " + resp.status));
  return dados;
}
// Busca as mensagens que o servidor do WhatsApp guardou e grava no CRM
// (Supabase) com os direitos do membro logado. Sem conversa inventada:
// só entra o que chegou de verdade no número conectado.
async function buscarConversasWhatsApp() {
  if (!endpointWhatsApp() || buscandoConversasWa || !usuarioAtual) return;
  buscandoConversasWa = true;
  try {
    const desde = Number(localStorage.getItem("crm-complevet-wa-seq") || 0) || 0;
    const dados = await chamarServidorWhatsApp("/whatsapp/conversas?desde=" + desde);
    let adicionadas = 0;
    for (const m of dados.mensagens || []) {
      const numero = String(m.numero || "").replace(/\D/g, "");
      if (!numero || !m.texto) continue;
      const leadId = "wa-" + numero;
      let lead = S.leads.find(l => l.id === leadId) ||
        S.leads.find(l => String(l.contato || "").replace(/\D/g, "") === numero);
      if (!lead) {
        lead = { id: leadId, nome: m.nome && m.direcao === "entrada" ? m.nome : numero,
          contato: numero, origem: "WhatsApp", curso: "", etapa: "Novo lead",
          responsavel: "", observacoes: "", consentimento: false, optOut: false,
          criadoEm: m.em || new Date().toISOString() };
        S.leads.unshift(lead);
      } else if (m.direcao === "entrada" && m.nome &&
          (lead.nome === numero || lead.nome === lead.contato)) {
        lead.nome = m.nome;
      }
      if (!S.conversas.some(c => c.id === m.id)) {
        S.conversas.push({ id: m.id, leadId: lead.id, canal: "WhatsApp",
          direcao: m.direcao === "entrada" ? "entrada" : "saida",
          autor: m.direcao === "entrada" ? (m.nome || lead.nome) : "CompleVET",
          texto: m.texto, em: m.em || new Date().toISOString() });
        adicionadas++;
      }
    }
    if (dados.ultimoSeq) {
      localStorage.setItem("crm-complevet-wa-seq", String(dados.ultimoSeq));
    }
    if (adicionadas) {
      // Não roubar o foco de quem está digitando a resposta.
      if (document.activeElement?.id === "resposta-texto") agendarSync();
      else mudou();
    }
  } catch (_) { /* servidor fora do ar: a tela já avisa pelo estado da conexão */ }
  finally { buscandoConversasWa = false; }
}
// Conversas que o servidor gravou direto no Supabase aparecem sem recarregar:
// busca o estado remoto e só acrescenta o que é novo (nada é apagado aqui).
let buscandoEstadoRemoto = false;
async function buscarEstadoRemoto() {
  if (buscandoEstadoRemoto || !usuarioAtual || sincronizando) return;
  buscandoEstadoRemoto = true;
  try {
    const remoto = await supabase.carregarEstado();
    let adicionadas = 0;
    for (const lead of remoto.leads) {
      if (!S.leads.some(l => l.id === lead.id)) { S.leads.unshift(lead); adicionadas++; }
    }
    for (const msg of remoto.conversas) {
      if (!S.conversas.some(c => c.id === msg.id)) { S.conversas.push(msg); adicionadas++; }
    }
    if (adicionadas) {
      if (document.activeElement?.id === "resposta-texto") agendarSync();
      else mudou();
    }
  } catch (_) { /* sem rede: tenta no próximo ciclo */ }
  finally { buscandoEstadoRemoto = false; }
}
function aplicarStatusWhatsApp(dados) {
  if (!dados) return;
  conexaoWa.estadoServidor = dados.estado || conexaoWa.estadoServidor;
  if (dados.numero) conexaoWa.numeroConectado = dados.numero;
  if (dados.codigo) conexaoWa.codigo = String(dados.codigo).toUpperCase();
  if (dados.estado === "conectado") {
    conexaoWa.codigo = "";
    conexaoWa.status = "WhatsApp conectado" +
      (conexaoWa.numeroConectado ? " no número " + conexaoWa.numeroConectado : "") + ".";
  }
}
async function atualizarStatusWhatsApp() {
  if (!endpointWhatsApp()) return;
  try {
    aplicarStatusWhatsApp(await chamarServidorWhatsApp("/whatsapp/status"));
    renderConexoes();
  } catch (_) { /* status é só acompanhamento; o erro aparece ao gerar */ }
}
function acompanharStatusWhatsApp() {
  clearInterval(conexaoWa.timerStatus);
  atualizarStatusWhatsApp();
  conexaoWa.timerStatus = setInterval(() => {
    if ($("tela-conexoes").classList.contains("oculto")) {
      clearInterval(conexaoWa.timerStatus); return;
    }
    atualizarStatusWhatsApp();
  }, 5000);
}

function renderConexoes() {
  const c = window.CANAIS_CONFIG || {};
  const wa = c.whatsapp || {}, ig = c.instagram || {};
  const waConectado = conexaoWa.estadoServidor === "conectado" || wa.estado === "conectado";
  const waNumero = conexaoWa.numeroConectado || wa.numero || "";
  // Não redesenha por cima enquanto a pessoa digita o número.
  if (document.activeElement?.id === "wa-numero") return;
  $("conexoes-lista").innerHTML = `<div class="canais">
    <div class="canal">
      <h3>WhatsApp</h3>
      <div class="conta">${esc(waConectado && waNumero ? waNumero : "Conectar pelo código de pareamento")}</div>
      <span class="estado ${waConectado ? "conectado" : ""}">${esc(waConectado ? "conectado" : conexaoWa.estadoServidor === "aguardando_confirmacao" ? "aguardando você digitar o código" : wa.estado || "não conectado")}</span>
      <p>${esc(wa.detalhe || "")}</p>
      <label for="wa-numero">Número do WhatsApp (com DDD)</label>
      <input id="wa-numero" inputmode="tel" autocomplete="tel"
        placeholder="Ex.: 62 99999-9999" value="${esc(conexaoWa.numero)}">
      <button id="btn-gerar-codigo-wa" class="gerar" ${conexaoWa.gerando || !endpointWhatsApp() ? "disabled" : ""}>
        ${conexaoWa.gerando ? "Gerando..." : "Gerar código"}</button>
      ${conexaoWa.estadoServidor === "conectado" && endpointWhatsApp() ?
        '<button id="btn-desconectar-wa" class="gerar">Desconectar WhatsApp</button>' : ""}
      <div class="codigo-pareamento" aria-live="polite">
        <small>Código de pareamento</small>${esc(conexaoWa.codigo || "--------")}
      </div>
      <div class="conexao-status" aria-live="polite">${esc(conexaoWa.status)}</div>
      <ol class="passos">
        <li>No celular desse número, abra o WhatsApp.</li>
        <li>Toque em <b>Configurações</b> → <b>Aparelhos conectados</b>.</li>
        <li>Toque em <b>Conectar aparelho</b> → <b>Conectar com número de telefone</b>.</li>
        <li>Digite o código mostrado acima. Ele expira em poucos minutos.</li>
      </ol>
    </div>
    <div class="canal">
      <h3>Instagram</h3>
      <div class="conta">${esc(ig.conta || "@comple_vet")}</div>
      <span class="estado ${ig.estado === "conectado" ? "conectado" : ""}">${esc(ig.estado || "aguardando autorização")}</span>
      <p>${esc(ig.detalhe || "")}</p>
      <label for="ig-conta">Conta do Instagram</label>
      <input id="ig-conta" value="${esc(ig.conta || "@comple_vet")}" readonly>
      <button class="gerar" disabled>Aguardando autorização no Meta</button>
      <ol class="passos">
        <li>A conta precisa ser profissional.</li>
        <li>Precisa estar vinculada a uma Página do Facebook.</li>
        <li>A permissão de mensagens precisa ser autorizada no Meta.</li>
      </ol>
    </div>
  </div>`;

  $("wa-numero").addEventListener("input", e => {
    conexaoWa.numero = e.target.value;
    localStorage.setItem("crm-complevet-whatsapp-numero", conexaoWa.numero);
  });
  $("btn-gerar-codigo-wa").onclick = gerarCodigoWhatsApp;
  const btnDesconectar = $("btn-desconectar-wa");
  if (btnDesconectar) btnDesconectar.onclick = async () => {
    try {
      aplicarStatusWhatsApp(await chamarServidorWhatsApp("/whatsapp/desconectar", { method: "POST" }));
      conexaoWa.estadoServidor = "desconectado"; conexaoWa.numeroConectado = "";
      conexaoWa.status = "WhatsApp desconectado. Gere um código para conectar outro número.";
    } catch (e) { conexaoWa.status = "Não foi possível desconectar: " + e.message; }
    renderConexoes();
  };
  if (!conexaoWa.timerStatus) acompanharStatusWhatsApp();
}

async function gerarCodigoWhatsApp() {
  const bruto = ($("wa-numero")?.value || conexaoWa.numero || "").replace(/\D/g, "");
  const numero = bruto.startsWith("55") ? bruto : "55" + bruto;
  if (numero.length < 12 || numero.length > 13) {
    conexaoWa.status = "Confira o número: use DDD + número, por exemplo 62 99999-9999.";
    renderConexoes();
    return;
  }
  conexaoWa.numero = $("wa-numero").value;
  localStorage.setItem("crm-complevet-whatsapp-numero", conexaoWa.numero);
  conexaoWa.codigo = "";
  conexaoWa.gerando = true;
  conexaoWa.status = "Pedindo o código ao servidor...";
  renderConexoes();

  try {
    const dados = await chamarServidorWhatsApp("/whatsapp/codigo", {
      method: "POST", body: JSON.stringify({ numero })
    });
    aplicarStatusWhatsApp(dados);
    if (dados.estado === "conectado" || dados.jaConectado) {
      conexaoWa.status = "Esse WhatsApp já está conectado.";
    } else if (conexaoWa.codigo) {
      conexaoWa.status = "Código gerado. Digite agora no WhatsApp, em Aparelhos conectados. A tela confirma sozinha quando conectar.";
    } else {
      conexaoWa.status = "Pedido enviado ao servidor. Acompanhe o estado nesta tela.";
    }
    acompanharStatusWhatsApp();
  } catch (e) {
    conexaoWa.status = "Não foi possível gerar agora: " + e.message;
  } finally {
    conexaoWa.gerando = false;
    renderConexoes();
  }
}

// ---------- Diálogos ----------
const dlg = $("dlg");
function abrirDlg(html) { dlg.innerHTML = html; dlg.showModal(); }
function opcoes(lista, atual) {
  return lista.map(o => `<option ${o === atual ? "selected" : ""}>${esc(o)}</option>`).join("");
}
function opcoesCursos(atual) {
  const nomes = S.cursos.filter(c => c.ativo !== false).map(c => c.nome);
  if (atual && !nomes.includes(atual)) nomes.unshift(atual);
  return `<option value="">(curso de interesse)</option>` +
    nomes.map(n => `<option ${n === atual ? "selected" : ""}>${esc(n)}</option>`).join("");
}

$("btn-novo-lead").onclick = () => {
  abrirDlg(`<h3>Novo lead</h3>
    <label>Nome</label><input id="f-nome" placeholder="Nome da pessoa">
    <div class="grade2">
      <div><label>Contato</label><input id="f-contato" placeholder="WhatsApp ou @instagram"></div>
      <div><label>Origem</label><select id="f-origem">${opcoes(Core.ORIGENS, "WhatsApp")}</select></div>
      <div><label>Curso de interesse</label><select id="f-curso">${opcoesCursos("")}</select></div>
      <div><label>Responsável</label><input id="f-responsavel" placeholder="Quem atende"></div>
    </div>
    <label>Observações</label><textarea id="f-obs" rows="2"></textarea>
    <label class="check"><input type="checkbox" id="f-consentimento">
      Consentiu em receber contato (LGPD)</label>
    <div class="acoes">
      <button id="f-salvar">Cadastrar lead</button>
      <button class="secundario" onclick="document.getElementById('dlg').close()">Cancelar</button>
    </div>`);
  $("f-salvar").onclick = () => {
    const nome = $("f-nome").value.trim();
    if (!nome) return alert("Informe o nome do lead.");
    S.leads.unshift({
      id: Core.novoId("le"), nome, contato: $("f-contato").value.trim(),
      origem: $("f-origem").value, curso: $("f-curso").value, etapa: "Novo lead",
      responsavel: $("f-responsavel").value.trim(), observacoes: $("f-obs").value.trim(),
      consentimento: $("f-consentimento").checked, optOut: false,
      criadoEm: new Date().toISOString()
    });
    dlg.close(); mudou();
  };
};

function abrirLead(id) {
  const l = S.leads.find(x => x.id === id);
  if (!l) return;
  const msgs = Core.mensagensDoLead(S, id);
  const tarefas = Core.tarefasDoLead(S, id);
  abrirDlg(`<h3>${esc(l.nome)}</h3>
    <div class="grade2">
      <div><label>Nome</label><input id="f-nome" value="${esc(l.nome)}"></div>
      <div><label>Contato</label><input id="f-contato" value="${esc(l.contato)}"></div>
      <div><label>Origem</label><select id="f-origem">${opcoes(Core.ORIGENS, l.origem)}</select></div>
      <div><label>Etapa</label><select id="f-etapa">${opcoes(Core.ETAPAS, Core.etapaValida(l.etapa))}</select></div>
      <div><label>Curso de interesse</label><select id="f-curso">${opcoesCursos(l.curso)}</select></div>
      <div><label>Responsável</label><input id="f-responsavel" value="${esc(l.responsavel)}"></div>
    </div>
    <label>Observações</label><textarea id="f-obs" rows="2">${esc(l.observacoes)}</textarea>
    <label class="check"><input type="checkbox" id="f-consentimento" ${l.consentimento ? "checked" : ""}>
      Consentiu em receber contato (LGPD)</label>
    <label class="check"><input type="checkbox" id="f-optout" ${l.optOut ? "checked" : ""}>
      Pediu para não receber mais mensagens (opt-out)</label>

    <h4>Conversa registrada</h4>
    <div>${msgs.length ? msgs.map(m =>
      `<div class="msg ${m.direcao}"><small>${m.direcao === "entrada" ? esc(l.nome) : esc(m.autor || "Equipe")}
       · ${esc(m.canal)} · ${fmtData(m.em)}</small><br>${esc(m.texto)}</div>`).join("")
      : '<p style="color:var(--muted)">Sem mensagens registradas ainda.</p>'}</div>
    <div class="grade2">
      <div><label>Registrar mensagem</label>
        <select id="f-direcao"><option value="saida">Eu enviei</option>
        <option value="entrada">Lead enviou</option></select></div>
      <div><label>Modelo pronto</label>
        <select id="f-modelo"><option value="">(nenhum)</option>
        ${S.modelos.map(m => `<option value="${esc(m.id)}">${esc(m.titulo)}</option>`).join("")}
        </select></div>
    </div>
    <textarea id="f-mensagem" rows="2"
      placeholder="Texto da mensagem (registro manual; o envio é pelo WhatsApp/Instagram)"></textarea>

    <h4>Tarefas deste lead</h4>
    <div>${tarefas.length ? tarefas.map(t =>
      `<div class="msg">${t.feita ? "✓" : "○"} ${esc(t.titulo)}
       ${t.vencimento ? `<small>vence ${fmtDia(t.vencimento)}</small>` : ""}</div>`).join("")
      : '<p style="color:var(--muted)">Nenhuma tarefa.</p>'}</div>
    <div class="grade2">
      <div><label>Nova tarefa</label><input id="f-tarefa" placeholder="Ex.: retornar contato"></div>
      <div><label>Vencimento</label><input id="f-tarefa-data" type="date"></div>
    </div>

    <div class="acoes">
      <button id="f-salvar">Salvar</button>
      <button class="secundario" onclick="document.getElementById('dlg').close()">Fechar</button>
      <button class="perigo" id="f-excluir">Excluir lead</button>
    </div>`);
  $("f-modelo").onchange = () => {
    const m = S.modelos.find(x => x.id === $("f-modelo").value);
    if (m) $("f-mensagem").value = m.texto.replaceAll("{nome}", l.nome.split(" ")[0]);
  };
  $("f-salvar").onclick = () => {
    l.nome = $("f-nome").value.trim() || l.nome;
    l.contato = $("f-contato").value.trim();
    l.origem = $("f-origem").value;
    l.etapa = $("f-etapa").value;
    l.curso = $("f-curso").value;
    l.responsavel = $("f-responsavel").value.trim();
    l.observacoes = $("f-obs").value.trim();
    l.consentimento = $("f-consentimento").checked;
    l.optOut = $("f-optout").checked;
    const textoMsg = $("f-mensagem").value.trim();
    if (textoMsg) {
      S.conversas.push({
        id: Core.novoId("co"), leadId: l.id, canal: l.origem,
        direcao: $("f-direcao").value,
        autor: $("f-direcao").value === "saida" ? (usuarioAtual?.email || "Equipe") : l.nome,
        texto: textoMsg, em: new Date().toISOString()
      });
    }
    const tituloTarefa = $("f-tarefa").value.trim();
    if (tituloTarefa) {
      S.tarefas.unshift({
        id: Core.novoId("ta"), leadId: l.id, titulo: tituloTarefa, descricao: "",
        vencimento: $("f-tarefa-data").value || "", feita: false, responsavel: l.responsavel
      });
    }
    dlg.close(); mudou();
  };
  $("f-excluir").onclick = () => {
    if (!confirm("Excluir este lead, a conversa e as tarefas dele?")) return;
    Core.excluirLead(S, id);
    dlg.close(); mudou();
  };
}

$("btn-nova-tarefa").onclick = () => {
  abrirDlg(`<h3>Nova tarefa</h3>
    <label>Título</label><input id="f-titulo" placeholder="O que precisa ser feito">
    <div class="grade2">
      <div><label>Lead (opcional)</label><select id="f-lead"><option value="">(nenhum)</option>
        ${S.leads.map(l => `<option value="${esc(l.id)}">${esc(l.nome)}</option>`).join("")}</select></div>
      <div><label>Vencimento</label><input id="f-data" type="date"></div>
      <div><label>Responsável</label><input id="f-responsavel"></div>
    </div>
    <label>Descrição</label><textarea id="f-descricao" rows="2"></textarea>
    <div class="acoes"><button id="f-salvar">Criar tarefa</button>
      <button class="secundario" onclick="document.getElementById('dlg').close()">Cancelar</button></div>`);
  $("f-salvar").onclick = () => {
    const titulo = $("f-titulo").value.trim();
    if (!titulo) return alert("Informe o título da tarefa.");
    S.tarefas.unshift({
      id: Core.novoId("ta"), leadId: $("f-lead").value, titulo,
      descricao: $("f-descricao").value.trim(), vencimento: $("f-data").value || "",
      feita: false, responsavel: $("f-responsavel").value.trim()
    });
    dlg.close(); mudou();
  };
};

$("btn-novo-curso").onclick = () => abrirCurso(null);
function abrirCurso(id) {
  const c = id ? S.cursos.find(x => x.id === id) : null;
  abrirDlg(`<h3>${c ? "Editar curso" : "Novo curso"}</h3>
    <label>Nome</label><input id="f-nome" value="${esc(c?.nome || "")}">
    <div class="grade2">
      <div><label>Modalidade</label><input id="f-modalidade" value="${esc(c?.modalidade || "")}"
        placeholder="Presencial, online..."></div>
      <div><label>Preço (R$)</label><input id="f-preco" inputmode="decimal"
        value="${esc(c?.preco || "")}" placeholder="0,00"></div>
      <div><label>Data de início</label><input id="f-inicio" type="date"
        value="${esc(c?.dataInicio || "")}"></div>
    </div>
    <label>Descrição</label><textarea id="f-descricao" rows="2">${esc(c?.descricao || "")}</textarea>
    <label class="check"><input type="checkbox" id="f-ativo" ${!c || c.ativo !== false ? "checked" : ""}>
      Curso ativo</label>
    <div class="acoes"><button id="f-salvar">Salvar curso</button>
      <button class="secundario" onclick="document.getElementById('dlg').close()">Cancelar</button>
      ${c ? '<button class="perigo" id="f-excluir">Excluir</button>' : ""}</div>`);
  $("f-salvar").onclick = () => {
    const nome = $("f-nome").value.trim();
    if (!nome) return alert("Informe o nome do curso.");
    const dados = {
      nome, modalidade: $("f-modalidade").value.trim(),
      preco: $("f-preco").value.trim(), dataInicio: $("f-inicio").value || "",
      descricao: $("f-descricao").value.trim(), ativo: $("f-ativo").checked
    };
    if (c) Object.assign(c, dados);
    else S.cursos.push({ id: Core.novoId("cu"), ...dados });
    dlg.close(); mudou();
  };
  if (c) $("f-excluir").onclick = () => {
    if (!confirm("Excluir este curso?")) return;
    S.cursos = S.cursos.filter(x => x.id !== c.id);
    dlg.close(); mudou();
  };
}

$("btn-novo-modelo").onclick = () => abrirModelo(null);
function abrirModelo(id) {
  const m = id ? S.modelos.find(x => x.id === id) : null;
  abrirDlg(`<h3>${m ? "Editar modelo" : "Novo modelo de mensagem"}</h3>
    <div class="grade2">
      <div><label>Título</label><input id="f-titulo" value="${esc(m?.titulo || "")}"
        placeholder="Ex.: primeiro contato"></div>
      <div><label>Canal</label><select id="f-canal">${opcoes(Core.ORIGENS, m?.canal || "WhatsApp")}</select></div>
    </div>
    <label>Texto (use {nome} para o primeiro nome do lead)</label>
    <textarea id="f-texto" rows="4">${esc(m?.texto || "")}</textarea>
    <div class="acoes"><button id="f-salvar">Salvar modelo</button>
      <button class="secundario" onclick="document.getElementById('dlg').close()">Cancelar</button>
      ${m ? '<button class="perigo" id="f-excluir">Excluir</button>' : ""}</div>`);
  $("f-salvar").onclick = () => {
    const titulo = $("f-titulo").value.trim();
    if (!titulo) return alert("Informe o título do modelo.");
    const dados = { titulo, canal: $("f-canal").value, texto: $("f-texto").value };
    if (m) Object.assign(m, dados);
    else S.modelos.push({ id: Core.novoId("mo"), ...dados });
    dlg.close(); mudou();
  };
  if (m) $("f-excluir").onclick = () => {
    if (!confirm("Excluir este modelo?")) return;
    S.modelos = S.modelos.filter(x => x.id !== m.id);
    dlg.close(); mudou();
  };
}

// ---------- CSV ----------
$("btn-exportar-csv").onclick = () => {
  const blob = new Blob(["\ufeff" + Core.leadsParaCsv(S)], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "leads-complevet.csv";
  a.click();
  URL.revokeObjectURL(a.href);
};
$("btn-importar-csv").onclick = () => $("arquivo-csv").click();
$("arquivo-csv").addEventListener("change", async e => {
  const arquivo = e.target.files[0];
  e.target.value = "";
  if (!arquivo) return;
  const add = Core.importarLeadsCsv(S, await arquivo.text());
  alert(add ? add + " lead(s) importado(s)." : "Nenhum lead novo no arquivo (duplicados são ignorados).");
  if (add) mudou();
});

// ---------- Início ----------
(async () => {
  if (!supabase.configurado) {
    avisoLogin("Configuração pendente: falta colar a URL do projeto e a chave pública anon do Supabase no config.js.", "erro");
    return;
  }
  try {
    const user = await supabase.usuarioAtual();
    if (user) await aposLogin(user);
  } catch (_) { supabase.guardarSessao(null); }
})();
