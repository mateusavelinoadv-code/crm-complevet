"use strict";
(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.ComplevetCrmCore = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  const ETAPAS = ["Novo lead", "Em atendimento", "Qualificado", "Proposta enviada",
    "Matrícula", "Aluno", "Perdido"];
  const ORIGENS = ["WhatsApp", "Instagram", "Manual", "Outro"];
  const COLECOES = ["leads", "conversas", "tarefas", "cursos", "modelos"];
  const TABELAS = { leads: "leads", conversas: "conversas", tarefas: "tarefas",
    cursos: "cursos", modelos: "modelos" };

  const texto = v => v === null || v === undefined ? "" : String(v);
  const numero = v => {
    if (v === "" || v === null || v === undefined) return null;
    const n = Number(String(v).replace(",", "."));
    return Number.isFinite(n) ? n : null;
  };
  const bool = v => v === true || v === "true" || v === 1;
  const novoId = prefixo => prefixo + "-" + Date.now().toString(36) + "-" +
    Math.random().toString(16).slice(2, 10);

  function estadoInicial() {
    return { leads: [], conversas: [], tarefas: [], cursos: [], modelos: [] };
  }
  function garantirIds(estado) {
    for (const c of COLECOES) {
      if (!Array.isArray(estado[c])) estado[c] = [];
      estado[c].forEach(item => {
        if (!item.id) item.id = novoId(c.slice(0, 2));
        item.id = String(item.id);
      });
    }
    return estado;
  }
  function etapaValida(etapa) {
    return ETAPAS.includes(etapa) ? etapa : "Novo lead";
  }
  function origemValida(origem) {
    return ORIGENS.includes(origem) ? origem : "Manual";
  }

  function estatisticas(estado) {
    const total = estado.leads.length;
    const porEtapa = {};
    for (const e of ETAPAS) porEtapa[e] = estado.leads.filter(l => etapaValida(l.etapa) === e).length;
    const matriculas = porEtapa["Matrícula"] + porEtapa["Aluno"];
    const tarefasPendentes = estado.tarefas.filter(t => !bool(t.feita)).length;
    return { total, porEtapa, matriculas,
      conversao: total ? Math.round(matriculas / total * 100) : 0, tarefasPendentes };
  }

  function mensagensDoLead(estado, leadId) {
    return estado.conversas.filter(m => m.leadId === leadId)
      .sort((a, b) => texto(a.em) < texto(b.em) ? -1 : 1);
  }
  function ultimaMensagem(estado, leadId) {
    const msgs = mensagensDoLead(estado, leadId);
    return msgs.length ? msgs[msgs.length - 1] : null;
  }
  // Caixa de entrada: leads com conversa mais recente primeiro; sem conversa, por criação.
  function caixaDeEntrada(estado) {
    return [...estado.leads].sort((a, b) => {
      const ma = ultimaMensagem(estado, a.id), mb = ultimaMensagem(estado, b.id);
      const ta = ma ? texto(ma.em) : texto(a.criadoEm);
      const tb = mb ? texto(mb.em) : texto(b.criadoEm);
      return ta < tb ? 1 : ta > tb ? -1 : 0;
    });
  }
  function tarefasDoLead(estado, leadId) {
    return estado.tarefas.filter(t => t.leadId === leadId)
      .sort((a, b) => texto(a.vencimento || "9999") < texto(b.vencimento || "9999") ? -1 : 1);
  }
  function moverLead(estado, leadId, etapa) {
    const lead = estado.leads.find(l => l.id === leadId);
    if (!lead) return false;
    lead.etapa = etapaValida(etapa);
    return true;
  }
  function excluirLead(estado, leadId) {
    estado.leads = estado.leads.filter(l => l.id !== leadId);
    estado.conversas = estado.conversas.filter(m => m.leadId !== leadId);
    estado.tarefas = estado.tarefas.filter(t => t.leadId !== leadId);
  }

  // ---- CSV de leads ----
  const CSV_CABECALHO = ["nome", "contato", "origem", "curso", "etapa", "responsavel", "observacoes"];
  function escaparCsv(v) {
    const s = texto(v);
    return /[";\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function leadsParaCsv(estado) {
    const linhas = [CSV_CABECALHO.join(";")];
    for (const l of estado.leads) {
      linhas.push([l.nome, l.contato, l.origem, l.curso, etapaValida(l.etapa),
        l.responsavel, l.observacoes].map(escaparCsv).join(";"));
    }
    return linhas.join("\n");
  }
  function parseCsv(textoCsv) {
    const linhas = [];
    let linha = [], campo = "", aspas = false;
    const s = texto(textoCsv).replace(/\r\n/g, "\n");
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (aspas) {
        if (ch === '"' && s[i + 1] === '"') { campo += '"'; i++; }
        else if (ch === '"') aspas = false;
        else campo += ch;
      } else if (ch === '"') aspas = true;
      else if (ch === ";" || ch === ",") { linha.push(campo); campo = ""; }
      else if (ch === "\n") { linha.push(campo); linhas.push(linha); linha = []; campo = ""; }
      else campo += ch;
    }
    if (campo || linha.length) { linha.push(campo); linhas.push(linha); }
    return linhas.filter(l => l.some(c => texto(c).trim()));
  }
  function importarLeadsCsv(estado, textoCsv) {
    const linhas = parseCsv(textoCsv);
    if (!linhas.length) return 0;
    const cab = linhas[0].map(c => texto(c).trim().toLowerCase());
    const idx = nome => cab.indexOf(nome);
    const existentes = new Set(estado.leads.map(l =>
      (texto(l.nome).trim().toLowerCase() + "|" + texto(l.contato).trim().toLowerCase())));
    let add = 0;
    for (const cols of linhas.slice(1)) {
      const pegar = nome => idx(nome) >= 0 ? texto(cols[idx(nome)]).trim() : "";
      const nome = pegar("nome");
      if (!nome) continue;
      const contato = pegar("contato");
      const chave = nome.toLowerCase() + "|" + contato.toLowerCase();
      if (existentes.has(chave)) continue;
      existentes.add(chave);
      estado.leads.unshift({
        id: novoId("le"), nome, contato,
        origem: origemValida(pegar("origem") || (contato.startsWith("@") ? "Instagram" : "Manual")),
        curso: pegar("curso"), etapa: etapaValida(pegar("etapa")),
        responsavel: pegar("responsavel"), observacoes: pegar("observacoes"),
        consentimento: false, optOut: false, criadoEm: new Date().toISOString()
      });
      add++;
    }
    return add;
  }

  // ---- Mapeamento estado <-> linhas do Supabase ----
  function linhasDoEstado(estado) {
    garantirIds(estado);
    return {
      leads: estado.leads.map(l => ({
        client_id: String(l.id), nome: texto(l.nome), contato: texto(l.contato),
        origem: origemValida(l.origem), curso_interesse: texto(l.curso),
        etapa: etapaValida(l.etapa), responsavel: texto(l.responsavel),
        observacoes: texto(l.observacoes), consentimento: bool(l.consentimento),
        opt_out: bool(l.optOut), criado_em: l.criadoEm || new Date().toISOString()
      })),
      conversas: estado.conversas.map(m => ({
        client_id: String(m.id), lead_client_id: String(m.leadId),
        canal: origemValida(m.canal), direcao: m.direcao === "entrada" ? "entrada" : "saida",
        autor: texto(m.autor), texto: texto(m.texto),
        criado_em: m.em || new Date().toISOString()
      })),
      tarefas: estado.tarefas.map(t => ({
        client_id: String(t.id), lead_client_id: t.leadId ? String(t.leadId) : null,
        titulo: texto(t.titulo), descricao: texto(t.descricao),
        vencimento: t.vencimento || null, feita: bool(t.feita),
        responsavel: texto(t.responsavel)
      })),
      cursos: estado.cursos.map(c => ({
        client_id: String(c.id), nome: texto(c.nome), modalidade: texto(c.modalidade),
        preco: numero(c.preco), data_inicio: c.dataInicio || null,
        ativo: c.ativo === undefined ? true : bool(c.ativo), descricao: texto(c.descricao)
      })),
      modelos: estado.modelos.map(m => ({
        client_id: String(m.id), titulo: texto(m.titulo),
        canal: origemValida(m.canal), texto: texto(m.texto)
      }))
    };
  }
  function estadoDasLinhas(linhas) {
    return garantirIds({
      leads: (linhas.leads || []).map(l => ({
        id: l.client_id, nome: texto(l.nome), contato: texto(l.contato),
        origem: origemValida(l.origem), curso: texto(l.curso_interesse),
        etapa: etapaValida(l.etapa), responsavel: texto(l.responsavel),
        observacoes: texto(l.observacoes), consentimento: bool(l.consentimento),
        optOut: bool(l.opt_out), criadoEm: l.criado_em || l.created_at || ""
      })),
      conversas: (linhas.conversas || []).map(m => ({
        id: m.client_id, leadId: m.lead_client_id, canal: origemValida(m.canal),
        direcao: m.direcao === "entrada" ? "entrada" : "saida",
        autor: texto(m.autor), texto: texto(m.texto), em: m.criado_em || m.created_at || ""
      })),
      tarefas: (linhas.tarefas || []).map(t => ({
        id: t.client_id, leadId: t.lead_client_id || "", titulo: texto(t.titulo),
        descricao: texto(t.descricao), vencimento: t.vencimento || "",
        feita: bool(t.feita), responsavel: texto(t.responsavel)
      })),
      cursos: (linhas.cursos || []).map(c => ({
        id: c.client_id, nome: texto(c.nome), modalidade: texto(c.modalidade),
        preco: c.preco === null || c.preco === undefined ? "" : String(c.preco),
        dataInicio: c.data_inicio || "", ativo: c.ativo !== false, descricao: texto(c.descricao)
      })),
      modelos: (linhas.modelos || []).map(m => ({
        id: m.client_id, titulo: texto(m.titulo), canal: origemValida(m.canal),
        texto: texto(m.texto)
      }))
    });
  }

  class SupabaseClient {
    constructor({ url, anonKey, fetchFn, storage }) {
      this.url = String(url || "").replace(/\/$/, "");
      this.anonKey = String(anonKey || "");
      this.fetchFn = fetchFn || ((...args) => fetch(...args));
      this.storage = storage || null;
      this.session = this.lerSessao();
    }
    get configurado() {
      return /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(this.url) &&
        this.anonKey.length > 30 && !/COLE_|SUA_|PLACEHOLDER/i.test(this.anonKey);
    }
    lerSessao() {
      try {
        const raw = this.storage && this.storage.getItem("complevet-crm-supabase-session");
        return raw ? JSON.parse(raw) : null;
      } catch (_) { return null; }
    }
    guardarSessao(session) {
      this.session = session || null;
      try {
        if (!this.storage) return;
        if (session) this.storage.setItem("complevet-crm-supabase-session", JSON.stringify(session));
        else this.storage.removeItem("complevet-crm-supabase-session");
      } catch (_) {}
    }
    async request(path, options = {}, usarSessao = true) {
      if (!this.configurado) throw new Error("configuração do supabase pendente");
      const headers = { apikey: this.anonKey, "Content-Type": "application/json", ...(options.headers || {}) };
      if (usarSessao && this.session && this.session.access_token) {
        headers.Authorization = "Bearer " + this.session.access_token;
      }
      const resp = await this.fetchFn(this.url + path, { ...options, headers });
      const corpo = await resp.text();
      let dados = null;
      if (corpo) { try { dados = JSON.parse(corpo); } catch (_) { dados = corpo; } }
      if (!resp.ok) {
        const msg = (dados && (dados.msg || dados.message || dados.error_description || dados.error)) ||
          ("erro " + resp.status);
        throw new Error(msg);
      }
      return dados;
    }
    normalizarSessao(dados) {
      if (!dados || !dados.access_token) return null;
      const expiraEm = dados.expires_at || Math.floor(Date.now() / 1000) + Number(dados.expires_in || 3600);
      return { access_token: dados.access_token, refresh_token: dados.refresh_token || null,
        expires_at: expiraEm, user: dados.user || null };
    }
    async cadastrar(email, senha, redirectTo) {
      const qs = redirectTo ? "?redirect_to=" + encodeURIComponent(redirectTo) : "";
      const dados = await this.request("/auth/v1/signup" + qs, {
        method: "POST", body: JSON.stringify({ email, password: senha })
      }, false);
      const sessao = this.normalizarSessao(dados);
      if (sessao) this.guardarSessao(sessao);
      return { sessao, usuario: dados.user || (sessao && sessao.user) || null };
    }
    async entrar(email, senha) {
      const dados = await this.request("/auth/v1/token?grant_type=password", {
        method: "POST", body: JSON.stringify({ email, password: senha })
      }, false);
      const sessao = this.normalizarSessao(dados);
      if (!sessao) throw new Error("login não retornou sessão");
      this.guardarSessao(sessao);
      return sessao;
    }
    async recuperarSenha(email, redirectTo) {
      const qs = redirectTo ? "?redirect_to=" + encodeURIComponent(redirectTo) : "";
      return this.request("/auth/v1/recover" + qs, {
        method: "POST", body: JSON.stringify({ email })
      }, false);
    }
    async renovarSePreciso() {
      if (!this.session) return null;
      const agora = Math.floor(Date.now() / 1000);
      if (this.session.expires_at && this.session.expires_at - agora > 60) return this.session;
      if (!this.session.refresh_token) { this.guardarSessao(null); return null; }
      try {
        const dados = await this.request("/auth/v1/token?grant_type=refresh_token", {
          method: "POST", body: JSON.stringify({ refresh_token: this.session.refresh_token })
        }, false);
        const sessao = this.normalizarSessao(dados);
        this.guardarSessao(sessao);
        return sessao;
      } catch (_) {
        this.guardarSessao(null);
        return null;
      }
    }
    async usuarioAtual() {
      const sessao = await this.renovarSePreciso();
      if (!sessao) return null;
      if (sessao.user && sessao.user.id) return sessao.user;
      const user = await this.request("/auth/v1/user", { method: "GET" });
      sessao.user = user;
      this.guardarSessao(sessao);
      return user;
    }
    async sair() {
      try { if (this.session) await this.request("/auth/v1/logout", { method: "POST" }); }
      finally { this.guardarSessao(null); }
    }
    // Membro ativo da equipe? Sem linha em equipe_membros, o RLS não libera dado nenhum.
    async minhaMembresia(userId) {
      await this.renovarSePreciso();
      const linhas = await this.request(
        "/rest/v1/equipe_membros?select=user_id,email,nome,papel,ativo&user_id=eq." +
        encodeURIComponent(userId), { method: "GET" });
      return Array.isArray(linhas) && linhas.length ? linhas[0] : null;
    }
    async carregarEstado() {
      await this.renovarSePreciso();
      const q = tabela => this.request("/rest/v1/" + tabela + "?select=*", { method: "GET" });
      const [leads, conversas, tarefas, cursos, modelos] = await Promise.all([
        q("leads"), q("conversas"), q("tarefas"), q("cursos"), q("modelos")
      ]);
      // IDs vistos neste carregamento: a sincronização só apaga o que esta sessão
      // conhecia e removeu, nunca o que outro membro da equipe acabou de criar.
      this.conhecidos = { leads, conversas, tarefas, cursos, modelos };
      for (const c of COLECOES) {
        this.conhecidos[c] = new Set((this.conhecidos[c] || []).map(x => x.client_id));
      }
      return estadoDasLinhas({ leads, conversas, tarefas, cursos, modelos });
    }
    async sincronizarEstado(estado) {
      await this.renovarSePreciso();
      const linhas = linhasDoEstado(estado);
      // Ordem importa: leads antes de conversas/tarefas (chave estrangeira por client_id).
      for (const colecao of COLECOES) {
        const tabela = TABELAS[colecao];
        const atuais = linhas[colecao];
        if (atuais.length) {
          await this.request("/rest/v1/" + tabela + "?on_conflict=client_id", {
            method: "POST",
            headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
            body: JSON.stringify(atuais)
          });
        }
        const existentes = await this.request(
          "/rest/v1/" + tabela + "?select=client_id", { method: "GET" });
        const manter = new Set(atuais.map(x => x.client_id));
        const conhecidos = (this.conhecidos && this.conhecidos[colecao]) || new Set();
        const apagar = (existentes || []).map(x => x.client_id)
          .filter(id => !manter.has(id) && conhecidos.has(id));
        this.conhecidos = this.conhecidos || {};
        this.conhecidos[colecao] = new Set([...manter,
          ...(existentes || []).map(x => x.client_id).filter(id => !apagar.includes(id))]);
        if (apagar.length) {
          const lista = apagar.map(id => '"' + String(id).replace(/"/g, '\\"') + '"').join(",");
          await this.request(
            "/rest/v1/" + tabela + "?client_id=in.(" + encodeURIComponent(lista) + ")",
            { method: "DELETE", headers: { Prefer: "return=minimal" } }
          );
        }
      }
      return true;
    }
  }

  return { ETAPAS, ORIGENS, COLECOES, novoId, estadoInicial, garantirIds,
    etapaValida, origemValida, estatisticas, mensagensDoLead, ultimaMensagem,
    caixaDeEntrada, tarefasDoLead, moverLead, excluirLead,
    leadsParaCsv, importarLeadsCsv, linhasDoEstado, estadoDasLinhas, SupabaseClient };
});
