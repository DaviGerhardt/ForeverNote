(function () {
"use strict";

/* =========================================================
   Utilidades
   ========================================================= */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const ic = (n, cls = "") => `<svg class="i ${cls}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const INERT = document.implementation.createHTMLDocument("");
const inertDiv = (html) => { const d = INERT.createElement("div"); if (html != null) d.innerHTML = html; return d; };
const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`;
const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const dayStart = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
function fmtDate(t, withTime) {
  if (!t) return "";
  const d = new Date(t), n = new Date();
  const hm = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const diff = Math.round((dayStart(n) - dayStart(d)) / 864e5);
  if (diff === 0) return withTime === false ? "hoje" : "hoje, " + hm;
  if (diff === 1) return "ontem" + (withTime ? ", " + hm : "");
  if (diff === -1) return "amanhã, " + hm;
  const s = d.toLocaleDateString("pt-BR", { day: "numeric", month: "short", year: d.getFullYear() === n.getFullYear() ? undefined : "numeric" }).replace(".", "");
  return withTime ? s + ", " + hm : s;
}
const PRIO = { 0: "Sem prioridade", 1: "Baixa", 2: "Média", 3: "Alta" };

/* API do app (Electron). No navegador, usa um substituto em memória para testes. */
const api = window.api || (() => {
  const K = "bc-dev";
  const get = () => { try { return JSON.parse(localStorage.getItem(K)) || {}; } catch (e) { return {}; } };
  const put = (d) => { try { localStorage.setItem(K, JSON.stringify(d)); } catch (e) {} };
  return {
    async load() { const d = get(); return { notebooks: d.notebooks || [], notes: Object.values(d.notes || {}), firstRun: !d.notebooks, dataDir: "C:\\Users\\voce\\Documents\\ForeverNote", session: d.session || {}, prefs: d.prefs || {}, platform: "browser" }; },
    async saveNote(n) { const d = get(); d.notes = d.notes || {}; d.notes[n.id] = n; put(d); },
    async deleteNote(id) { const d = get(); if (d.notes) delete d.notes[id]; put(d); },
    async saveNotebooks(l) { const d = get(); d.notebooks = l; put(d); },
    async saveSession(s) { const d = get(); d.session = s; put(d); },
    async savePrefs(p) { const d = get(); d.prefs = p; put(d); },
    async saveImage(dataUrl) { return webSaveImage(dataUrl); },
    async saveAudio(buf) { return URL.createObjectURL(new Blob([buf], { type: "audio/webm" })); },
    async chooseFolder() { return null; }, async openFolder() {}, async openLink(u) { window.open(u, "_blank"); },
    async setFullscreen(on) { try { on ? await document.documentElement.requestFullscreen() : await document.exitFullscreen(); } catch (e) {} return on; },
    async focus() {}, async exportNote() { return false; },
    flush(p) { const d = get(); d.notes = d.notes || {}; (p.notes || []).forEach((n) => (d.notes[n.id] = n)); (p.deleted || []).forEach((id) => delete d.notes[id]); if (p.notebooks) d.notebooks = p.notebooks; if (p.session) d.session = p.session; put(d); },
    async replaceAll(a) { const d = get(); d.notes = {}; (a.notes || []).forEach((n) => (d.notes[n.id] = n)); d.notebooks = a.notebooks || []; put(d); },
    onFullscreen(cb) { document.addEventListener("fullscreenchange", () => cb(!!document.fullscreenElement)); }
  };
})();
const imgSrc = (name) => (/^(data|blob):/.test(name) ? name : "anexo://img/" + name);
const WEB = !window.api;                               // true quando roda no navegador/celular
const ICON = WEB ? "icon.png" : "../build/icon.png";
if (WEB) try { document.documentElement.classList.add("web"); } catch (e) {}

/* ---------- nuvem (Supabase): login + sincronização ---------- */
const SUPA_URL = "https://dltfppkltlbyfrescrrh.supabase.co";
const SUPA_KEY = "sb_publishable_aPoOIFs518bclT_KEwWm_g_6wtmzYFJ";
const SB = (window.supabase && SUPA_URL) ? window.supabase.createClient(SUPA_URL, SUPA_KEY, { auth: { persistSession: true, autoRefreshToken: true, storageKey: "fn-auth" } }) : null;
const CLOUD = { user: null, state: "off", sub: null };  // state: off | syncing | ok | err

/* =========================================================
   Estado
   ========================================================= */
const S = {
  nbs: new Map(), notes: new Map(),
  sel: { type: "all" }, q: "",
  sort: { by: "updated", dir: "desc" }, nbSort: { by: "name", dir: "asc" },
  filter: blankFilter(),
  tabs: [], active: null, hist: [], histPos: -1,
  expanded: false, fullscreen: false, closed: {}, scroll: {},
  prefs: { theme: "system", autocap: true, spell: true, autolink: true, font: "", size: 16, wide: false, zoom: 1, anim: true, micId: "", lang: "pt", afterRec: "ask", hints: true, proofOnline: null, myWords: [], closeToTray: true, minToTray: true, startLogin: false, wpm: 150, templates: [], boardTpls: [], sysUpd: 0, webBase: "" },
  dataDir: "", platform: "", nbUpdated: 0,
  picked: new Set(), pickMode: false, lastPick: null
};
function blankFilter() { return { tags: [], prio: [], stage: [], created: "any", from: "", to: "", fav: false, reminder: false, img: false, link: false }; }
const filterCount = () => { const f = S.filter; return f.tags.length + f.prio.length + (f.stage || []).length + (f.created !== "any" ? 1 : 0) + f.fav + f.reminder + f.img + f.link; };

/* =========================================================
   Estúdio: tempo de fala, etapa do vídeo e modelos prontos
   (carregado antes do app.js; usa as funções dele na hora da chamada)
   ========================================================= */

/* ---------- etapas ---------- */
const STAGES = [
  { k: "ideia", label: "Ideia", c: "#a78bfa" },
  { k: "roteiro", label: "Roteiro", c: "#60a5fa" },
  { k: "gravacao", label: "Gravação", c: "#f87171" },
  { k: "edicao", label: "Edição", c: "#f5b544" },
  { k: "postado", label: "Postado", c: "#34d399" }
];
const stageOf = (k) => STAGES.find((s) => s.k === k) || null;
const stageIdx = (k) => STAGES.findIndex((s) => s.k === k);
const SDOT_OK = `<svg viewBox="0 0 12 12"><path d="M3.2 6.3l1.9 1.9 3.8-4.3"/></svg>`;
const stageDot = (st) => `<i class="sdot${st && st.k === "postado" ? " ok" : ""}">${st && st.k === "postado" ? SDOT_OK : ""}</i>`;
const stagePill = (st, cls = "stage-f") => `<span class="${cls}" style="--sc:${st.c}">${stageDot(st)}${st.label}</span>`;

function setStage(ids, k) {
  const now = Date.now();
  ids.forEach((id) => { const n = S.notes.get(id); if (n && (n.stage || "") !== k) { n.stage = k; n.updated = now; markNote(id); } });
}
function stagePop(anchor, ids, done) {
  ids = ids.filter((id) => S.notes.has(id)); if (!ids.length) return;
  const first = S.notes.get(ids[0]).stage || "";
  let cur = ids.every((id) => (S.notes.get(id).stage || "") === first) ? first : null;
  const track = () => { const i = stageIdx(cur), st = stageOf(cur); return `<div class="stage-track" style="--sc:${st ? st.c : "var(--line)"}">${STAGES.map((s, j) => `<i class="${j <= i ? "on" : ""}" style="--d:${j}"></i>`).join("")}</div>`; };
  const items = () => STAGES.map((s, j) => `<button class="mi stage-mi${s.k === cur ? " active" : ""}" data-stage="${s.k}" style="--sc:${s.c}">${stageDot(s)}<span>${s.label}</span><span class="k">${j + 1}</span>${s.k === cur ? ic("check", "ck") : ""}</button>`).join("");
  const p = popover(anchor, `<div class="pop-h">Etapa do vídeo${ids.length > 1 ? ` · ${plural(ids.length, "nota", "notas")}` : ""}</div><div id="stTrack">${track()}</div><div id="stItems">${items()}</div>
    <hr><button class="mi" data-stage=""${cur === "" ? ' style="color:var(--faint)"' : ""}>${ic("x")}Sem etapa</button>`);
  p.classList.add("stage-pop");
  let busy = false;
  const choose = (k) => {
    if (busy) return; busy = true;
    cur = k; setStage(ids, k);
    const t = $("#stTrack", p); const prev = $$(".stage-track i.on", t).length;
    t.innerHTML = track();
    const segs = $$(".stage-track i", t); const now = stageIdx(k) + 1;
    /* anima só os segmentos que mudaram */
    segs.forEach((s, j) => { if ((j < now) !== (j < prev)) { s.classList.toggle("on", j >= prev); void s.offsetWidth; s.classList.toggle("on", j < now); } else s.style.transition = "none"; });
    $("#stItems", p).innerHTML = items();
    setTimeout(() => { closePop(); done ? done(k) : null; renderAfterStage(); }, k === "postado" ? 560 : 420);
    if (k === "postado") celebrate(anchor);
  };
  p.addEventListener("click", (e) => { const b = e.target.closest("[data-stage]"); if (b) choose(b.dataset.stage); });
  p.addEventListener("keydown", (e) => { if (/^[1-5]$/.test(e.key)) { e.preventDefault(); choose(STAGES[+e.key - 1].k); } });
  p.tabIndex = -1; p.focus({ preventScroll: true });
}
function caretStart(el) { ED.doc.focus({ preventScroll: true }); const r = document.createRange(); r.selectNodeContents(el); r.collapse(true); const sl = getSelection(); sl.removeAllRanges(); sl.addRange(r); saveSel(); }
function renderAfterStage() { if (ED) renderFoot(); renderList(false, true); renderSidebar(); }
/* um brilho discreto quando o vídeo é postado */
function celebrate(anchor) {
  if (document.documentElement.classList.contains("no-anim") || !anchor?.isConnected) return;
  const r = anchor.getBoundingClientRect();
  const box = document.createElement("div"); box.className = "spark-box"; box.style.left = r.left + r.width / 2 + "px"; box.style.top = r.top + r.height / 2 + "px";
  box.innerHTML = Array.from({ length: 10 }, (_, i) => `<i style="--a:${i * 36}deg;--d:${18 + (i % 3) * 7}px"></i>`).join("");
  document.body.appendChild(box); setTimeout(() => box.remove(), 800);
}

/* ---------- tempo estimado de fala ---------- */
const PACES = [[130, "Calmo"], [150, "Normal"], [175, "Acelerado"]];
const paceName = (w) => (PACES.find((p) => p[0] === w) || [0, "Personalizado"])[1];
const BLOCK_SEL = "p,div,li,h1,h2,h3,h4,blockquote,pre,td,th";
function countWords(s) { return (s.replace(/\b(?:https?:\/\/|www\.)\S+/gi, " ").match(/[\p{L}\p{N}][\p{L}\p{N}'’.,-]*/gu) || []).length; }
function speechStats(root, range) {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let all = "", spoken = "", last = null;
  for (let t; (t = w.nextNode());) {
    const el = t.parentElement; if (!el || el.closest(".audio-block,.file-link")) continue;
    let s = t.data;
    if (range) {
      if (!range.intersectsNode(t)) continue;
      const a = t === range.startContainer ? range.startOffset : 0, b = t === range.endContainer ? range.endOffset : s.length;
      s = s.slice(a, b);
    }
    const blk = el.closest(BLOCK_SEL), sep = blk !== last ? " " : ""; last = blk;
    all += sep + s;
    spoken += el.closest("h1,h2,h3") ? " " : sep + s;
  }
  return { words: countWords(all), spoken: countWords(spoken), chars: all.replace(/\s/g, "").length };
}
function fmtSpeech(sec) {
  sec = Math.round(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}
const durOf = (words, wpm) => (words / wpm) * 60;
let wcMode = "";
function updateWordCount() {
  const el = $("#wc"); if (!el || !ED) return;
  const wpm = S.prefs.wpm || 150;
  const sel = getSelection();
  const r = sel.rangeCount && !sel.isCollapsed && inDoc(sel.anchorNode) && inDoc(sel.focusNode) ? sel.getRangeAt(0) : null;
  const st = speechStats(ED.doc, r);
  const mode = r && st.words ? "sel" : "all";
  const time = st.spoken ? `≈ ${fmtSpeech(durOf(st.spoken, wpm))}` : "";
  let main;
  if (mode === "sel") main = `<b>Trecho</b>${time ? `<span class="wc-t">${time}</span><span class="wc-sep">·</span>` : ""}${plural(st.words, "palavra", "palavras")}`;
  else main = time ? `<span class="wc-t">${time}</span>&nbsp;de fala<span class="wc-sep">·</span>${plural(st.words, "palavra", "palavras")}` : plural(st.words, "palavra", "palavras");
  const others = PACES.filter((p) => p[0] !== wpm).map((p) => `<span>${p[1]}</span><b>≈ ${fmtSpeech(durOf(st.spoken, p[0]))}</b>`).join("");
  const tip = `<div class="wc-tip" role="tooltip"><div class="wc-tip-h">${ic("timer")}Tempo estimado de fala${mode === "sel" ? " do trecho" : ""}</div>
    <div class="wc-grid"><span>${paceName(wpm)} · ${wpm} palavras/min</span><b>${st.spoken ? "≈ " + fmtSpeech(durOf(st.spoken, wpm)) : "—"}</b>${st.spoken ? others : ""}</div>
    <div class="wc-foot">${plural(st.words, "palavra", "palavras")} · ${plural(st.chars, "caractere", "caracteres")}<br>Títulos de seção, links e áudios não entram no tempo. Mude o ritmo em Configurações › Editor.</div></div>`;
  const changed = mode !== wcMode; wcMode = mode;
  el.classList.toggle("sel", mode === "sel");
  el.innerHTML = `${ic("timer")}<span class="wc-in${changed ? " swap" : ""}">${main}</span>${tip}`;
}
let wcTimer = 0;
function updateWordCountSoon() { clearTimeout(wcTimer); wcTimer = setTimeout(updateWordCount, 90); }

/* ---------- modelos prontos ---------- */
const ph = (t, tag = "p") => `<${tag} data-ph="${t}"><br></${tag}>`;
const TEMPLATES = [
  { id: "tpl-roteiro", name: "Roteiro de vídeo", desc: "Gancho, introdução, patrocínio, conteúdo e encerramento", icon: "video", stage: "roteiro",
    html: `<div class="callout">${ph("Em uma frase: sobre o que é o vídeo e por que vale assistir")}</div><h2>Gancho · primeiros 15 segundos</h2>${ph("Abra com o momento mais forte e prometa o que o vídeo entrega")}<h2>Introdução</h2>${ph("Contexto rápido e o que vem a seguir")}<h2>Patrocínio</h2>${ph("Texto da publi. Se não tiver, apague esta seção")}<h2>Conteúdo</h2><ul>${ph("Primeiro ponto", "li")}${ph("Segundo ponto", "li")}${ph("Terceiro ponto", "li")}</ul><h2>Chamada para inscrição</h2>${ph("Peça a inscrição num momento natural do vídeo")}<h2>Encerramento</h2>${ph("Resumo em uma frase e convite para o próximo vídeo")}` },
  { id: "tpl-short", name: "Roteiro de Short", desc: "Vídeo curto em três partes, até 60 segundos", icon: "bolt", stage: "roteiro",
    html: `<div class="callout">${ph("A ideia do Short em uma frase")}</div><h2>Gancho · até 3 segundos</h2>${ph("A frase ou imagem que prende logo de cara")}<h2>Desenvolvimento</h2>${ph("Direto ao ponto, um assunto só")}<h2>Final</h2>${ph("Feche em loop com o começo ou chame para o vídeo longo")}` },
  { id: "tpl-ideia", name: "Ideia de vídeo", desc: "Conceito, títulos possíveis e ideia de thumb", icon: "bulb", stage: "ideia",
    html: `<h2>Conceito</h2>${ph("O que acontece no vídeo, em poucas linhas")}<h2>Por que vai performar</h2>${ph("Tendência, dúvida comum, novidade, polêmica…")}<h2>Títulos possíveis</h2><ol>${ph("Título 1", "li")}${ph("Título 2", "li")}${ph("Título 3", "li")}</ol><h2>Ideia de thumb</h2>${ph("Elemento principal, expressão e texto curto")}<h2>Referências</h2><ul>${ph("Links de vídeos parecidos ou clipes", "li")}</ul>` },
  { id: "tpl-upload", name: "Checklist de upload", desc: "Tudo o que conferir antes de publicar", icon: "check-list", stage: "",
    html: `<p>Antes de publicar, confira:</p><ul class="check"><li>Título final escolhido</li><li>Thumbnail pronta</li><li>Descrição com links e créditos</li><li>Tags e palavras-chave</li><li>Capítulos na descrição</li><li>Tela final e cards</li><li>Legendas revisadas</li><li>Comentário fixado</li><li>Horário de publicação definido</li><li>Divulgar nas redes</li></ul>` },
  { id: "tpl-publi", name: "Publi / patrocínio", desc: "Briefing da marca, texto da publi e entregas", icon: "megaphone", stage: "",
    html: `<div class="callout"><p><b>Marca:</b>&nbsp;</p><p><b>Cupom ou link:</b>&nbsp;</p><p><b>Prazo de entrega:</b>&nbsp;</p><p><b>Valor:</b>&nbsp;</p></div><h2>Pontos obrigatórios</h2><ul>${ph("O que a marca pediu para falar", "li")}</ul><h2>O que não falar</h2><ul>${ph("Restrições do briefing", "li")}</ul><h2>Texto da publi</h2>${ph("Escreva do jeito que você fala. O tempo aparece no rodapé")}<h2>Entregas</h2><ul class="check"><li>Enviar roteiro para aprovação</li><li>Roteiro aprovado</li><li>Gravar e enviar prévia</li><li>Publicar</li><li>Enviar métricas para a marca</li></ul>` }
];
const myTemplates = () => (Array.isArray(S.prefs.templates) ? S.prefs.templates : []);
function htmlText(html) {
  const d = document.createElement("div"); d.style.cssText = "position:fixed;left:-9999px;top:0;width:600px;white-space:pre-wrap";
  d.innerHTML = webImgHTML(html); document.body.appendChild(d); const t = d.innerText; d.remove(); return t.replace(/ /g, " ");
}
function noteFromTemplate(t) {
  const extra = { title: t.title || "", html: t.html || "", text: htmlText(t.html || "") };
  if (t.stage) extra.stage = t.stage;
  if (t.nb && S.nbs.has(t.nb)) extra.nb = t.nb;
  if (t.tags && t.tags.length) extra.tags = [...new Set([...(S.sel.type === "tag" ? [S.sel.id] : []), ...t.tags])];
  if (t.prio) extra.prio = t.prio;
  newNote(extra);
}
/* aplica um modelo dentro da nota aberta (pelo comando /modelo) */
function applyTemplate(t) {
  const n = ED && S.notes.get(ED.id); if (!n || n.trashed) return;
  const empty = !(ED.doc.innerText || "").trim() && !ED.doc.querySelector("img,.audio-block,table,hr");
  if (empty) {
    ED.doc.innerHTML = webImgHTML(t.html); hydrateEmbeds(ED.doc); hydrateImgs(ED.doc); ensureTrail(ED.doc);
    mergeTplMeta(n, t);
    onDocChange(); renderFoot();
    const f = ED.doc.querySelector("[data-ph]"); if (f) caretStart(f);
  } else { mergeTplMeta(n, t); exec("insertHTML", t.html); onDocChange(); renderFoot(); }
  ED.doc.querySelectorAll("h2,ul,ol,.callout").forEach((el, i) => el.animate?.([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 320, delay: Math.min(i, 10) * 30, easing: "ease-out", fill: "backwards" }));
  renderSidebar(); renderList();
  toast(`Modelo “${t.name}” aplicado`);
}
/* placeholders dos modelos somem para sempre depois que o bloco recebe texto */
function cleanPlaceholders(doc) {
  doc.querySelectorAll("[data-ph]").forEach((el) => {
    if ((el.textContent || "").trim() || el.querySelector("img,a")) el.removeAttribute("data-ph");
    else { const p = el.previousElementSibling; if (p && p.getAttribute("data-ph") === el.getAttribute("data-ph")) el.removeAttribute("data-ph"); }
  });
}
function tplCard(t, i, mine) {
  const st = stageOf(t.stage);
  const iconHTML = mine ? ic("template") : ic(t.icon);
  return `<div class="tpl" role="button" tabindex="0" data-tpl="${esc(t.id)}" style="--i:${i}">
    <div class="tpl-prev"><div class="tpl-page"><div class="tpl-title">${esc(t.title || "Título")}</div><div class="doc tpl-doc">${t.html}</div></div>${st ? stagePill(st, "stage-f tpl-stage") : ""}</div>
    <div class="tpl-meta"><span class="tpl-ic">${iconHTML}</span><div><b>${esc(t.name)}</b><span>${esc(mine ? (t.desc || "Seu modelo") : t.desc)}</span></div>${mine ? `<button class="ib sm tpl-more" data-tplmenu="${esc(t.id)}" aria-label="Opções do modelo">${ic("more")}</button>` : ""}</div></div>`;
}
function templatePicker(mode = "new", target) {
  const body = () => {
    const mine = myTemplates();
    let i = 0;
    const blank = mode === "new" ? `<div class="tpl tpl-blank" role="button" tabindex="0" data-tpl="blank" style="--i:${i++}"><div class="tpl-prev"><span class="tpl-plus">${ic("plus")}</span></div><div class="tpl-meta"><span class="tpl-ic">${ic("note-add")}</span><div><b>Nota em branco</b><span>Comece do zero</span></div></div></div>` : "";
    return `<div class="tpl-grid">${blank}${TEMPLATES.map((t) => tplCard(t, i++, false)).join("")}</div>
      <div class="tpl-sec">Meus modelos</div>
      ${mine.length ? `<div class="tpl-grid">${mine.map((t) => tplCard(t, i++, true)).join("")}</div>` : `<div class="tpl-empty">${ic("template")}<span>Transforme qualquer nota em modelo: abra a nota e use <b>⋯ › Salvar como modelo</b>.</span></div>`}`;
  };
  const m = modal(`<div class="m-head"><div class="m-ic">${ic("template")}</div><h2>${mode === "new" ? "Criar a partir de modelo" : "Aplicar modelo nesta nota"}</h2><button class="ib" id="tpX" aria-label="Fechar">${ic("x")}</button></div>
    <div class="m-body tpl-body" id="tpBody">${body()}</div>`, { wide: true });
  m.querySelector(".modal").classList.add("tpl-modal");
  const find = (id) => getTpl(id);
  const pick = (id) => {
    m.close();
    if (id === "blank") return newNote();
    const t = find(id); if (!t) return;
    mode === "new" ? noteFromTemplate(t) : target ? applyTemplateTo(target, t) : applyTemplate(t);
  };
  m.addEventListener("click", async (e) => {
    if (e.target.closest("#tpX")) return m.close();
    const mb = e.target.closest("[data-tplmenu]");
    if (mb) {
      e.stopPropagation();
      const t = find(mb.dataset.tplmenu);
      return menu(mb, [
        { icon: "edit", label: "Renomear", run: async () => { const v = await ask({ title: "Renomear modelo", input: "Nome", value: t.name, ok: "Salvar", icon: "template" }); if (v) { t.name = v; savePrefs(); } templatePicker(mode); } },
        { icon: "trash", label: "Excluir modelo", danger: true, run: async () => { const ok = await ask({ title: `Excluir “${t.name}”?`, text: "As notas criadas com este modelo continuam iguais.", ok: "Excluir", danger: true, icon: "trash" }); if (ok) { S.prefs.templates = myTemplates().filter((x) => x.id !== t.id); savePrefs(); toast("Modelo excluído"); } templatePicker(mode); } }
      ], { right: true });
    }
    const c = e.target.closest("[data-tpl]"); if (c) pick(c.dataset.tpl);
  });
  m.addEventListener("keydown", (e) => { const c = e.target.closest?.("[data-tpl]"); if (c && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); pick(c.dataset.tpl); } });
}
async function saveAsTemplate(id = S.active) {
  const n = S.notes.get(id); if (!n) return;
  const v = await ask({ title: "Salvar como modelo", icon: "template", text: "O conteúdo desta nota vira um modelo, com a formatação e a etapa. O título não entra.", input: "Nome do modelo", value: (n.title || "").trim(), ok: "Salvar modelo" });
  const name = (typeof v === "string" ? v : "").trim(); if (!name) return;
  const html = ED && ED.id === n.id ? docHTML() : n.html || "";
  const tid = uid("tp_");
  S.prefs.templates = [...myTemplates(), { id: tid, name, title: "", html, stage: n.stage || "", tags: [...(n.tags || [])], nb: "", desc: "", created: Date.now() }];
  savePrefs(); renderSidebar();
  toast(`Modelo “${name}” salvo`, { label: "Ver modelos", run: () => { TV.sel = tid; setSel({ type: "tpl" }); } });
}

/* =========================================================
   Aba Modelos: galeria, prévia, padrões e edição
   ========================================================= */
const BUILTIN = new Set(TEMPLATES.map((t) => t.id));
const tplCount = () => TEMPLATES.length + myTemplates().length;
/* modelo com os padrões (caderno, etiquetas, etapa) já aplicados */
function getTpl(id) {
  const b = TEMPLATES.find((t) => t.id === id);
  if (b) return { ...b, tags: [], nb: "", ...((S.prefs.tplDefaults || {})[id] || {}), builtin: true };
  const m = myTemplates().find((t) => t.id === id);
  return m ? { tags: [], nb: "", ...m } : null;
}
function setTplDef(id, patch) {
  if (BUILTIN.has(id)) { S.prefs.tplDefaults = S.prefs.tplDefaults || {}; S.prefs.tplDefaults[id] = { ...(S.prefs.tplDefaults[id] || {}), ...patch }; }
  else { const m = myTemplates().find((t) => t.id === id); if (m) Object.assign(m, patch); }
  savePrefs();
}
let TV = { sel: null };
let TPLED = null; // modelo em edição: { id (nota temporária), tpl, prevActive }

function tvCard(t, i) {
  const st = stageOf(t.stage);
  const mine = !t.builtin;
  return `<div class="tpl${TV.sel === t.id ? " on" : ""}" role="button" tabindex="0" data-tv="${esc(t.id)}" style="--i:${i}">
    <div class="tpl-prev"><div class="tpl-page"><div class="tpl-title">Título</div><div class="doc tpl-doc">${t.html}</div></div>${st ? stagePill(st, "stage-f tpl-stage") : ""}</div>
    <div class="tpl-meta"><span class="tpl-ic">${ic(mine ? "template" : t.icon)}</span><div><b>${esc(t.name)}</b><span>${esc(mine ? (t.desc || "Seu modelo") : t.desc)}</span></div></div></div>`;
}
function renderTplView() {
  let v = $("#tplView");
  if (!v) { v = document.createElement("section"); v.id = "tplView"; v.className = "tv"; $("#pane").after(v); }
  const first = !v.dataset.ready; v.dataset.ready = "1";
  if (TV.sel && !getTpl(TV.sel)) TV.sel = null;
  const mine = myTemplates().map((t) => getTpl(t.id));
  let i = 0;
  v.classList.toggle("has-side", !!TV.sel);
  v.innerHTML = `<div class="tv-main">
      <div class="tv-head"><div class="tv-h"><div class="list-title-row"><button class="ib menu-btn" data-act="drawerBtn" aria-label="Mostrar cadernos">${ic("menu")}</button><h1>Modelos</h1><span class="list-count">${tplCount()}</span></div>
        <span class="list-sub">Notas que já nascem com a estrutura pronta</span></div>
        <button class="btn primary" data-tvact="new">${ic("plus")}Novo modelo</button></div>
      <div class="tv-scroll${first ? "" : " still"}">
        <div class="tpl-sec">Prontos</div>
        <div class="tpl-grid">${TEMPLATES.map((t) => tvCard(getTpl(t.id), i++)).join("")}</div>
        <div class="tpl-sec">Meus modelos${mine.length ? ` <span>${mine.length}</span>` : ""}</div>
        <div class="tpl-grid">${mine.map((t) => tvCard(t, i++)).join("")}
          <div class="tpl tpl-blank" role="button" tabindex="0" data-tvact="new" style="--i:${i++}"><div class="tpl-prev"><span class="tpl-plus">${ic("plus")}</span></div><div class="tpl-meta"><span class="tpl-ic">${ic("template")}</span><div><b>Novo modelo</b><span>Monte do zero com o editor</span></div></div></div>
        </div>
      </div>
    </div>
    <aside class="tv-side" id="tvSide">${TV.sel ? tvSideHTML(getTpl(TV.sel)) : ""}</aside>`;
}
function tvSideHTML(t) {
  const mine = !t.builtin, st = stageOf(t.stage);
  const nbs = sortedNbs([...S.nbs.values()]);
  return `<div class="tv-side-in" data-for="${esc(t.id)}">
    <div class="tv-side-head"><span class="tpl-ic">${ic(mine ? "template" : t.icon)}</span><div class="tv-name"><b>${esc(t.name)}</b><span>${mine ? "Seu modelo" : "Modelo pronto"}${st ? " · " + st.label : ""}</span></div>
      ${mine ? `<button class="ib sm" data-tvact="more" aria-label="Mais opções">${ic("more")}</button>` : ""}<button class="ib sm" data-tvact="close" aria-label="Fechar prévia">${ic("x")}</button></div>
    <div class="tv-actions"><button class="btn primary" data-tvact="use">${ic("note-add")}Usar modelo</button>
      ${mine ? `<button class="btn" data-tvact="edit">${ic("edit")}Editar</button>` : `<button class="btn" data-tvact="dup">${ic("dup")}Duplicar e personalizar</button>`}</div>
    <div class="tv-defs"><div class="tv-defs-h">Ao criar a nota</div>
      <label class="tv-row"><span>${ic("book")}Caderno</span><select class="field" data-tvdef="nb"><option value="">Caderno aberto no momento</option>${nbs.map((nb) => `<option value="${esc(nb.id)}"${t.nb === nb.id ? " selected" : ""}>${esc(nb.name)}</option>`).join("")}</select></label>
      <label class="tv-row"><span>${ic("video")}Etapa</span><select class="field" data-tvdef="stage"><option value="">Sem etapa</option>${STAGES.map((s) => `<option value="${s.k}"${t.stage === s.k ? " selected" : ""}>${s.label}</option>`).join("")}</select></label>
      <div class="tv-row tv-tags"><span>${ic("tag")}Etiquetas</span><div class="tv-tagbox">${(t.tags || []).map((g) => `<span class="ttag">${esc(g)}<button data-tvrmtag="${esc(g)}" aria-label="Remover ${esc(g)}">${ic("x")}</button></span>`).join("")}<input id="tvTagIn" list="tvTagList" placeholder="${(t.tags || []).length ? "Mais uma…" : "Adicionar etiqueta"}" autocomplete="off" spellcheck="false"><datalist id="tvTagList">${allTags().map(([g]) => `<option value="${esc(g)}">`).join("")}</datalist></div></div>
    </div>
    <div class="tv-prev"><div class="tv-page"><div class="tpl-title">Título</div><div class="doc tpl-doc">${t.html || '<p data-ph="Modelo vazio. Clique em Editar para montar."><br></p>'}</div></div></div>
  </div>`;
}
function paintTvSide() {
  const v = $("#tplView"); if (!v) return;
  v.classList.toggle("has-side", !!TV.sel);
  $$(".tpl[data-tv]", v).forEach((c) => c.classList.toggle("on", c.dataset.tv === TV.sel));
  const side = $("#tvSide"); if (TV.sel) side.innerHTML = tvSideHTML(getTpl(TV.sel));
}
function tvSelect(id) { TV.sel = TV.sel === id ? null : id; paintTvSide(); }
function newTemplate() {
  const t = { id: uid("tp_"), name: "Novo modelo", title: "", html: "", stage: "", tags: [], nb: "", desc: "", created: Date.now() };
  S.prefs.templates = [...myTemplates(), t]; savePrefs();
  TV.sel = t.id; startTplEdit(t.id, true);
}
function dupTemplate(id) {
  const b = getTpl(id); if (!b) return;
  const t = { id: uid("tp_"), name: b.name + " (cópia)", title: "", html: b.html, stage: b.stage || "", tags: [...(b.tags || [])], nb: b.nb || "", desc: b.desc || "", created: Date.now() };
  S.prefs.templates = [...myTemplates(), t]; savePrefs();
  TV.sel = t.id; startTplEdit(t.id);
  toast("Cópia criada. Agora ela é sua para mudar");
}
async function renameTemplate(id) {
  const t = myTemplates().find((x) => x.id === id); if (!t) return;
  const v = await ask({ title: "Renomear modelo", input: "Nome", value: t.name, ok: "Salvar", icon: "template" });
  if (v) { t.name = v; savePrefs(); renderTplView(); renderSidebar(); }
}
async function deleteTemplate(id) {
  const t = myTemplates().find((x) => x.id === id); if (!t) return;
  if (!(await ask({ title: `Excluir “${t.name}”?`, text: "As notas criadas com este modelo continuam iguais.", ok: "Excluir", danger: true, icon: "trash" }))) return;
  const card = $(`#tplView .tpl[data-tv="${id}"]`);
  const go = () => { S.prefs.templates = myTemplates().filter((x) => x.id !== id); savePrefs(); if (TV.sel === id) TV.sel = null; renderTplView(); renderSidebar(); toast("Modelo excluído"); };
  if (card && !document.documentElement.classList.contains("no-anim")) { card.classList.add("tpl-out"); setTimeout(go, 260); } else go();
}
function useTemplate(id) {
  const t = getTpl(id); if (!t) return;
  endTplEdit(true);
  noteFromTemplate(t);
}

/* editar um modelo no editor de notas (nota temporária que nunca vai para a lista) */
function startTplEdit(id, isNew) {
  const t = myTemplates().find((x) => x.id === id); if (!t) return;
  endTplEdit(true);
  const nid = "tpled_" + t.id;
  const n = { id: nid, tplEdit: t.id, nb: S.nbs.has(t.nb) ? t.nb : defaultNb(), title: isNew ? "" : t.name, html: t.html || "", text: htmlText(t.html || ""), tags: [...(t.tags || [])], prio: t.prio || 0, stage: t.stage || "", reminder: null, reminderDone: false, fav: false, trashed: false, created: t.created || Date.now(), updated: Date.now() };
  S.notes.set(nid, n);
  TPLED = { id: nid, tpl: t.id, prevActive: S.active };
  S.active = nid;
  if (S.sel.type !== "tpl") { S.sel = { type: "tpl" }; renderSidebar(); renderList(); }
  $("#app").classList.add("tpledit");
  renderPane({ focusTitle: isNew });
  if (!isNew) setTimeout(() => ED && ED.doc.focus({ preventScroll: true }), 60);
}
let tplSyncT = 0;
function syncTpl(n) {
  const t = myTemplates().find((x) => x.id === n.tplEdit); if (!t) return;
  t.html = ED && ED.id === n.id ? docHTML() : n.html;
  t.name = (n.title || "").trim() || "Modelo sem nome";
  t.tags = [...(n.tags || [])]; t.stage = n.stage || ""; t.prio = n.prio || 0;
  clearTimeout(tplSyncT); tplSyncT = setTimeout(() => savePrefs(), 400);
}
function endTplEdit(silent) {
  if (!TPLED) return;
  const n = S.notes.get(TPLED.id);
  if (n) syncTpl(n);
  clearTimeout(tplSyncT); savePrefs();
  S.notes.delete(TPLED.id);
  const prev = TPLED.prevActive; TPLED = null;
  S.active = prev && S.notes.has(prev) ? prev : null;
  $("#app").classList.remove("tpledit");
  renderPane(); renderTabs();
  if (S.sel.type === "tpl") renderTplView();
  renderSidebar();
  if (!silent) toast("Modelo salvo");
}

/* ---------- menu do botão direito com submenus ---------- */
let subEl = null, subFor = null, subTimer = 0;
function closeSub() { clearTimeout(subTimer); if (!subEl) return; const s = subEl; subEl = null; subFor?.classList.remove("open"); subFor = null; s.classList.add("closing"); setTimeout(() => s.remove(), 140); }
function openSub(item, spec) {
  if (subFor === item) return;
  closeSub();
  subFor = item; item.classList.add("open");
  const s = document.createElement("div"); s.className = "pop pop-sub";
  s.addEventListener("mousedown", (e) => { if (!e.target.closest("input,textarea,select,label")) e.preventDefault(); });
  document.body.appendChild(s); subEl = s;
  const draw = () => { s.innerHTML = spec.render ? spec.render() : menuItemsHTML(spec.items); };
  draw();
  const place = () => {
    const r = item.getBoundingClientRect(), pr = popEl ? popEl.getBoundingClientRect() : r;
    let left = pr.right + 4;
    if (left + s.offsetWidth > innerWidth - 8) { left = pr.left - s.offsetWidth - 4; s.style.transformOrigin = "top right"; s.classList.add("left"); }
    let top = r.top - 7; if (top + s.offsetHeight > innerHeight - 8) top = Math.max(8, innerHeight - 8 - s.offsetHeight);
    s.style.left = Math.max(8, left) + "px"; s.style.top = top + "px";
  };
  place();
  s.onclick = (e) => {
    if (spec.click) return spec.click(e, { redraw: () => { draw(); }, close: closePop });
    const b = e.target.closest("[data-mi]"); if (!b) return;
    const it = spec.items[+b.dataset.mi]; if (!it || it.disabled) return;
    if (!it.keep) closePop();
    it.run && it.run();
  };
  spec.after && spec.after(s, { redraw: draw, close: closePop });
}
function menuItemsHTML(items) {
  return items.map((it, i) => it === "-" ? "<hr>" : it.h ? `<div class="pop-h">${esc(it.h)}</div>` :
    `<button class="mi${it.danger ? " danger" : ""}${it.sub ? " has-sub" : ""}${it.disabled ? " off" : ""}" data-mi="${i}"${it.style ? ` style="${it.style}"` : ""}>${it.iconHTML || (it.icon ? ic(it.icon) : "")}<span class="mi-l">${it.html || esc(it.label)}</span>${it.hint ? `<span class="k">${esc(it.hint)}</span>` : ""}${it.checked ? ic("check", "ck") : ""}${it.sub ? ic("chev-r", "sub-arrow") : ""}</button>`).join("");
}
function ctxMenu(e, items, cls) {
  const fake = { getBoundingClientRect: () => ({ left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY }) };
  const p = popover(fake, menuItemsHTML(items));
  p.classList.add("ctx-menu"); if (cls) p.classList.add(cls);
  p.addEventListener("mouseover", (ev) => {
    const b = ev.target.closest("[data-mi]"); if (!b) return;
    const it = items[+b.dataset.mi];
    clearTimeout(subTimer);
    if (it && it.sub) subTimer = setTimeout(() => openSub(b, it.sub()), subFor ? 60 : 110);
    else if (subEl) subTimer = setTimeout(closeSub, 160);
  });
  p.onclick = (ev) => {
    const b = ev.target.closest("[data-mi]"); if (!b) return;
    const it = items[+b.dataset.mi]; if (!it || it.disabled) return;
    if (it.sub) { clearTimeout(subTimer); openSub(b, it.sub()); return; }
    if (!it.keep) closePop();
    it.run && it.run();
  };
  return p;
}
/* brilho rápido nos cartões que mudaram */
function bumpCards(ids) {
  requestAnimationFrame(() => ids.forEach((id) => { const c = $(`.card[data-note="${id}"]`); if (c) { c.classList.remove("bump"); void c.offsetWidth; c.classList.add("bump"); } }));
}
function afterCtx(ids) {
  renderList(false, true); renderSidebar();
  if (ED && ids.includes(ED.id)) renderFoot();
  bumpCards(ids);
}
const reminderOpts = () => {
  const at = (d, h, m = 0) => { const x = new Date(); x.setDate(x.getDate() + d); x.setHours(h, m, 0, 0); return x.getTime(); };
  const now = new Date(), o = [];
  if (now.getHours() < 17) o.push(["Hoje às 18:00", at(0, 18)]);
  o.push(["Amanhã às 09:00", at(1, 9)]);
  const mon = (8 - now.getDay()) % 7 || 7; o.push(["Segunda-feira às 09:00", at(mon, 9)]);
  return o;
};
/* lembretes que se repetem */
const REPEAT = { day: "todo dia", work: "dias úteis", week: "toda semana", month: "todo mês" };
const remText = (n) => fmtDate(n.reminder, true) + (REPEAT[n.repeat] ? " · " + REPEAT[n.repeat] : "");
/* próxima vez depois de agora; no mês, dia 31 vira o último dia quando o mês é curto */
function nextReminder(t, rep, day, now = Date.now()) {
  const d = new Date(t); day = day || d.getDate();
  if (!REPEAT[rep]) return t;
  for (let i = 0; i < 40000 && d.getTime() <= now; i++) {
    if (rep === "month") { d.setDate(1); d.setMonth(d.getMonth() + 1); d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); }
    else do d.setDate(d.getDate() + (rep === "week" ? 7 : 1)); while (rep === "work" && (d.getDay() === 0 || d.getDay() === 6));
  }
  return d.getTime();
}
function applyReminder(n, t, rep) { n.reminder = t; n.reminderDone = false; n.repeat = t && REPEAT[rep] ? rep : ""; n.repeatDay = n.repeat === "month" ? new Date(t).getDate() : 0; }
function setReminder(ids, t, rep) {
  ids.forEach((id) => { const n = S.notes.get(id); if (!n) return; applyReminder(n, t, rep); n.updated = Date.now(); markNote(id); });
  afterCtx(ids);
  toast(t ? `Lembrete para ${fmtDate(t, true)}${REPEAT[rep] ? ", " + REPEAT[rep] : ""}${ids.length > 1 ? ` em ${plural(ids.length, "nota", "notas")}` : ""}` : "Lembrete removido");
}
function noteCtx(e, card) {
  const id = card.dataset.note, n = S.notes.get(id); if (!n) return;
  const many = S.picked.has(id) && S.picked.size > 1;
  const ids = many ? [...S.picked].filter((x) => S.notes.has(x)) : [id];
  const notes = ids.map((x) => S.notes.get(x));
  if (n.trashed) {
    if (many) return ctxMenu(e, [{ h: plural(ids.length, "nota", "notas") }, { icon: "restore", label: "Restaurar", run: bulkRestore }, { icon: "trash", label: "Excluir para sempre", danger: true, run: bulkPurge }]);
    return ctxMenu(e, [{ icon: "restore", label: "Restaurar", run: () => restoreNote(id) }, { icon: "trash", label: "Excluir para sempre", danger: true, run: () => purgeNote(id) }]);
  }
  card.classList.add("ctx");
  const same = (f) => notes.every((x) => f(x) === f(notes[0])) ? f(notes[0]) : undefined;
  const prio = same((x) => x.prio || 0), stage = same((x) => x.stage || ""), allFav = notes.every((x) => x.fav);
  const hasRem = notes.some((x) => x.reminder);

  const prioSub = () => ({ items: [{ h: "Prioridade" }, ...[3, 2, 1, 0].map((p) => ({ iconHTML: p ? `<svg class="i" style="color:var(--p${p})"><use href="#i-flag"/></svg>` : ic("flag"), label: PRIO[p], checked: prio === p, run: () => { ids.forEach((x) => { const m = S.notes.get(x); if ((m.prio || 0) !== p) { m.prio = p; m.updated = Date.now(); markNote(x); } }); afterCtx(ids); } }))] });
  const stageSub = () => ({ items: [{ h: "Etapa do vídeo" }, ...STAGES.map((s, j) => ({ iconHTML: `<span class="mi-dot" style="--sc:${s.c}">${stageDot(s)}</span>`, label: s.label, hint: String(j + 1), checked: stage === s.k, run: () => { setStage(ids, s.k); afterCtx(ids); if (s.k === "postado") celebrate(card); } })), "-", { icon: "x", label: "Sem etapa", run: () => { setStage(ids, ""); afterCtx(ids); } }] });
  const tagSub = () => ({
    render: () => {
      const tags = allTags();
      return `<div class="pop-h">Etiquetas${many ? ` · ${plural(ids.length, "nota", "notas")}` : ""}</div>
        <div class="tagsub">${tags.length ? tags.map(([g]) => { const c = notes.filter((x) => (x.tags || []).includes(g)).length; return `<button class="mi tg-mi" data-tg="${esc(g)}"><span class="cbx${c === notes.length ? " on" : c ? " some" : ""}">${ic("check")}</span><span class="mi-l">${esc(g)}</span></button>`; }).join("") : `<div class="tg-empty">Nenhuma etiqueta ainda</div>`}</div>
        <hr><label class="tg-new">${ic("plus")}<input id="tgNew" placeholder="Nova etiqueta…" autocomplete="off" spellcheck="false"></label>`;
    },
    click: (ev, ctl) => {
      const b = ev.target.closest("[data-tg]"); if (!b) return;
      const g = b.dataset.tg, all = notes.every((x) => (x.tags || []).includes(g));
      notes.forEach((x) => { x.tags = x.tags || []; if (all) x.tags = x.tags.filter((y) => y !== g); else if (!x.tags.includes(g)) x.tags.push(g); x.updated = Date.now(); markNote(x.id); });
      const cb = b.querySelector(".cbx"); cb.classList.toggle("on", !all); cb.classList.remove("some");
      afterCtx(ids);
    },
    after: (s, ctl) => {
      s.addEventListener("keydown", (ev) => {
        if (ev.target.id !== "tgNew" || ev.key !== "Enter") return;
        ev.preventDefault();
        const g = ev.target.value.replace(/^#/, "").trim().slice(0, 40); if (!g) return;
        notes.forEach((x) => { x.tags = x.tags || []; if (!x.tags.some((y) => y.toLowerCase() === g.toLowerCase())) { x.tags.push(g); x.updated = Date.now(); markNote(x.id); } });
        afterCtx(ids); ctl.redraw();
        const inp = $("#tgNew", s); inp && inp.focus();
        const row = s.querySelector(`[data-tg="${CSS.escape(g)}"]`); row?.classList.add("fresh"); row?.scrollIntoView({ block: "nearest" });
      });
    }
  });
  const remSub = () => ({ items: [{ h: "Lembrete" }, ...reminderOpts().map(([l, t]) => ({ icon: "clock", label: l, run: () => setReminder(ids, t) })), "-",
    { icon: "calendar", label: "Escolher data e hora…", run: () => reminderPop(card, ids) },
    ...(hasRem ? [{ icon: "x", label: many ? "Remover lembretes" : "Remover lembrete", danger: true, run: () => setReminder(ids, null) }] : [])] });
  const tplSub = () => ({ items: [{ h: "Modelo" }, { icon: "template", label: "Aplicar modelo…", run: () => templatePicker("apply", id) }, { icon: "edit", label: "Salvar como modelo…", run: () => saveAsTemplate(id) }] });
  const moveSub = () => ({ items: [{ h: many ? `Mover ${plural(ids.length, "nota", "notas")}` : "Mover para o caderno" }, ...sortedNbs([...S.nbs.values()]).map((nb) => ({ icon: "book", label: nb.name, checked: !many && nb.id === n.nb, run: () => (many ? bulkMove(nb.id) : moveNote(id, nb.id)) })), "-", { icon: "plus", label: "Novo caderno…", run: async () => { const nb = await newNotebook(true); if (nb) many ? bulkMove(nb.id) : moveNote(id, nb.id); } }] });

  const items = [
    ...(many ? [{ h: plural(ids.length, "nota selecionada", "notas selecionadas") }] : [{ icon: "open", label: "Abrir em nova aba", run: () => openNote(id, { newTab: true }) }]),
    { icon: "star", label: allFav ? "Tirar das favoritas" : "Favoritar", run: () => { notes.forEach((x) => { x.fav = !allFav; markNote(x.id); }); afterCtx(ids); if (S.active && ids.includes(S.active)) renderPane({ keepScroll: $("#edScroll")?.scrollTop }); } },
    "-",
    { icon: "flag", label: "Prioridade", sub: prioSub },
    { icon: "video", label: "Etapa", sub: stageSub },
    { icon: "tag", label: "Etiquetas", sub: tagSub },
    { icon: "bell", label: "Lembrete", sub: remSub },
    ...(many ? [] : [{ icon: "template", label: "Modelo", sub: tplSub }]),
    "-",
    { icon: "book", label: "Mover para", sub: moveSub },
    ...(many ? [] : [{ icon: "dup", label: "Duplicar", run: () => duplicateNote(id) }]),
    "-",
    { icon: "trash", label: "Mover para a lixeira", danger: true, run: () => (many ? bulkTrash() : trashNote(id)) }
  ];
  const p = ctxMenu(e, items);
  new MutationObserver((_, o) => { if (!p.isConnected) { card.classList.remove("ctx"); o.disconnect(); } }).observe(document.body, { childList: true });
}
/* aplica um modelo numa nota qualquer: vazia recebe o modelo inteiro, com texto recebe no final */
function applyTemplateTo(id, t) {
  const n = S.notes.get(id); if (!n || n.trashed) return;
  if (ED && ED.id === id) {
    const empty = !(ED.doc.innerText || "").trim() && !ED.doc.querySelector("img,.audio-block,table,hr");
    if (empty) return applyTemplate(t);
    ED.doc.insertAdjacentHTML("beforeend", t.html);
    mergeTplMeta(n, t); onDocChange(); renderFoot(); renderList(); renderSidebar();
    $("#edScroll")?.scrollTo({ top: 1e6, behavior: "smooth" });
    return toast(`Modelo “${t.name}” adicionado no final da nota`);
  }
  const empty = !(n.text || "").trim() && !/<img|audio-block/.test(n.html || "");
  n.html = empty ? t.html : (n.html || "") + t.html;
  n.text = htmlText(n.html); mergeTplMeta(n, t); n.updated = Date.now(); markNote(id);
  afterCtx([id]);
  toast(empty ? `Modelo “${t.name}” aplicado` : `Modelo “${t.name}” adicionado no final`, { label: "Abrir", run: () => openNote(id) });
}
function mergeTplMeta(n, t) {
  if (t.stage && !n.stage) n.stage = t.stage;
  if (t.tags && t.tags.length) n.tags = [...new Set([...(n.tags || []), ...t.tags])];
}

/* =========================================================
   Nuvem: autenticação e sincronização (Supabase)
   ========================================================= */
async function cloudInit() {
  if (!SB) return;
  try {
    const { data } = await SB.auth.getSession();
    CLOUD.user = data && data.session ? data.session.user : null;
    sendCloudCreds(data && data.session);
    SB.auth.onAuthStateChange((_ev, session) => {
      sendCloudCreds(session);
      const had = !!CLOUD.user; CLOUD.user = session ? session.user : null;
      if (CLOUD.user && !had) cloudOnLogin();
      else if (!CLOUD.user && had) cloudOnLogout();
      refreshSyncUI();
    });
    if (CLOUD.user) cloudOnLogin();
    /* ao voltar pro app, busca as novidades na hora (sem esperar o poll) */
    document.addEventListener("visibilitychange", () => { if (!document.hidden && CLOUD.user) { cloudFlushPending(); cloudPullChanges(); } });
    addEventListener("focus", () => { if (CLOUD.user) { cloudFlushPending(); cloudPullChanges(); } });
    addEventListener("online", () => { if (CLOUD.user) { cloudFlushPending(); cloudPullChanges(); imgSyncSoon(600); setTimeout(retryMissingImgs, 1500); } });
  } catch (e) { console.warn("cloudInit", e); }
  refreshSyncUI();
}
async function cloudSignUp(email, pass) { return SB.auth.signUp({ email: (email || "").trim(), password: pass }); }
async function cloudSignIn(email, pass) { return SB.auth.signInWithPassword({ email: (email || "").trim(), password: pass }); }
async function cloudSignOut() { try { if (CLOUD.sub) { SB.removeChannel(CLOUD.sub); CLOUD.sub = null; } await SB.auth.signOut(); } catch (e) {} }
function cloudOnLogout() { CLOUD.state = "off"; cloudStopPoll(); if (CLOUD.sub) { try { SB.removeChannel(CLOUD.sub); } catch (e) {} CLOUD.sub = null; } refreshSyncUI(); }

/* Edições simultâneas: BASE guarda, por nota, a última versão que este aparelho e a nuvem tinham em comum.
   Se os dois lados mudaram desde então, a versão que seria apagada vira uma cópia ao lado da nota. */
const BASE = { key: "", map: {}, own: new Set(), t: 0 };
function baseLoad() {
  BASE.key = "fn-base-" + CLOUD.user.id;
  try { BASE.map = JSON.parse(localStorage.getItem(BASE.key)) || {}; } catch (e) { BASE.map = {}; }
}
function baseSet(id, u) {
  if (!BASE.key || BASE.map[id] === u) return;
  if (u) BASE.map[id] = u; else delete BASE.map[id];
  clearTimeout(BASE.t); BASE.t = setTimeout(baseSave, 300);
}
function baseSave() { clearTimeout(BASE.t); if (BASE.key) try { localStorage.setItem(BASE.key, JSON.stringify(BASE.map)); } catch (e) {} }
addEventListener("beforeunload", baseSave);
addEventListener("pagehide", baseSave);
/* o banco devolve os campos em outra ordem: compara sem depender dela */
function stable(v) {
  if (Array.isArray(v)) return "[" + v.map(stable).join(",") + "]";
  if (v && typeof v === "object") return "{" + Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => JSON.stringify(k) + ":" + stable(v[k])).join(",") + "}";
  return JSON.stringify(v === undefined ? null : v);
}
const sameContent = (a, b) => (a.title || "") === (b.title || "") && (a.html || "") === (b.html || "") && stable(a.board || null) === stable(b.board || null) && stable(a.boards || {}) === stable(b.boards || {});
const isEmptyNote = (n) => !(n.title || "").trim() && !(n.text || "").trim() && !/<img|mb-embed/.test(n.html || "") && !n.board;
/* a versão da nuvem r mudou desde a última vez que os dois lados estavam iguais? */
const remoteMoved = (r) => !!BASE.map[r.id] && (r.updated || 0) > BASE.map[r.id] && !BASE.own.has(r.id + ":" + r.updated);
const localMoved = (n) => !!BASE.map[n.id] && (n.updated || 0) > BASE.map[n.id];
function keepOther(v, id) {
  if (!v || v.trashed || v.tplEdit || isEmptyNote(v)) return;
  const now = Date.now(), copies = [...S.notes.values()].filter((n) => n.conflictOf === id);
  if (copies.some((c) => sameContent({ ...c, title: v.title }, v))) return;
  const when = v.updated || now, c = JSON.parse(JSON.stringify(v));
  Object.assign(c, { title: (v.title || "Sem título") + " (outra versão, " + fmtDate(when, true) + ")", tags: [...(v.tags || [])], reminder: null, reminderDone: false, repeat: "", updated: now, conflictOf: id, conflictAt: now });
  delete c.share;
  /* os dois aparelhos escrevendo ao mesmo tempo: se a versão nova contém todo o texto da cópia recente, atualiza a cópia em vez de criar várias */
  const recent = copies.find((x) => !x.trashed && x.updated === x.conflictAt && now - x.created < 6e5 && S.active !== x.id && (v.text || "").includes((x.text || "").trim()) && (v.html || "").length >= (x.html || "").length && stable(x.boards || {}) === stable(v.boards || {}) && stable(x.board || null) === stable(v.board || null));
  c.id = recent ? recent.id : uid("nt_"); c.created = recent ? recent.created : now;
  S.notes.set(c.id, c); markNote(c.id); afterRemote();
  if (!recent) toast("Esta nota foi editada em dois aparelhos. Guardei as duas versões.", { label: "Ver a outra", run: () => openNote(c.id) });
}
/* antes de enviar: se a nuvem mudou no meio-tempo, guarda a versão que se perderia. Devolve o que ainda deve ser enviado. */
async function checkBeforePush(notes) {
  const known = notes.filter((n) => BASE.map[n.id]), moved = new Map();
  for (let i = 0; i < known.length; i += 80) {
    const { data, error } = await SB.from("notes").select("id,updated").in("id", known.slice(i, i + 80).map((n) => n.id));
    if (error) throw error;
    const ids = (data || []).filter(remoteMoved).map((r) => r.id); if (!ids.length) continue;
    const full = await SB.from("notes").select("id,data,updated,deleted").in("id", ids);
    if (full.error) throw full.error;
    (full.data || []).forEach((r) => { if (!r.deleted) moved.set(r.id, r); });
  }
  return notes.filter((n) => {
    if (S.notes.get(n.id) !== n) return false;
    const r = moved.get(n.id); if (!r) return true;
    const same = sameContent(r.data, n), open = ED && ED.id === n.id && editorBusy();
    if ((r.updated || 0) > (n.updated || 0) && !open) { applyRemoteNote(r); afterRemote(); return false; }
    if (!same) keepOther(r.data, n.id);
    if ((r.updated || 0) >= (n.updated || 0)) n.updated = r.updated + 1;
    baseSet(n.id, r.updated);
    return true;
  });
}

async function cloudOnLogin() {
  if (!SB || !CLOUD.user) return;
  baseLoad();
  CLOUD.state = "syncing"; refreshSyncUI();
  try {
    const [notesRes, nbRes] = await Promise.all([
      SB.from("notes").select("id,data,updated,deleted"),
      SB.from("notebooks").select("list,updated").maybeSingle()
    ]);
    if (notesRes.error) throw notesRes.error;
    const all = notesRes.data || [], rnb = nbRes.data;
    const sysRow = all.find((r) => r.id === SYS_ID), rnotes = all.filter((r) => r.id !== SYS_ID);
    if (sysRow) applySysRow(sysRow);
    const remote = new Map(rnotes.map((r) => [r.id, r]));
    rnotes.forEach((r) => {
      const loc = S.notes.get(r.id);
      if (!loc || (r.updated || 0) > (loc.updated || 0)) {
        if (r.deleted) S.notes.delete(r.id);
        else {
          if (loc && localMoved(loc) && remoteMoved(r) && !sameContent(loc, r.data)) keepOther(loc, r.id);
          const n = { ...r.data, id: r.id }; n.tags = n.tags || []; S.notes.set(r.id, n);
        }
        baseSet(r.id, r.deleted ? 0 : r.updated);
      } else if (!r.deleted && r.updated === loc.updated) {
        baseSet(r.id, r.updated);
        /* o lembrete repetido já tocou em outro aparelho */
        if (loc.repeat && r.data.repeat === loc.repeat && (r.data.reminder || 0) > (loc.reminder || 0)) loc.reminder = r.data.reminder;
      }
    });
    const localNbUpd = S.nbUpdated || 0;
    if (rnb && Array.isArray(rnb.list) && (rnb.updated || 0) > localNbUpd) { S.nbs = new Map(rnb.list.map((nb) => [nb.id, nb])); S.nbUpdated = rnb.updated; }
    const push = [];
    S.notes.forEach((n) => { const r = remote.get(n.id); if (!r || (n.updated || 0) > (r.updated || 0)) push.push(n); });
    if (push.length) await cloudPushNotes(push);
    if (!rnb || localNbUpd >= (rnb.updated || 0)) await cloudPushNotebooks();
    if (WEB && /^https:$/.test(location.protocol) && S.prefs.webBase !== shareBase()) S.prefs.webBase = shareBase();
    const sysLocal = S.prefs.sysUpd || 0, sysRemote = sysRow ? sysRow.updated || 0 : 0;
    if (sysLocal > sysRemote || (WEB && sysRow && (sysRow.data || {}).webBase !== S.prefs.webBase) || (!sysRow && ((S.prefs.boardTpls || []).length || S.prefs.webBase))) sysPush();
    let maxU = 0; all.forEach((r) => { if ((r.updated || 0) > maxU) maxU = r.updated; });
    CLOUD.lastPull = Math.max(maxU, rnb ? (rnb.updated || 0) : 0);
    if (CLOUD.pend) CLOUD.pend.clear(); if (CLOUD.pendDel) CLOUD.pendDel.clear(); CLOUD.pendNb = false;
    saveLocalAll(); renderAll(true); cloudSubscribe(); cloudStartPoll();
    imgSyncSoon(1500); setTimeout(retryMissingImgs, 2500);
    CLOUD.state = "ok";
  } catch (e) { console.warn("cloudOnLogin", e); CLOUD.state = "err"; }
  refreshSyncUI();
}
/* busca incremental: só o que mudou desde a última vez (barato) */
async function cloudPullChanges() {
  if (!SB || !CLOUD.user || navigator.onLine === false) return;
  try {
    const since = Math.max(0, (CLOUD.lastPull || 0) - 10000);
    const [nr, br] = await Promise.all([
      SB.from("notes").select("id,data,updated,deleted").gt("updated", since),
      SB.from("notebooks").select("list,updated").gt("updated", (S.nbUpdated || 0)).maybeSingle()
    ]);
    if (nr.error) return;
    let changed = applyHeld(), maxU = CLOUD.lastPull || 0;
    (nr.data || []).forEach((r) => {
      if ((r.updated || 0) > maxU) maxU = r.updated;
      if (applyRemoteNote(r)) changed = true;
    });
    CLOUD.lastPull = maxU;
    if (br.data && Array.isArray(br.data.list) && (br.data.updated || 0) > (S.nbUpdated || 0)) { S.nbs = new Map(br.data.list.map((nb) => [nb.id, nb])); S.nbUpdated = br.data.updated; changed = true; }
    if (changed) afterRemote();
  } catch (e) {}
}
let pollTimer = null;
function cloudStartPoll() { cloudStopPoll(); pollTimer = setInterval(() => { if (!document.hidden && CLOUD.user) { if (cloudHasPending()) cloudFlushPending(); cloudPullChanges(); } }, 4000); }
function cloudStopPoll() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }
async function cloudPushNotes(notes) {
  if (!SB || !CLOUD.user || !notes.length) return;
  notes = await checkBeforePush(notes); if (!notes.length) return;
  const rows = notes.map((n) => ({ id: n.id, user_id: CLOUD.user.id, data: JSON.parse(JSON.stringify(n)), updated: n.updated || Date.now(), deleted: false }));
  if (BASE.own.size > 2000) BASE.own.clear();
  rows.forEach((r) => BASE.own.add(r.id + ":" + r.updated));
  const { error } = await SB.from("notes").upsert(rows, { onConflict: "user_id,id" });
  if (error) throw error;
  rows.forEach((r) => baseSet(r.id, r.updated));
}
async function cloudDeleteNotes(ids) {
  if (!SB || !CLOUD.user || !ids.length) return;
  const rows = ids.map((id) => ({ id, user_id: CLOUD.user.id, data: {}, updated: Date.now(), deleted: true }));
  await SB.from("notes").upsert(rows, { onConflict: "user_id,id" });
  try { await SB.from("shares").delete().in("note_id", ids); } catch (e) {}
}
async function cloudPushNotebooks() {
  if (!SB || !CLOUD.user) return;
  S.nbUpdated = Date.now();
  const { error } = await SB.from("notebooks").upsert({ user_id: CLOUD.user.id, list: [...S.nbs.values()], updated: S.nbUpdated }, { onConflict: "user_id" });
  if (error) throw error;
}
function cloudMarkPending(ids, dels, nb) {
  CLOUD.pend = CLOUD.pend || new Set(); CLOUD.pendDel = CLOUD.pendDel || new Set();
  (ids || []).forEach((i) => CLOUD.pend.add(i));
  (dels || []).forEach((i) => { CLOUD.pendDel.add(i); CLOUD.pend.delete(i); });
  if (nb) CLOUD.pendNb = true;
}
function cloudHasPending() { return !!((CLOUD.pend && CLOUD.pend.size) || (CLOUD.pendDel && CLOUD.pendDel.size) || CLOUD.pendNb); }
function cloudSync(ids, dels, nb) {
  if (!SB || !CLOUD.user) return;
  (async () => {
    try {
      if (navigator.onLine === false) throw new Error("offline");
      CLOUD.state = "syncing"; refreshSyncUI();
      const notes = ids.map((id) => S.notes.get(id)).filter(Boolean);
      if (notes.length) { await cloudPushNotes(notes); notes.forEach((n) => { if (n.share && n.share.id) shareRefreshSoon(n.id); }); }
      if (dels && dels.length) await cloudDeleteNotes(dels);
      if (nb) await cloudPushNotebooks();
      CLOUD.state = "ok";
    } catch (e) { console.warn("cloudSync", e); cloudMarkPending(ids, dels, nb); CLOUD.state = "err"; }
    refreshSyncUI();
  })();
}
/* reenvia o que ficou pendente (ex.: editado offline) quando a internet volta */
async function cloudFlushPending() {
  if (!SB || !CLOUD.user || !cloudHasPending() || navigator.onLine === false) return;
  const ids = [...(CLOUD.pend || [])], dels = [...(CLOUD.pendDel || [])], nb = CLOUD.pendNb;
  try {
    CLOUD.state = "syncing"; refreshSyncUI();
    const notes = ids.map((id) => S.notes.get(id)).filter(Boolean);
    if (notes.length) { await cloudPushNotes(notes); notes.forEach((n) => { if (n.share && n.share.id) shareRefreshSoon(n.id); }); }
    if (dels.length) await cloudDeleteNotes(dels);
    if (nb) await cloudPushNotebooks();
    if (CLOUD.pend) CLOUD.pend.clear(); if (CLOUD.pendDel) CLOUD.pendDel.clear(); CLOUD.pendNb = false;
    CLOUD.state = "ok";
  } catch (e) { console.warn("cloudFlushPending", e); CLOUD.state = "err"; }
  refreshSyncUI();
}
async function cloudSubscribe() {
  if (!SB || !CLOUD.user || CLOUD.sub) return;
  try { const { data } = await SB.auth.getSession(); if (data && data.session && SB.realtime && SB.realtime.setAuth) SB.realtime.setAuth(data.session.access_token); } catch (e) {}
  CLOUD.sub = SB.channel("fn-sync")
    .on("postgres_changes", { event: "*", schema: "public", table: "notes" }, (p) => {
      const r = p.new && p.new.id ? p.new : p.old; if (!r || !r.id) return;
      if ((r.updated || 0) > (CLOUD.lastPull || 0)) CLOUD.lastPull = r.updated;
      const rr = p.eventType === "DELETE" ? { id: r.id, deleted: true, updated: r.updated || Date.now() } : r;
      if (applyRemoteNote(rr)) afterRemote();
    })
    .on("postgres_changes", { event: "*", schema: "public", table: "notebooks" }, (p) => {
      const r = p.new; if (!r || !Array.isArray(r.list)) return;
      if ((r.updated || 0) > (S.nbUpdated || 0)) { S.nbs = new Map(r.list.map((nb) => [nb.id, nb])); S.nbUpdated = r.updated; afterRemote(); }
    })
    .subscribe();
}
/* aplica uma nota vinda da nuvem; devolve true se mudou algo. Nunca atropela a nota que você está digitando. */
let pendingOpenChanged = false, lastTyped = 0;
["input", "keydown", "compositionstart", "paste"].forEach((ev) => document.addEventListener(ev, () => { lastTyped = Date.now(); }, true));
/* mudanças que chegaram enquanto você digitava: entram assim que você parar */
const HELD = new Map();
function applyHeld() {
  let changed = false;
  [...HELD.values()].forEach((r) => { HELD.delete(r.id); if (applyRemoteNote(r)) changed = true; });
  return changed;
}
function editorBusy() {
  try {
    if (!ED) return false;
    if (dirty.has(ED.id)) return true;
    if (Date.now() - lastTyped > 5000) return false;
    const a = document.activeElement;
    return !!(a && ((ED.doc && ED.doc.contains(a)) || a === $("#title")));
  } catch (e) { return false; }
}
function applyRemoteNote(r) {
  if (!r || !r.id) return false;
  if (r.id === SYS_ID) return applySysRow(r);
  const boardOpen = typeof mbActive === "function" && mbActive() && BRD.id === r.id;
  const isOpen = (ED && ED.id === r.id) || boardOpen;
  const loc = S.notes.get(r.id), hold = () => { const h = HELD.get(r.id); if (!r.deleted && r.data && !BASE.own.has(r.id + ":" + r.updated) && (!h || h.updated < r.updated)) HELD.set(r.id, r); return false; };
  if (ED && ED.id === r.id && editorBusy()) return hold();
  if (boardOpen && boardBusy(r.id)) return hold();
  if (r.deleted) { baseSet(r.id, 0); if (loc) { S.notes.delete(r.id); if (isOpen) pendingOpenChanged = true; return true; } return false; }
  if (loc && r.updated === loc.updated) baseSet(r.id, r.updated);
  if (!loc || (r.updated || 0) > (loc.updated || 0)) {
    if (loc && localMoved(loc) && remoteMoved(r) && !sameContent(loc, r.data)) keepOther(loc, r.id);
    baseSet(r.id, r.updated);
    const n = { ...r.data, id: r.id }; n.tags = n.tags || []; S.notes.set(r.id, n); if (isOpen) pendingOpenChanged = true; if (boardOpen) BRD.remote = true; return true; }
  return false;
}
let afterRemoteT = 0;
function afterRemote() {
  clearTimeout(afterRemoteT);
  afterRemoteT = setTimeout(() => {
    saveLocalAll();
    const oc = pendingOpenChanged; pendingOpenChanged = false;
    if (BRD && BRD.remote) { BRD.remote = false; mbRemoteStep(); }
    if (BRD && BRD.bid && oc) { if (!mbBoard()) { closeBoardSheet(); toast("Este moodboard foi removido em outro aparelho"); } else { syncBoard({ quiet: true }); updUndoBtns(); showCtx(); } }
    if (ED && !S.notes.has(ED.id)) { const i = S.tabs.indexOf(ED.id); if (i >= 0) S.tabs.splice(i, 1); S.active = S.tabs.find((t) => S.notes.has(t)) || null; renderTabs(); renderPane(); }
    else if (oc && ED) {
      const typing = ED.doc && ED.doc.contains(document.activeElement);
      renderPane({ keepScroll: $("#edScroll") ? $("#edScroll").scrollTop : 0 });
      if (typing && ED && ED.doc) try { ED.doc.focus({ preventScroll: true }); } catch (e) {}
    }
    else if (oc && BRD && S.active === BRD.id) { const st = $("#mbStage"), sl = st ? [st.scrollLeft, st.scrollTop] : null; if (S.notes.has(BRD.id)) renderPane(); else { const i = S.tabs.indexOf(BRD.id); if (i >= 0) S.tabs.splice(i, 1); S.active = S.tabs.find((t) => S.notes.has(t)) || null; renderTabs(); renderPane(); } const st2 = $("#mbStage"); if (st2 && sl) { st2.scrollLeft = sl[0]; st2.scrollTop = sl[1]; } }
    renderSidebar(); renderList(false, true);
    if (WEB) retryMissingImgs();
  }, 150);
}
function saveLocalAll() {
  try {
    if (api.replaceAll) api.replaceAll({ notes: [...S.notes.values()], notebooks: [...S.nbs.values()] });
    else if (api.flush) api.flush({ notes: [...S.notes.values()], deleted: [], notebooks: [...S.nbs.values()], session: sessionData() });
  } catch (e) {}
}
function refreshSyncUI() { const c = $("#syncCard"); if (c) c.outerHTML = syncCardHTML(); }
function syncCardHTML() {
  if (!SB) return `<div class="set-card pad" id="syncCard"><b>Sincronização</b><p class="sync-p">Indisponível nesta versão.</p></div>`;
  const u = CLOUD.user;
  const st = { off: "", syncing: "sincronizando…", ok: "tudo sincronizado", err: "erro ao sincronizar — tentando de novo" }[CLOUD.state] || "";
  if (u) return `<div class="set-card pad" id="syncCard"><div class="sync-row"><span class="sync-dot ${CLOUD.state}"></span><div class="sync-info"><b>Sincronização ligada</b><span>Conta: ${esc(u.email || "você")}${st ? " · " + st : ""}</span></div><button class="btn" id="syncOut">Sair</button></div></div>`;
  return `<div class="set-card pad" id="syncCard"><b>Sincronizar entre aparelhos</b><p class="sync-p">Entre com uma conta e suas notas aparecem no PC e no celular, sempre iguais. Cada conta tem suas próprias notas, separadas.</p><button class="btn primary" id="syncIn">${ic("restore")}Entrar / Criar conta</button></div>`;
}
function cloudErrMsg(e) {
  const m = (e && e.message || "").toLowerCase();
  if (m.includes("invalid login")) return "E-mail ou senha incorretos.";
  if (m.includes("already registered") || m.includes("already been registered")) return "Esse e-mail já tem conta. Tente entrar.";
  if (m.includes("password") && m.includes("6")) return "A senha precisa de pelo menos 6 caracteres.";
  if (m.includes("confirm")) return "Confirme seu e-mail (ou peça para desligar a confirmação).";
  if (m.includes("network") || m.includes("fetch")) return "Sem conexão com a nuvem agora. Tente de novo.";
  return "Não consegui agora. Tente de novo.";
}
async function doAuth(mode, email, pass) {
  try {
    const r = mode === "in" ? await cloudSignIn(email, pass) : await cloudSignUp(email, pass);
    if (r.error) return { error: cloudErrMsg(r.error) };
    if (mode === "up" && r.data && !r.data.session) return { needConfirm: true };
    return { ok: true };
  } catch (e) { return { error: cloudErrMsg(e) }; }
}
function authFormHTML(p) {
  return `<form class="auth-form" id="${p}F" novalidate>
    <label class="lg-l">E-mail<input class="field" type="email" id="${p}E" autocomplete="email" inputmode="email" required placeholder="voce@email.com"></label>
    <label class="lg-l">Senha<div class="pw-wrap"><input class="field" type="password" id="${p}P" autocomplete="current-password" minlength="6" required placeholder="mínimo 6 caracteres"><button type="button" class="pw-eye" data-eye="${p}P" aria-label="Mostrar senha">${ic("eye")}</button></div></label>
    <div id="${p}Msg" class="lg-msg" hidden></div>
    <button class="btn primary" type="submit" id="${p}Go">Entrar</button>
    <button type="button" class="lg-switch" id="${p}Sw">Não tem conta? Criar uma</button>
  </form>`;
}
function wireAuthForm(root, p, onSuccess, startMode) {
  let mode = "in";
  const g = (s) => $("#" + p + s, root);
  const setMode = (mm) => {
    mode = mm;
    g("Go").textContent = mode === "in" ? "Entrar" : "Criar conta";
    g("Sw").textContent = mode === "in" ? "Não tem conta? Criar uma" : "Já tem conta? Entrar";
    g("P").setAttribute("autocomplete", mode === "in" ? "current-password" : "new-password");
    const h = root.querySelector("[data-authtitle]"); if (h) h.textContent = mode === "in" ? "Entrar" : "Criar conta";
  };
  root.addEventListener("click", (e) => {
    const b = e.target.closest("[data-eye]"); if (!b) return;
    const inp = $("#" + b.dataset.eye, root); if (!inp) return;
    const show = inp.type === "password"; inp.type = show ? "text" : "password";
    b.innerHTML = ic(show ? "eye-off" : "eye"); b.setAttribute("aria-label", show ? "Esconder senha" : "Mostrar senha");
  });
  g("Sw").onclick = () => { g("Msg").hidden = true; setMode(mode === "in" ? "up" : "in"); g("E").focus(); };
  g("F").onsubmit = async (e) => {
    e.preventDefault();
    const email = g("E").value.trim(), pass = g("P").value;
    const msg = g("Msg"); msg.hidden = true; msg.className = "lg-msg";
    if (!email || pass.length < 6) { msg.hidden = false; msg.textContent = "Preencha o e-mail e uma senha de 6+ letras."; return; }
    const btn = g("Go"); btn.disabled = true; const old = btn.textContent; btn.textContent = "Aguarde…";
    const r = await doAuth(mode, email, pass);
    if (r.ok) { onSuccess(); return; }
    btn.disabled = false; btn.textContent = old;
    msg.hidden = false;
    if (r.needConfirm) { msg.className = "lg-msg ok"; msg.textContent = "Conta criada! Agora é só entrar."; setMode("in"); }
    else msg.textContent = r.error;
  };
  if (startMode) setMode(startMode);
}
function loginModal() {
  if (!SB) return;
  const m = modal(`<div class="m-head"><div class="m-ic">${ic("restore")}</div><h2 data-authtitle>Entrar</h2><button class="ib" id="lgX" aria-label="Fechar">${ic("x")}</button></div>
    <div class="m-body lg-body"><p class="sync-p">Use o mesmo e-mail e senha no PC e no celular pra sincronizar.</p>${authFormHTML("lg")}</div>`);
  $("#lgX", m).onclick = () => m.close();
  wireAuthForm(m, "lg", () => { m.close(); toast("Sincronização ligada ✨"); });
  setTimeout(() => $("#lgE", m) && $("#lgE", m).focus(), 60);
}
function welcomeScreen() {
  if (!SB || $("#welcome")) return;
  const w = document.createElement("div");
  w.id = "welcome"; w.className = "welcome";
  w.innerHTML = `<div class="welcome-card">
      <div class="welcome-logo"><img src="${ICON}" alt=""></div>
      <h1 data-authtitle>Criar conta</h1>
      <p class="welcome-sub">Bem-vindo ao ForeverNote! Crie sua conta pra suas notas, roteiros e tarefas ficarem iguais no PC e no celular.</p>
      ${authFormHTML("wl")}
      <button type="button" class="welcome-skip" id="wlSkip">Usar sem conta por enquanto</button>
    </div>`;
  document.body.appendChild(w);
  const done = () => { try { localStorage.setItem("fn-welcomed", "1"); } catch (e) {} w.classList.add("out"); setTimeout(() => w.remove(), 360); };
  wireAuthForm(w, "wl", () => { done(); toast("Sincronização ligada ✨"); }, "up");
  $("#wlSkip", w).onclick = done;
  requestAnimationFrame(() => w.classList.add("show"));
  setTimeout(() => { const e = $("#wlE", w); if (e && !matchMedia("(max-width:640px)").matches) e.focus(); }, 450);
}
function maybeWelcome() {
  if (!SB || CLOUD.user) return;
  let seen = true; try { seen = localStorage.getItem("fn-welcomed") === "1"; } catch (e) {}
  if (!seen) welcomeScreen();
}

/* =========================================================
   Salvamento automático
   ========================================================= */
const dirty = new Set(), deleted = new Set();
let saveTimer = null, nbDirty = false, saving = 0;
function setSave(state) {
  const dot = $("#saveDot"), txt = $("#saveText");
  dot.className = "save-dot" + (state === "busy" ? " busy" : state === "err" ? " err" : "");
  txt.textContent = state === "busy" ? "Salvando…" : state === "err" ? "Erro ao salvar" : "Tudo salvo";
  const pill = $("#edStatus");
  if (pill) pill.innerHTML = state === "busy" ? "Salvando…" : state === "err" ? "Erro ao salvar" : ic("check") + "Salvo";
}
function markNote(id) { const n = S.notes.get(id); if (n && n.tplEdit) { syncTpl(n); return; } dirty.add(id); queueSave(); }
function markNotebooks() { nbDirty = true; S.nbUpdated = Date.now(); queueSave(); }
function queueSave() { setSave("busy"); clearTimeout(saveTimer); saveTimer = setTimeout(flushSave, 450); }
async function flushSave() {
  const ids = [...dirty]; dirty.clear();
  const dels = [...deleted]; deleted.clear();
  const nb = nbDirty; nbDirty = false;
  saving++;
  try {
    await Promise.all([
      ...ids.map((id) => { const n = S.notes.get(id); return n ? api.saveNote(n) : null; }),
      ...dels.map((id) => api.deleteNote(id)),
      nb ? api.saveNotebooks([...S.nbs.values()]) : null
    ]);
    saving--; if (!dirty.size && !saving) setSave("ok");
    cloudSync(ids, dels, nb);
  } catch (e) {
    saving--; console.error(e); ids.forEach((id) => dirty.add(id)); if (nb) nbDirty = true; setSave("err");
    clearTimeout(saveTimer); saveTimer = setTimeout(flushSave, 3000);
  }
}
function sessionData() {
  return { tabs: S.tabs, active: S.active, sel: S.sel, sort: S.sort, nbSort: S.nbSort, filter: S.filter, expanded: S.expanded, closed: S.closed, scroll: S.scroll };
}
const saveSession = debounce(() => api.saveSession(sessionData()), 700);
const savePrefs = () => api.savePrefs(S.prefs);
window.addEventListener("beforeunload", () => {
  if (S.restoring) return;
  if (TPLED) { const n = S.notes.get(TPLED.id); if (n) syncTpl(n); savePrefs(); }
  rememberScroll();
  api.flush({ notes: [...dirty].map((id) => S.notes.get(id)).filter(Boolean), deleted: [...deleted], notebooks: nbDirty ? [...S.nbs.values()] : null, session: sessionData() });
});

/* =========================================================
   Consultas
   ========================================================= */
const live = () => [...S.notes.values()].filter((n) => !n.trashed && !n.tplEdit);
const nbName = (id) => S.nbs.get(id)?.name || "Sem caderno";
const titleOf = (n) => (n.title || "").trim() || "Sem título";
function allTags() {
  const m = new Map();
  live().forEach((n) => (n.tags || []).forEach((t) => m.set(t, (m.get(t) || 0) + 1)));
  return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], "pt-BR"));
}
function nbUpdated(id) { let u = S.nbs.get(id)?.created || 0; S.notes.forEach((n) => { if (n.nb === id && !n.trashed && n.updated > u) u = n.updated; }); return u; }
function sortedNbs(list) {
  const { by, dir } = S.nbSort, k = dir === "asc" ? 1 : -1;
  return list.sort((a, b) => by === "name" ? k * a.name.localeCompare(b.name, "pt-BR") : by === "created" ? k * ((a.created || 0) - (b.created || 0)) : k * (nbUpdated(a.id) - nbUpdated(b.id)));
}
function inScope(n) {
  const s = S.sel;
  if (n.tplEdit) return false;
  if (s.type === "trash") return !!n.trashed;
  if (n.trashed) return false;
  if (S.q) return true;
  if (s.type === "nb") return n.nb === s.id;
  if (s.type === "stack") return (S.nbs.get(n.nb)?.stack || "") === s.id;
  if (s.type === "fav") return !!n.fav;
  if (s.type === "tag") return (n.tags || []).includes(s.id);
  if (s.type === "rem") return !!n.reminder;
  if (s.type === "stage") return (n.stage || "") === s.id;
  return true;
}
function passFilter(n) {
  const f = S.filter;
  if (f.tags.length && !f.tags.every((t) => (n.tags || []).includes(t))) return false;
  if (f.prio.length && !f.prio.includes(n.prio || 0)) return false;
  if (f.stage && f.stage.length && !f.stage.includes(n.stage || "")) return false;
  if (f.fav && !n.fav) return false;
  if (f.reminder && !n.reminder) return false;
  if (f.img && !/<img/i.test(n.html || "")) return false;
  if (f.link && !/<a\s/i.test(n.html || "")) return false;
  if (f.created !== "any") {
    const now = Date.now(), c = n.created || 0;
    if (f.created === "today" && c < dayStart(new Date())) return false;
    if (f.created === "7" && c < now - 7 * 864e5) return false;
    if (f.created === "30" && c < now - 30 * 864e5) return false;
    if (f.created === "custom") {
      if (f.from && c < new Date(f.from + "T00:00").getTime()) return false;
      if (f.to && c > new Date(f.to + "T23:59:59").getTime()) return false;
    }
  }
  return true;
}
function matchQ(n) {
  if (!S.q) return true;
  const words = norm(S.q).split(/\s+/).filter(Boolean);
  const hay = norm([n.title, n.text, (n.tags || []).join(" "), nbName(n.nb)].join("\n"));
  return words.every((w) => hay.includes(w));
}
const ordOf = (n) => (typeof n.order === "number" ? n.order : -(n.created || 0));
function visibleNotes() {
  const arr = [...S.notes.values()].filter((n) => inScope(n) && passFilter(n) && matchQ(n));
  const { by, dir } = S.sel.type === "rem" && !S.q ? { by: "reminder", dir: "asc" } : S.sort;
  const k = dir === "asc" ? 1 : -1;
  const f = {
    title: (a, b) => titleOf(a).localeCompare(titleOf(b), "pt-BR", { numeric: true }),
    created: (a, b) => (a.created || 0) - (b.created || 0),
    updated: (a, b) => (a.updated || 0) - (b.updated || 0),
    priority: (a, b) => (a.prio || 0) - (b.prio || 0) || (a.updated || 0) - (b.updated || 0),
    manual: (a, b) => ordOf(a) - ordOf(b),
    reminder: (a, b) => (a.reminder || 0) - (b.reminder || 0)
  }[by];
  return arr.sort((a, b) => k * f(a, b));
}
function hl(text) {
  if (!S.q) return esc(text);
  const words = norm(S.q).split(/\s+/).filter(Boolean);
  const n = norm(text);
  const marks = [];
  words.forEach((w) => { let i = n.indexOf(w); while (i >= 0) { marks.push([i, i + w.length]); i = n.indexOf(w, i + w.length); } });
  if (!marks.length) return esc(text);
  marks.sort((a, b) => a[0] - b[0]);
  let out = "", p = 0;
  marks.forEach(([a, b]) => { if (a < p) return; out += esc(text.slice(p, a)) + "<mark>" + esc(text.slice(a, b)) + "</mark>"; p = b; });
  return out + esc(text.slice(p));
}
function snippet(n) {
  if (n.kind === "moodboard") { const c = boardCount(n); const ts = (n.board && n.board.items || []).filter((i) => i.type === "text" && i.text).map((i) => i.text).join(" · "); return "Moodboard" + (c ? " · " + plural(c, "foto", "fotos") : "") + (ts ? " · " + ts : ""); }
  const b = (n.text || "").replace(/\s+/g, " ").trim();
  if (S.q) { const w = norm(S.q).split(/\s+/)[0]; const i = norm(b).indexOf(w); if (i > 50) return "…" + b.slice(i - 36, i + 140); }
  return b.slice(0, 180);
}
const firstImg = (n) => { if (n.kind === "moodboard") return boardThumb(n); const m = /<img[^>]+src="([^"]+)"/i.exec(n.html || ""); return m ? m[1] : null; };

/* =========================================================
   Barra lateral
   ========================================================= */
const sideLast = { h: "", dom: "" };
function renderSidebar() {
  const L = live(), s = S.sel;
  const cnt = {}; L.forEach((n) => (cnt[n.nb] = (cnt[n.nb] || 0) + 1));
  const on = (t, id) => (!S.q && s.type === t && (id === undefined || s.id === id) ? " on" : "");
  const rems = L.filter((n) => n.reminder).length;
  const trashN = [...S.notes.values()].filter((n) => n.trashed).length;
  let h = `
    <button class="nv${on("all")}" data-sel="all">${ic("notes")}<span class="lbl">Todas as notas</span><span class="cnt">${L.length}</span></button>
    <button class="nv${on("fav")}" data-sel="fav">${ic("star")}<span class="lbl">Favoritas</span><span class="cnt">${L.filter((n) => n.fav).length || ""}</span></button>
    <button class="nv${on("rem")}" data-sel="rem">${ic("bell")}<span class="lbl">Lembretes</span><span class="cnt">${rems || ""}</span></button>
    <button class="nv${on("tpl")}" data-sel="tpl">${ic("template")}<span class="lbl">Modelos</span><span class="cnt">${tplCount()}</span></button>`;

  /* cadernos */
  const closedNb = S.closed["sec-nb"];
  h += `<div class="sec${closedNb ? " closed" : ""}"><button class="tg" data-sec="sec-nb">${ic("chev-d")}Cadernos</button><button class="ib" id="secNewNb" title="Novo caderno" aria-label="Novo caderno">${ic("plus")}</button></div>`;
  h += `<div class="sec-body"${closedNb ? " hidden" : ""}>`;
  const nbs = sortedNbs([...S.nbs.values()]);
  const stacks = {}, loose = [];
  nbs.forEach((nb) => (nb.stack ? (stacks[nb.stack] = stacks[nb.stack] || []).push(nb) : loose.push(nb)));
  const row = (nb) => `<div class="nv${on("nb", nb.id)}" role="button" tabindex="0" data-sel="nb" data-id="${nb.id}" data-drop="${nb.id}">${ic("book")}<span class="lbl">${esc(nb.name)}</span><span class="cnt">${cnt[nb.id] || 0}</span><button class="more" data-nbmenu="${nb.id}" aria-label="Opções do caderno">${ic("more")}</button></div>`;
  Object.keys(stacks).sort((a, b) => a.localeCompare(b, "pt-BR")).forEach((st) => {
    const c = S.closed["st-" + st];
    const total = stacks[st].reduce((a, nb) => a + (cnt[nb.id] || 0), 0);
    h += `<button class="stack-h${c ? " closed" : ""}${on("stack", st) ? " on" : ""}" data-stack="${esc(st)}">${ic("chev-d", "chev")}${ic("stack")}<span class="lbl">${esc(st)}</span><span class="cnt">${total}</span></button>
      <div class="stack-b"${c ? " hidden" : ""}>${stacks[st].map(row).join("")}</div>`;
  });
  h += loose.map(row).join("");
  if (!nbs.length) h += `<div class="side-empty">Nenhum caderno ainda.</div>`;
  h += `</div>`;

  /* etiquetas */
  const tags = allTags();
  const closedTg = S.closed["sec-tag"];
  h += `<div class="sec${closedTg ? " closed" : ""}"><button class="tg" data-sec="sec-tag">${ic("chev-d")}Etiquetas</button></div>`;
  h += `<div class="sec-body"${closedTg ? " hidden" : ""}>`;
  h += tags.length ? tags.map(([t, c]) => `<div class="nv${on("tag", t)}" role="button" tabindex="0" data-sel="tag" data-id="${esc(t)}">${ic("tag")}<span class="lbl">${esc(t)}</span><span class="cnt">${c}</span><button class="more" data-tagmenu="${esc(t)}" aria-label="Opções da etiqueta">${ic("more")}</button></div>`).join("")
    : `<div class="side-empty">Adicione etiquetas no rodapé de uma nota.</div>`;
  h += `</div>`;

  /* etapas do vídeo */
  const scnt = {}; L.forEach((n) => n.stage && (scnt[n.stage] = (scnt[n.stage] || 0) + 1));
  if (Object.keys(scnt).length || s.type === "stage") {
    const closedSt = S.closed["sec-stage"];
    h += `<div class="sec${closedSt ? " closed" : ""}"><button class="tg" data-sec="sec-stage">${ic("chev-d")}Etapas</button></div>`;
    h += `<div class="sec-body"${closedSt ? " hidden" : ""}>` + STAGES.map((st) => `<div class="nv nv-stage${on("stage", st.k)}${scnt[st.k] ? "" : " zero"}" role="button" tabindex="0" data-sel="stage" data-id="${st.k}" data-drop="stage:${st.k}" style="--sc:${st.c}">${stageDot(st)}<span class="lbl">${st.label}</span><span class="cnt">${scnt[st.k] || ""}</span></div>`).join("") + `</div>`;
  }

  h += `<div class="sec"><span class="tg" style="cursor:default">Outros</span></div>
    <button class="nv${on("trash")}" data-sel="trash" data-drop="trash">${ic("trash")}<span class="lbl">Lixeira</span><span class="cnt">${trashN || ""}</span></button>`;
  /* enquanto você digita isto roda a cada pausa: se nada mudou, não mexe na tela; se mudou, só anima o que abriu agora */
  const nav = $("#sideNav");
  if (h === sideLast.h && nav.innerHTML === sideLast.dom) return;
  const open = () => [...nav.querySelectorAll(".sec-body:not([hidden]),.stack-b:not([hidden])")].map((b) => { const p = b.previousElementSibling, t = p.querySelector("[data-sec]"); return [t ? t.dataset.sec : "st-" + p.dataset.stack, b]; });
  const selKey = () => { const r = nav.querySelector(".nv.on"); return r ? r.dataset.sel + "|" + (r.dataset.id || "") : ""; };
  const was = new Set(open().map((x) => x[0])), sel = selKey();
  nav.innerHTML = h;
  open().forEach(([k, b]) => { if (was.has(k)) b.classList.add("still"); });
  if (sel && sel === selKey()) nav.querySelector(".nv.on").classList.add("still");
  sideLast.h = h; sideLast.dom = nav.innerHTML;
}

/* =========================================================
   Lista de notas
   ========================================================= */
let lastScopeKey = "", lastEmpty = "";
function scopeTitle() {
  const s = S.sel;
  if (S.q) return "Resultados";
  return { all: "Notas", fav: "Favoritas", rem: "Lembretes", trash: "Lixeira" }[s.type] || (s.type === "nb" ? nbName(s.id) : s.type === "tag" ? "#" + s.id : s.type === "stage" ? (stageOf(s.id)?.label || "Etapa") : s.type === "tpl" ? "Modelos" : s.id);
}
function renderList(animate, noAnim) {
  const tm = S.sel.type === "tpl" && !S.q;
  $("#app").classList.toggle("tplmode", tm);
  if (tm) { renderTplView(); return; }
  const arr = visibleNotes();
  $("#listTitle").textContent = scopeTitle();
  $("#listCount").textContent = arr.length;
  const sortLbl = { updated: "Atualizadas", created: "Criadas", title: "Título", priority: "Prioridade", manual: "Ordem manual" }[S.sort.by];
  const s = S.sel;
  $("#listSub").textContent = S.q ? `Pesquisando “${S.q}” em todos os cadernos` : s.type === "nb" && S.nbs.get(s.id)?.stack ? `Pilha ${S.nbs.get(s.id).stack} · ${sortLbl}` : s.type === "rem" ? "Por data do lembrete" : `Ordenado por: ${sortLbl.toLowerCase()}`;
  $("#listNew").hidden = s.type === "trash";
  const fc = filterCount(); const b = $("#filterBadge"); b.hidden = !fc; b.textContent = fc;
  $("#listFilter").classList.toggle("on", fc > 0);
  renderChips();

  const box = $("#notes");
  const key = JSON.stringify([S.sel, S.q, S.filter, S.sort]);
  const anim = !noAnim && (animate || key !== lastScopeKey); lastScopeKey = key;
  if (!arr.length) {
    let e;
    if (S.q) e = ["search", "Nada encontrado", `Nenhuma nota corresponde a “${esc(S.q)}”.`];
    else if (fc) e = ["filter", "Nenhuma nota com esses filtros", `<button class="btn" data-act="clearfilters">Limpar filtros</button>`];
    else if (s.type === "trash") e = ["trash", "A lixeira está vazia", `Notas excluídas ficam aqui até você apagar de vez.${api.backupList ? `<br><button class="restore-link" data-act="restoremodal" style="margin-top:10px">${ic("restore")}Recuperar notas excluídas</button>` : ""}`];
    else if (s.type === "fav") e = ["star", "Nenhuma favorita", "Clique na estrela de uma nota para ela aparecer aqui."];
    else if (s.type === "stage") e = ["video", `Nenhuma nota em ${stageOf(s.id)?.label || "etapa"}`, "Mude a etapa no rodapé de uma nota ou arraste uma nota até aqui."];
    else if (s.type === "rem") e = ["bell", "Nenhum lembrete", "Use o sino no rodapé de uma nota para criar um lembrete."];
    else e = ["note-add", "Nenhuma nota aqui", `<button class="btn primary" data-act="new">${ic("plus")}Nova nota</button>`];
    /* digitar numa nota chama isto a cada pausa: não recria (nem anima de novo) o mesmo aviso */
    const he = `<div class="empty"><div class="em-ic">${ic(e[0])}</div><b>${e[1]}</b><span>${e[2]}</span></div>`;
    if (he !== lastEmpty || box.children.length !== 1 || !box.firstElementChild.classList.contains("empty")) { box.innerHTML = he; lastEmpty = he; }
    return;
  }
  let h = "";
  if (s.type === "trash" && !S.q) h += `<div class="trash-head"><span>Notas na lixeira</span><button class="btn ghost danger" data-act="emptytrash">${ic("trash")}Esvaziar lixeira</button></div>`;
  if (s.type === "trash" && !S.q && api.backupList) h += `<button class="restore-link" data-act="restoremodal">${ic("restore")}Recuperar notas excluídas nos últimos 14 dias</button>`;
  h += arr.map((n, i) => {
    const img = firstImg(n);
    const due = n.reminder && !n.reminderDone && n.reminder < Date.now();
    const meta = [
      `<span>${fmtDate(s.type === "rem" ? n.reminder : S.sort.by === "created" ? n.created : n.updated, s.type === "rem")}</span>`,
      s.type !== "nb" ? `<span class="nb">${esc(nbName(n.nb))}</span>` : "",
      n.stage && stageOf(n.stage) && s.type !== "stage" ? stagePill(stageOf(n.stage)) : "",
      n.prio ? `<span class="prio-f p${n.prio}">${ic("flag")}${PRIO[n.prio]}</span>` : "",
      n.reminder && s.type !== "rem" ? `<span class="rem${due ? " due" : ""}">${ic("bell")}${remText(n)}</span>` : "",
      ...(n.tags || []).slice(0, 3).map((t) => `<span class="mini-tag">${hl(t)}</span>`)
    ].join("");
    return `<button class="card${n.id === S.active ? " on" : ""}${S.picked.has(n.id) ? " picked" : ""}" data-note="${n.id}" draggable="true" style="--i:${Math.min(i, 14)}"><span class="pick" data-pick="${n.id}" aria-hidden="true">${ic("check")}</span>
      <div class="card-main"><span class="t">${n.fav ? `<svg class="i fav"><use href="#i-star"/></svg>` : ""}<span>${hl(titleOf(n))}</span></span>
      <span class="s">${hl(snippet(n)) || '<i style="opacity:.6">Nota vazia</i>'}</span><span class="m">${meta}</span></div>
      ${img ? (WEB && anexoName(img) ? `<img class="thumb img-wait" src="${IMG_BLANK}" data-anexo="${esc(anexoName(img))}" alt="">` : `<img class="thumb" src="${esc(img)}" alt="" loading="lazy">`) : ""}</button>`;
  }).join("");
  const oldThumbs = new Map();
  box.querySelectorAll(".card[data-note] .thumb").forEach((im) => oldThumbs.set(im.closest(".card").dataset.note + "|" + imgKey(im), im));
  box.innerHTML = h;
  box.querySelectorAll(".card[data-note] .thumb").forEach((im) => { const o = oldThumbs.get(im.closest(".card").dataset.note + "|" + imgKey(im)); if (o && o !== im && !o.classList.contains("img-wait")) im.replaceWith(o); });
  if (WEB) hydrateImgs(box);
  $("#list").classList.toggle("picking", S.pickMode || S.picked.size > 0);
  renderBulk();
  box.classList.remove("enter");
  if (anim) { void box.offsetWidth; box.classList.add("enter"); }
}
const renderListSoon = debounce(() => { renderList(); renderSidebar(); }, 300);
function renderChips() {
  const f = S.filter, c = [];
  f.tags.forEach((t) => c.push([`#${t}`, () => (f.tags = f.tags.filter((x) => x !== t))]));
  f.prio.forEach((p) => c.push([`Prioridade ${PRIO[p].toLowerCase()}`, () => (f.prio = f.prio.filter((x) => x !== p))]));
  (f.stage || []).forEach((k) => c.push([`Etapa: ${stageOf(k)?.label || k}`, () => (f.stage = f.stage.filter((x) => x !== k))]));
  if (f.created !== "any") c.push([{ today: "Criadas hoje", 7: "Últimos 7 dias", 30: "Últimos 30 dias", custom: "Período personalizado" }[f.created], () => (f.created = "any")]);
  if (f.fav) c.push(["Favoritas", () => (f.fav = false)]);
  if (f.reminder) c.push(["Com lembrete", () => (f.reminder = false)]);
  if (f.img) c.push(["Com imagens", () => (f.img = false)]);
  if (f.link) c.push(["Com links", () => (f.link = false)]);
  const row = $("#activeChips");
  row.hidden = !c.length;
  row.innerHTML = c.map((x, i) => `<span class="chip">${esc(x[0])}<button data-chip="${i}" aria-label="Remover filtro">${ic("x")}</button></span>`).join("") + (c.length > 1 ? `<button class="chip clear" data-act="clearfilters">Limpar tudo</button>` : "");
  row._fns = c.map((x) => x[1]);
}

/* =========================================================
   Abas e histórico
   ========================================================= */
function renderTabs() {
  S.tabs = S.tabs.filter((id) => S.notes.has(id));
  $("#tabs").innerHTML = S.tabs.map((id) => {
    const n = S.notes.get(id);
    return `<div class="tab${id === S.active ? " on" : ""}" role="tab" tabindex="0" aria-selected="${id === S.active}" data-tab="${id}" title="${esc(titleOf(n))}">${ic(n.kind === "moodboard" ? "board" : "notes")}<span class="tl">${esc(titleOf(n))}</span><button class="x" data-close="${id}" aria-label="Fechar aba">${ic("x")}</button></div>`;
  }).join("");
  $("#navBack").disabled = S.histPos <= 0;
  $("#navFwd").disabled = S.histPos >= S.hist.length - 1;
  const t = $(".tab.on"); if (t) t.scrollIntoView({ block: "nearest", inline: "nearest" });
}
function pushHist(id) {
  if (S.hist[S.histPos] === id) return;
  S.hist = S.hist.slice(0, S.histPos + 1); S.hist.push(id);
  if (S.hist.length > 60) S.hist.shift();
  S.histPos = S.hist.length - 1;
}
function goHist(d) {
  let p = S.histPos + d;
  while (p >= 0 && p < S.hist.length && !S.notes.has(S.hist[p])) p += d;
  if (p < 0 || p >= S.hist.length) return;
  S.histPos = p; openNote(S.hist[p], { noHist: true });
}

/* =========================================================
   Editor
   ========================================================= */
let ED = null; // { id, title, doc }
const FONTS = [
  ["fn-sans", "Sans Serif", "var(--ui)", /^(?!.*(lora|roboto slab|consolas|cascadia|dancing|caveat))/i],
  ["fn-serif", "Serif", "Lora, Georgia, serif", /lora|georgia/i],
  ["fn-slab", "Slab Serif", "'Roboto Slab', Rockwell, serif", /roboto slab|rockwell/i],
  ["fn-mono", "Monospace", "'Cascadia Code', Consolas, monospace", /cascadia|consolas|mono/i],
  ["fn-script", "Script", "'Dancing Script', cursive", /dancing/i],
  ["fn-hand", "Escrito à mão", "Caveat, 'Segoe Print', cursive", /caveat|segoe print/i]
];
const fontOf = (cssFamily) => FONTS.slice(1).find((f) => f[3].test(cssFamily)) || FONTS[0];
const SIZES = [10, 11, 12, 13, 14, 15, 16, 18, 20, 24, 28, 32, 40, 48, 64];
const COLORS = ["#d4d4d8", "#a1a1aa", "#71717a", "#3f3f46", "#000000", "#8b5cf6", "#d946ef", "#ef4444", "#f97316", "#eab308", "#22c55e", "#5fd4e8", "#60a5fa", "#4f6ef7"];
const HILITES = ["#d4d4d866", "#a1a1aa66", "#71717a66", "#3f3f4666", "#00000033", "#8b5cf64d", "#d946ef4d", "#ef44444d", "#f973164d", "#eab30866", "#22c55e4d", "#5fd4e84d", "#60a5fa4d", "#4f6ef74d"];
const toHex = (rgb) => { const m = String(rgb).match(/\d+(\.\d+)?/g); if (!m) return ""; const [r, g, b, a] = m.map(Number); const h = "#" + [r, g, b].map((x) => x.toString(16).padStart(2, "0")).join(""); return a !== undefined && a < 1 ? h + Math.round(a * 255).toString(16).padStart(2, "0") : h; };
const BLOCKS = [["p", "Texto normal", ""], ["h1", "Título 1", "h1"], ["h2", "Título 2", "h2"], ["h3", "Título 3", "h3"], ["blockquote", "Citação", "q"], ["pre", "Bloco de código", "c"]];

function toolbarHTML() {
  const g = (pri, inner) => `<div class="tgroup" data-pri="${pri}">${inner}</div>`;
  const b = (cmd, icon, label, k) => `<button class="tb" data-cmd="${cmd}" title="${label}${k ? " (" + k + ")" : ""}" aria-label="${label}">${ic(icon)}</button>`;
  return `
    ${g(1, b("undo", "undo", "Desfazer", "Ctrl+Z") + b("redo", "redo", "Refazer", "Ctrl+Y"))}
    ${g(2, `<button class="tb sel" data-pop="block" title="Estilo do parágrafo"><span class="v" id="tbBlock">Texto normal</span>${ic("chev-d", "caret")}</button>`)}
    ${g(2, `<button class="tb sel" data-pop="font" title="Fonte"><span class="v" id="tbFont">Sans Serif</span>${ic("chev-d", "caret")}</button>`)}
    ${g(2, `<button class="tb sel w-size" data-pop="size" title="Tamanho da letra"><span class="v" id="tbSize">16</span>${ic("chev-d", "caret")}</button>`)}
    ${g(1, `<button class="tb" data-pop="color" title="Cor do texto" aria-label="Cor do texto"><span class="swatch">${ic("color")}<i id="tbColorBar"></i></span>${ic("chev-d", "caret")}</button><button class="tb" data-pop="hilite" title="Cor de destaque" aria-label="Cor de destaque">${ic("marker")}${ic("chev-d", "caret")}</button>`)}
    ${g(1, b("bold", "bold", "Negrito", "Ctrl+B") + b("italic", "italic", "Itálico", "Ctrl+I") + b("underline", "underline", "Sublinhado", "Ctrl+U") + b("strikeThrough", "strike", "Tachado"))}
    ${g(3, b("insertUnorderedList", "ul", "Lista com marcadores") + b("insertOrderedList", "ol", "Lista numerada") + b("checklist", "check-list", "Lista de tarefas", "Ctrl+Shift+L"))}
    ${g(1, `<button class="tb proof" data-cmd="proof" title="Corrigir texto (F7) · selecione um trecho ou corrija a nota inteira" aria-label="Corrigir texto">${ic("proof")}</button>`)}
    ${g(1, b("link", "link", "Inserir link", "Ctrl+Shift+K") + b("image", "image", "Inserir imagem") + b("board", "board", "Inserir moodboard") + b("mic", "mic", "Gravar áudio"))}
    ${g(4, `<button class="tb" data-pop="align" title="Alinhamento" aria-label="Alinhamento"><span id="tbAlign">${ic("al")}</span>${ic("chev-d", "caret")}</button>` + b("outdent", "outdent", "Diminuir recuo") + b("indent", "indent", "Aumentar recuo"))}
    ${g(5, b("hr", "hr", "Linha divisória") + b("datetime", "clock", "Inserir data e hora", "F5") + b("clear", "eraser", "Limpar formatação"))}
    <span class="spacer"></span>
    <button class="tb more-btn" id="tbMore" data-pop="more" hidden>Mais${ic("chev-d", "caret")}</button>`;
}

function renderPane(opts = {}) {
  const pane = $("#pane");
  const n = S.active && S.notes.get(S.active);
  if (!n) {
    ED = null;
    pane.innerHTML = `<div class="ed-top"><button class="ib" data-act="expand" title="Expandir nota" aria-label="Expandir">${ic(S.expanded ? "uncollapse" : "collapse")}</button></div>
      <div class="pane-empty"><div><div class="em-ic">${ic("notes")}</div><h2>Escolha uma nota ou crie uma nova</h2>
      <p>As notas abertas ficam em abas no topo, e tudo é salvo sozinho enquanto você digita.</p>
      <button class="btn primary" data-act="new" style="margin-top:6px">${ic("plus")}Nova nota</button>
      <div class="shortcuts"><kbd>Ctrl+N</kbd><span>Nova nota</span><kbd>Ctrl+K</kbd><span>Pesquisar</span><kbd>Ctrl+F</kbd><span>Localizar na nota</span><kbd>Ctrl+Shift+E</kbd><span>Expandir a nota</span><kbd>F11</kbd><span>Tela cheia (Esc para sair)</span></div></div></div>`;
    return;
  }
  const nb = S.nbs.get(n.nb);
  if (n.kind === "moodboard") { ED = null; renderBoard(n, opts); return; }
  const keepNodes = ED && ED.id === n.id && ED.doc && ED.doc.isConnected ? harvestNodes(ED.doc) : null;
  pane.innerHTML = `
    <div class="ed-top">
      <button class="ib mob-back" data-act="mobback" aria-label="Voltar para a lista">${ic("left")}</button>
      <button class="ib" data-act="expand" id="btnExpand" title="${S.expanded ? "Mostrar cadernos e lista" : "Expandir nota"} (Ctrl+Shift+E)" aria-label="Expandir nota">${ic(S.expanded ? "uncollapse" : "collapse")}</button>
      <button class="ib" data-act="fullscreen" id="btnFull" title="${S.fullscreen ? "Sair da tela cheia" : "Tela cheia"} (F11)" aria-label="Tela cheia">${ic(S.fullscreen ? "shrink" : "expand")}</button>
      ${n.tplEdit ? `<div class="crumb"><button data-act="tplback">${ic("template")}<span>Modelos</span></button>${ic("chev-r", "sep")}<span class="cur" id="crumbTitle">${esc(titleOf(n))}</span></div>` : `<div class="crumb">
        ${nb && nb.stack ? `<button data-crumb="stack">${ic("stack")}<span>${esc(nb.stack)}</span></button>${ic("chev-r", "sep")}` : ""}
        <button data-crumb="nb" title="Mover para outro caderno">${ic("book")}<span>${esc(nbName(n.nb))}</span></button>${ic("chev-r", "sep")}
        <span class="cur" id="crumbTitle">${esc(titleOf(n))}</span>
      </div>`}
      <span class="status-pill" id="edStatus">${ic("check")}Salvo</span>
      ${n.tplEdit ? "" : `<button class="ib star${n.fav ? " on" : ""}" data-act="fav" title="Favoritar" aria-label="Favoritar">${ic("star")}</button>
      ${shareBtnsHTML(n)}
      <button class="ib" data-act="notemenu" title="Mais opções" aria-label="Mais opções">${ic("more")}</button>`}
    </div>
    ${n.tplEdit ? `<div class="tpl-banner">${ic("template")}<span><b>Editando modelo.</b> Tudo é salvo sozinho. O que estiver aqui aparece em cada nota nova criada com ele.</span><button class="btn primary" data-act="tpldone">${ic("check")}Concluir</button></div>` : ""}
    ${n.trashed ? `<div class="trash-banner">${ic("trash")}<span>Esta nota está na lixeira e não pode ser editada.</span><button class="btn" data-act="restore">${ic("restore")}Restaurar</button><button class="btn danger" data-act="purge">Excluir para sempre</button></div>` : `<div class="toolbar" id="toolbar">${toolbarHTML()}</div>`}
    <div class="ed-scroll" id="edScroll">
      <div class="ed-stamp" id="edStamp"></div>
      <div class="page">
        <textarea class="title-in" id="title" rows="1" placeholder="${n.tplEdit ? "Nome do modelo" : "Título"}" spellcheck="${S.prefs.spell}" ${n.trashed ? "readonly" : ""}></textarea>
        <div class="doc" id="doc" contenteditable="${!n.trashed}" spellcheck="${S.prefs.spell}" data-ph="Comece a escrever, ou cole links e imagens…"></div>
      </div>
    </div>
    <div class="ed-foot" id="edFoot"></div>`;
  const title = $("#title"), doc = $("#doc");
  title.value = n.title || "";
  stopAudio(); closeReview(true);
  if (n.boards) { const used = new Set([...(n.html || "").matchAll(/data-board="([^"]+)"/g)].map((m) => m[1])); Object.keys(n.boards).forEach((k) => { if (!used.has(k)) delete n.boards[k]; }); if (!Object.keys(n.boards).length) delete n.boards; }
  doc.innerHTML = webImgHTML(n.html || "");
  if (keepNodes) reuseNodes(doc, keepNodes, n);
  doc.querySelectorAll("[data-state]").forEach((x) => x.removeAttribute("data-state"));
  doc.querySelectorAll(".audio-block").forEach((x) => { x.contentEditable = "false"; });
  refreshNoteLinks(doc);
  doc.querySelectorAll("a.file-link").forEach((a) => { a.contentEditable = "false"; });
  if (!n.trashed) doc.insertAdjacentHTML("afterend", `<button class="blk-handle" id="blkHandle" draggable="true" title="Arraste para mover · Clique para opções" aria-label="Mover bloco">${ic("grip")}</button><div class="blk-drop" id="blkDrop"></div><div class="line-hint" id="lineHint">Digite <kbd>/</kbd> para comandos ou <kbd>@</kbd> para vincular uma nota</div>`);
  if (S.prefs.font) doc.style.fontFamily = S.prefs.font;
  doc.style.fontSize = `calc(${S.prefs.size || 16}px * var(--zoom))`;
  ED = { id: n.id, title, doc };
  hydrateEmbeds(doc); hydrateImgs(doc); ensureTrail(doc);
  updateStamp(false);
  doc.addEventListener("focus", () => {
    if (doc.contentEditable === "true" && !doc.firstElementChild && !doc.textContent.trim()) {
      doc.innerHTML = "<p><br></p>"; const r = document.createRange(); r.setStart(doc.firstChild, 0); r.collapse(true); const sl = getSelection(); sl.removeAllRanges(); sl.addRange(r);
    }
  });
  doc.addEventListener("blur", () => { if (!doc.textContent.trim() && !doc.querySelector("img,hr,li,.mb-embed")) doc.innerHTML = ""; });
  sc0BelowClick();
  autoGrow();
  renderFoot();
  layoutToolbar();
  updateToolbar();
  document.execCommand("defaultParagraphSeparator", false, "p");
  const sc = $("#edScroll");
  requestAnimationFrame(() => { sc.scrollTop = opts.keepScroll ? opts.keepScroll : S.scroll[n.id] || 0; });
  sc.addEventListener("scroll", debounce(() => { if (ED && ED.id === n.id) { S.scroll[n.id] = sc.scrollTop; saveSession(); } }, 300));
  if (S.q) setTimeout(() => highlightDoc(S.q), 30);
  if (opts.focusTitle) setTimeout(() => title.focus(), 40);
}
function rememberScroll() { const sc = $("#edScroll"); if (ED && sc) S.scroll[ED.id] = sc.scrollTop; }
function autoGrow() { if (!ED) return; const t = ED.title; t.style.height = "auto"; t.style.height = t.scrollHeight + "px"; }

/* conteúdo alterado */
function stampText(n) {
  const d = new Date(n.updated || n.created || Date.now()), now = new Date();
  const hm = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  const diff = Math.round((dayStart(now) - dayStart(d)) / 864e5);
  const date = d.toLocaleDateString("pt-BR", { day: "numeric", month: "short", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" }).replace(/\./g, ".").replace(/ de (\w+)\.? ?/, " de $1. ").trim();
  if (n.trashed) return `Na lixeira · editado em ${date} às ${hm}`;
  return `Editado em ${date} às ${hm}`;
}
let stampFx = 0;
function updateStamp(flash) {
  const el = $("#edStamp"); if (!el || !ED) return;
  const n = S.notes.get(ED.id); if (!n) return;
  const txt = stampText(n);
  const full = (t) => new Date(t).toLocaleString("pt-BR", { dateStyle: "full", timeStyle: "short" });
  el.title = `Editado: ${full(n.updated || n.created)}\nCriado: ${full(n.created)}`;
  if (el.textContent !== txt) el.innerHTML = `<span>${esc(txt)}</span>`;

}
function onDocChange() {
  if (!ED) return;
  const n = S.notes.get(ED.id); if (!n || n.trashed) return;
  normalizeSizes();
  cleanPlaceholders(ED.doc);
  n.html = docHTML();
  n.text = docText().replace(/\u00a0/g, " ");
  n.updated = Date.now();
  markNote(n.id);
  updateWordCount();
  updateStamp(true);
  renderListSoon();
}
function onTitleChange() {
  const n = S.notes.get(ED.id); if (!n || n.trashed) return;
  n.title = ED.title.value.replace(/\n/g, " ");
  n.updated = Date.now();
  markNote(n.id);
  autoGrow();
  updateStamp(true);
  const t = titleOf(n);
  const ct = $("#crumbTitle"); if (ct) ct.textContent = t;
  const tb = $(`.tab[data-tab="${n.id}"] .tl`); if (tb) tb.textContent = t;
  renderListSoon();
}
function docHTML(doc = ED && ED.doc) {
  if (!doc) return "";
  if (!doc.querySelector(".mb-embed,img[data-anexo]")) return doc.innerHTML;
  const c = inertDiv(doc.innerHTML);
  c.querySelectorAll(".mb-embed").forEach((e) => { const sh = document.createElement("div"); sh.className = "mb-embed"; sh.setAttribute("contenteditable", "false"); sh.setAttribute("data-board", e.getAttribute("data-board") || ""); e.replaceWith(sh); });
  c.querySelectorAll("img[data-anexo]").forEach((i) => { i.setAttribute("src", "anexo://img/" + i.getAttribute("data-anexo")); i.removeAttribute("data-anexo"); i.classList.remove("img-wait", "img-miss"); if (!i.className) i.removeAttribute("class"); });
  return c.innerHTML;
}
function docText() {
  if (!ED) return "";
  const ab = ED.doc.querySelectorAll(".audio-block,.mb-embed"); ab.forEach((b) => (b.hidden = true));
  const t = ED.doc.innerText || ""; ab.forEach((b) => (b.hidden = false)); return t;
}

/* ---------- seleção ---------- */
let savedRange = null;
function inDoc(node) { return ED && node && ED.doc.contains(node.nodeType === 3 ? node.parentNode : node); }
function saveSel() { const s = getSelection(); if (s.rangeCount && inDoc(s.anchorNode)) savedRange = s.getRangeAt(0).cloneRange(); }
function restoreSel() {
  if (!ED) return;
  ED.doc.focus({ preventScroll: true });
  const s = getSelection();
  if (savedRange && ED.doc.contains(savedRange.startContainer)) { s.removeAllRanges(); s.addRange(savedRange); }
  else if (!s.rangeCount || !inDoc(s.anchorNode)) { const r = document.createRange(); r.selectNodeContents(ED.doc); r.collapse(false); s.removeAllRanges(); s.addRange(r); }
}
function selEl() { const s = getSelection(); if (!s.rangeCount) return null; let n = s.anchorNode; if (n && n.nodeType === 3) n = n.parentNode; return inDoc(n) ? n : null; }

/* ---------- comandos ---------- */
const CSS_CMDS = new Set(["foreColor", "hiliteColor", "fontName", "fontSize"]);
function exec(cmd, val) {
  restoreSel();
  document.execCommand("styleWithCSS", false, CSS_CMDS.has(cmd));
  document.execCommand(cmd, false, val);
  saveSel(); onDocChange(); updateToolbar();
}
let pendingSize = null;
function setFontSize(px) {
  pendingSize = px;
  restoreSel();
  document.execCommand("styleWithCSS", false, true);
  document.execCommand("fontSize", false, "7");
  normalizeSizes();
  saveSel(); onDocChange(); updateToolbar();
}
function normalizeSizes() {
  if (!ED) return;
  ED.doc.querySelectorAll('[style*="xxx-large"]').forEach((el) => { el.style.fontSize = (pendingSize || S.prefs.size || 16) + "px"; });
  ED.doc.querySelectorAll('font[size="7"]').forEach((f) => { const s = document.createElement("span"); s.style.fontSize = (pendingSize || 16) + "px"; s.innerHTML = f.innerHTML; f.replaceWith(s); });
}
function setColor(kind, color) {
  const cmd = kind === "color" ? "foreColor" : "hiliteColor";
  const sentinel = kind === "color" ? "rgb(1, 2, 3)" : "rgb(3, 2, 1)";
  if (color) { exec(cmd, color); return; }
  exec(cmd, sentinel);
  const prop = kind === "color" ? "color" : "backgroundColor";
  ED.doc.querySelectorAll("[style]").forEach((el) => { if (el.style[prop] === sentinel) el.style[prop] = ""; if (!el.getAttribute("style")) el.removeAttribute("style"); });
  onDocChange();
}
function setFont(key) {
  const f = FONTS.find((x) => x[0] === key); if (!f) return;
  exec("fontName", key);
  ED.doc.querySelectorAll("[style*='font-family']").forEach((el) => { if (el.style.fontFamily.replace(/["']/g, "") === key) el.style.fontFamily = key === "fn-sans" ? "" : f[2]; if (!el.getAttribute("style")) el.removeAttribute("style"); });
  ED.doc.querySelectorAll("font[face]").forEach((el) => { if (el.getAttribute("face") === key) { const sp = document.createElement("span"); if (key !== "fn-sans") sp.style.fontFamily = f[2]; sp.innerHTML = el.innerHTML; el.replaceWith(sp); } });
  onDocChange(); updateToolbar();
}
function listToggle(kind) {
  restoreSel();
  const sel = getSelection(); if (!sel.rangeCount) return;
  const range = sel.getRangeAt(0);
  const tag = kind === "ol" ? "OL" : "UL";
  const matches = (l) => l.tagName === tag && (kind === "check") === l.classList.contains("check");
  const li = selEl()?.closest("li"), list = li?.closest("ul,ol");
  let caretTarget = null;
  if (list && ED.doc.contains(list)) {
    if (matches(list)) {
      const frag = document.createDocumentFragment();
      [...list.children].forEach((x) => { const p = document.createElement("p"); p.innerHTML = x.innerHTML || "<br>"; frag.appendChild(p); if (x === li) caretTarget = p; });
      list.replaceWith(frag);
    } else {
      const nl = document.createElement(tag); if (kind === "check") nl.className = "check";
      while (list.firstChild) nl.appendChild(list.firstChild);
      if (kind !== "check") nl.querySelectorAll("li").forEach((x) => x.removeAttribute("data-done"));
      list.replaceWith(nl); caretTarget = li;
    }
  } else {
    let blocks = [...ED.doc.children].filter((c) => range.intersectsNode(c) && /^(P|DIV|H1|H2|H3|BLOCKQUOTE)$/.test(c.tagName) && !c.classList.contains("audio-block") && !c.classList.contains("callout"));
    const inner = selEl()?.closest("p,div,h1,h2,h3,blockquote");
    if (!blocks.length && inner && inner !== ED.doc) blocks = [inner];
    const nl = document.createElement(tag); if (kind === "check") nl.className = "check";
    if (!blocks.length) { const x = document.createElement("li"); x.innerHTML = "<br>"; nl.appendChild(x); range.insertNode(nl); caretTarget = x; }
    else {
      blocks[0].before(nl);
      blocks.forEach((b) => { const x = document.createElement("li"); x.innerHTML = b.innerHTML.trim() ? b.innerHTML : "<br>"; nl.appendChild(x); b.remove(); caretTarget = x; });
    }
  }
  if (caretTarget) { const r = document.createRange(); r.selectNodeContents(caretTarget); r.collapse(false); if (caretTarget.lastChild && caretTarget.lastChild.nodeName === "BR") { r.setStartBefore(caretTarget.lastChild); r.collapse(true); } sel.removeAllRanges(); sel.addRange(r); }
  saveSel(); onDocChange(); updateToolbar();
}
function toggleChecklist() { listToggle("check"); }
function insertDateTime() {
  if (!ED || ED.doc.contentEditable !== "true") return;
  const d = new Date();
  exec("insertText", d.toLocaleDateString("pt-BR") + " " + d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }));
}
function runCmd(cmd) {
  if (!ED) return;
  switch (cmd) {
    case "undo": case "redo": restoreSel(); document.execCommand(cmd); saveSel(); onDocChange(); updateToolbar(); break;
    case "checklist": toggleChecklist(); break;
    case "insertUnorderedList": listToggle("ul"); break;
    case "insertOrderedList": listToggle("ol"); break;
    case "link": openLinkEditor(); break;
    case "image": saveSel(); $("#imgInput").click(); break;
    case "board": saveSel(); boardPickerForNote(); break;
    case "hr": exec("insertHorizontalRule"); break;
    case "datetime": insertDateTime(); break;
    case "mic": startRecording(); break;
    case "proof": proofText(); break;
    case "clear": exec("removeFormat"); exec("formatBlock", "p"); break;
    default: exec(cmd);
  }
}

/* ---------- estado da barra ---------- */
function updateToolbar() {
  if (!ED || !$("#toolbar")) return;
  const q = (c) => { try { return document.queryCommandState(c); } catch (e) { return false; } };
  const el = selEl();
  $$("[data-cmd]").forEach((b) => {
    const c = b.dataset.cmd;
    if (["bold", "italic", "strikeThrough"].includes(c)) b.classList.toggle("on", !!el && q(c));
    if (c === "underline") b.classList.toggle("on", !!el && (el.closest("a") ? !!el.closest("u") : q(c)));
    if (c === "insertOrderedList") b.classList.toggle("on", !!el?.closest("ol"));
    if (c === "insertUnorderedList") b.classList.toggle("on", !!el?.closest("ul:not(.check)"));
    if (c === "checklist") b.classList.toggle("on", !!el?.closest("ul.check"));
    if (c === "link") b.classList.toggle("on", !!el?.closest("a"));
  });
  if (!el) return;
  const blk = el.closest("h1,h2,h3,blockquote,pre");
  const bl = BLOCKS.find((x) => x[0] === (blk ? blk.tagName.toLowerCase() : "p"));
  $$("#tbBlock").forEach((x) => (x.textContent = bl ? bl[1] : "Texto normal"));
  const cs = getComputedStyle(el);
  $$("#tbFont").forEach((x) => (x.textContent = fontOf(cs.fontFamily)[1]));
  const zoom = S.prefs.zoom || 1;
  $$("#tbSize").forEach((x) => (x.textContent = Math.round(parseFloat(cs.fontSize) / zoom)));
  $$("#tbColorBar").forEach((x) => (x.style.background = cs.color));
  const al = q("justifyCenter") ? "ac" : q("justifyRight") ? "ar" : q("justifyFull") ? "aj" : "al";
  $$("#tbAlign").forEach((x) => (x.innerHTML = ic(al)));
}

/* barra responsiva: grupos que não cabem vão para o menu "Mais" */
function layoutToolbar() {
  const tb = $("#toolbar"); if (!tb) return;
  const groups = $$(".tgroup", tb);
  groups.forEach((g) => (g.hidden = false));
  const more = $("#tbMore"); more.hidden = true;
  if (tb.scrollWidth <= tb.clientWidth + 1) return;
  more.hidden = false;
  const order = groups.slice().sort((a, b) => b.dataset.pri - a.dataset.pri || groups.indexOf(b) - groups.indexOf(a));
  for (const g of order) { if (tb.scrollWidth <= tb.clientWidth + 1) break; g.hidden = true; }
}
const toolbarRO = new ResizeObserver(debounce(() => layoutToolbar(), 60));
toolbarRO.observe(document.body);

/* ---------- rodapé: lembrete, etiquetas, prioridade ---------- */
function renderFoot() {
  const f = $("#edFoot"); const n = ED && S.notes.get(ED.id); if (!f || !n) return;
  const due = n.reminder && !n.reminderDone && n.reminder < Date.now();
  f.innerHTML = `
    ${n.tplEdit ? "" : `<button class="foot-btn${n.reminder ? " set" : ""}${due ? " due" : ""}" data-act="reminder" title="Lembrete">${ic("bell")}${n.reminder ? remText(n) : "Lembrete"}</button>`}
    <button class="foot-btn${n.prio ? " set p" + n.prio : ""}" data-act="prio" title="Prioridade">${ic("flag")}${n.prio ? PRIO[n.prio] : "Prioridade"}</button>
    ${stageBtnHTML(n)}
    <div class="tags-edit"><span id="tagChips" style="display:contents">${tagChipsHTML(n)}</span>
      ${n.trashed ? "" : `<label class="tag-input-w">${ic("tag")}<input id="tagIn" type="text" placeholder="Adicionar etiqueta" autocomplete="off" spellcheck="false"></label>`}</div>
    <span class="wc" id="wc"></span>`;
  updateWordCount();
}
function stageBtnHTML(n) {
  const st = stageOf(n.stage);
  return `<button class="foot-btn stage-btn${st ? " set" : ""}" data-act="stage" title="Etapa do vídeo"${st ? ` style="--sc:${st.c}"` : ""}>${st ? stageDot(st) + `<span>${st.label}</span><span class="stage-n">${stageIdx(st.k) + 1}/5</span>` : ic("video") + "Etapa"}</button>`;
}
const tagChipsHTML = (n) => (n.tags || []).map((t) => `<span class="ttag">${esc(t)}<button data-rmtag="${esc(t)}" aria-label="Remover etiqueta ${esc(t)}">${ic("x")}</button></span>`).join("");
function refreshTags() { const n = ED && S.notes.get(ED.id); const c = $("#tagChips"); if (n && c) c.innerHTML = tagChipsHTML(n); renderSidebar(); renderList(); }
function addTag(raw) {
  const n = ED && S.notes.get(ED.id); if (!n) return;
  const t = raw.replace(/^#/, "").trim().slice(0, 40);
  const inp = $("#tagIn"); if (inp) inp.value = "";
  $(".suggest")?.remove();
  if (!t) return;
  n.tags = n.tags || [];
  if (!n.tags.some((x) => x.toLowerCase() === t.toLowerCase())) { n.tags.push(t); n.updated = Date.now(); markNote(n.id); }
  refreshTags();
  inp?.focus();
}
function tagSuggest(input) {
  $(".suggest")?.remove();
  const v = norm(input.value.replace(/^#/, "")); const n = S.notes.get(ED.id);
  const opts = allTags().map((x) => x[0]).filter((t) => !(n.tags || []).includes(t) && (!v || norm(t).includes(v))).slice(0, 6);
  if (!opts.length) return;
  const box = document.createElement("div"); box.className = "suggest";
  box.innerHTML = opts.map((t) => `<button class="mi" data-sugtag="${esc(t)}">${ic("tag")}${esc(t)}</button>`).join("");
  input.parentNode.appendChild(box);
}

/* ---------- imagens ---------- */
function fileToDataUrl(file) {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => {
      const img = new Image();
      img.onload = () => {
        const max = 1800;
        if (img.width <= max && file.size < 1.5e6 && /png|jpe?g|gif|webp/.test(file.type)) return res(fr.result);
        const k = Math.min(1, max / img.width);
        const c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        res(c.toDataURL(file.type === "image/png" ? "image/png" : "image/jpeg", .88));
      };
      img.onerror = rej; img.src = fr.result;
    };
    fr.onerror = rej; fr.readAsDataURL(file);
  });
}
async function insertImages(files) {
  if (!ED || ED.doc.contentEditable !== "true") return;
  for (const f of files) {
    if (!f.type.startsWith("image/")) continue;
    try {
      const data = await fileToDataUrl(f);
      const name = await api.saveImage(data);
      restoreSel();
      const sl0 = getSelection();
      if (!sl0.rangeCount || !ED.doc.contains(sl0.anchorNode)) { ED.doc.focus({ preventScroll: true }); const r = document.createRange(); r.selectNodeContents(ED.doc); r.collapse(false); sl0.removeAllRanges(); sl0.addRange(r); }
      const inBlock = selEl()?.closest("li,h1,h2,h3,blockquote,pre");
      if (inBlock) { let top = inBlock; while (top.parentNode !== ED.doc) top = top.parentNode; const r = document.createRange(); r.setStartAfter(top); r.collapse(true); const sl = getSelection(); sl.removeAllRanges(); sl.addRange(r); }
      const wurl = WEB && IMGS.url.get(name);
      document.execCommand("insertHTML", false, wurl ? `<img src="${esc(wurl)}" data-anexo="${esc(name)}" alt="" data-fnnew="1">` : `<img src="${esc(imgSrc(name))}" alt="" data-fnnew="1">`);
      const img = ED.doc.querySelector("img[data-fnnew]");
      if (img) {
        img.removeAttribute("data-fnnew");
        hydrateImgs(img.parentNode || ED.doc);
        let top = img; while (top.parentNode && top.parentNode !== ED.doc) top = top.parentNode;
        if (top !== img && top.textContent.trim()) { const r = document.createRange(); r.setStartAfter(img); r.collapse(true); const sl = getSelection(); sl.removeAllRanges(); sl.addRange(r); }
        else {
          let pn = top.nextElementSibling;
          if (!(pn && pn.tagName === "P" && !pn.textContent.trim() && !pn.querySelector("img,.mb-embed"))) { pn = document.createElement("p"); pn.innerHTML = "<br>"; top.parentNode.insertBefore(pn, top.nextSibling); }
          caretAt(pn);
        }
      }
      saveSel();
    } catch (e) { console.error(e); toast("Não foi possível adicionar essa imagem."); }
  }
  ensureTrail(ED.doc);
  onDocChange();
  imgSyncSoon(2500);
}

/* ---------- colar com segurança ---------- */
const KEEP = new Set(["P", "BR", "B", "STRONG", "I", "EM", "U", "S", "STRIKE", "A", "UL", "OL", "LI", "H1", "H2", "H3", "BLOCKQUOTE", "PRE", "CODE", "SPAN", "IMG", "HR", "DIV", "TABLE", "THEAD", "TBODY", "TR", "TD", "TH"]);
const DROP = new Set(["SCRIPT", "STYLE", "META", "LINK", "IFRAME", "OBJECT", "EMBED", "TITLE", "HEAD", "NOSCRIPT", "SVG", "FORM", "INPUT", "BUTTON", "TEXTAREA", "SELECT"]);
function sanitize(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const walk = (node) => {
    [...node.childNodes].forEach((c) => {
      if (c.nodeType === 8) { c.remove(); return; }
      if (c.nodeType !== 1) return;
      let tag = c.tagName;
      if (DROP.has(tag)) { c.remove(); return; }
      if (tag === "DIV" && c.classList.contains("mb-embed")) { const bid = c.getAttribute("data-board") || ""; if (/^bd_[\w]+$/.test(bid)) { const sh = doc.createElement("div"); sh.className = "mb-embed"; sh.setAttribute("contenteditable", "false"); sh.setAttribute("data-board", bid); c.replaceWith(sh); } else c.remove(); return; }
      if (tag === "IMG" && /^[\w.-]+$/.test(c.getAttribute("data-anexo") || "")) c.setAttribute("src", "anexo://img/" + c.getAttribute("data-anexo"));
      if (tag === "H4" || tag === "H5" || tag === "H6") { const h = doc.createElement("h3"); h.innerHTML = c.innerHTML; c.replaceWith(h); walk(h); return; }
      if (!KEEP.has(tag)) { walk(c); c.replaceWith(...c.childNodes); return; }
      const keep = {};
      if (tag === "A") { const h = c.getAttribute("href") || ""; if (/^(https?:|mailto:)/i.test(h)) keep.href = h; }
      if (tag === "IMG") { const s = c.getAttribute("src") || ""; if (/^(https:|data:image\/|anexo:)/i.test(s)) keep.src = s; else { c.remove(); return; } }
      const st = c.style; const ks = [];
      if (/bold|[6-9]00/.test(st.fontWeight)) ks.push("font-weight:bold");
      if (st.fontStyle === "italic") ks.push("font-style:italic");
      if (/underline|line-through/.test(st.textDecoration)) ks.push("text-decoration:" + st.textDecoration.split(" ")[0]);
      if (/center|right|justify/.test(st.textAlign)) ks.push("text-align:" + st.textAlign);
      [...c.attributes].forEach((a) => c.removeAttribute(a.name));
      Object.entries(keep).forEach(([k, v]) => c.setAttribute(k, v));
      if (ks.length) c.setAttribute("style", ks.join(";"));
      walk(c);
    });
  };
  walk(doc.body);
  return doc.body.innerHTML;
}

/* ---------- links ---------- */
function normUrl(u) { u = u.trim(); if (!u) return ""; if (/^(https?:|mailto:)/i.test(u)) return u; if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(u)) return "mailto:" + u; return "https://" + u; }
function openLinkEditor(existing) {
  saveSel();
  const a = existing || selEl()?.closest("a");
  const selText = savedRange ? savedRange.toString() : "";
  const anchor = existing || $('[data-cmd="link"]:not([hidden])') || ED.doc;
  const p = popover(anchor, `<form class="pop-form" id="linkForm">
      <label>Endereço (URL)<input class="field" id="lkUrl" placeholder="https://exemplo.com" value="${esc(a ? a.getAttribute("href") : "")}" autocomplete="off" spellcheck="false"></label>
      <label>Texto do link<input class="field" id="lkText" placeholder="Texto que aparece na nota" value="${esc(a ? a.textContent : selText)}" autocomplete="off"></label>
      <div class="row">${a ? `<button type="button" class="btn ghost danger" id="lkRemove">Remover link</button>` : ""}<span style="flex:1"></span><button type="button" class="btn" id="lkCancel">Cancelar</button><button class="btn primary">${a ? "Salvar" : "Inserir"}</button></div></form>`);
  setTimeout(() => $("#lkUrl").focus(), 30);
  $("#lkCancel").onclick = () => closePop();
  if ($("#lkRemove")) $("#lkRemove").onclick = () => { closePop(); const r = document.createRange(); r.selectNodeContents(a); savedRange = r; exec("unlink"); };
  $("#linkForm").onsubmit = (e) => {
    e.preventDefault();
    const url = normUrl($("#lkUrl").value); const text = $("#lkText").value.trim() || url.replace(/^mailto:/, "");
    closePop(); if (!url) return;
    if (a) { a.setAttribute("href", url); if (a.textContent !== text) a.textContent = text; onDocChange(); return; }
    restoreSel();
    if (selText && text === selText) exec("createLink", url);
    else exec("insertHTML", `<a href="${esc(url)}">${esc(text)}</a>&nbsp;`);
  };
}
function linkCard(a) {
  const href = a.getAttribute("href") || "";
  popover(a, `<div class="link-card"><span class="u" title="${esc(href)}">${esc(href.replace(/^mailto:/, ""))}</span>
    <button class="ib sm" id="lcOpen" title="Abrir link" aria-label="Abrir link">${ic("open")}</button>
    <button class="ib sm" id="lcCopy" title="Copiar link" aria-label="Copiar link">${ic("copy")}</button>
    <button class="ib sm" id="lcEdit" title="Editar link" aria-label="Editar link">${ic("edit")}</button></div>`, { below: true });
  $("#lcOpen").onclick = () => { closePop(); api.openLink(href); };
  $("#lcCopy").onclick = async () => { closePop(); try { await navigator.clipboard.writeText(href); toast("Link copiado"); } catch (e) {} };
  $("#lcEdit").onclick = () => { closePop(); openLinkEditor(a); };
}
function tryAutolink() {
  if (!S.prefs.autolink) return;
  const s = getSelection(); if (!s.isCollapsed) return;
  const node = s.anchorNode; if (!node || node.nodeType !== 3 || !inDoc(node)) return;
  if (node.parentElement.closest("a,pre,code")) return;
  const txt = node.textContent.slice(0, s.anchorOffset);
  const m = txt.match(/(?:^|\s)((?:https?:\/\/|www\.)[^\s<]+[^\s<.,;:!?)"'])$/);
  if (!m) return;
  const url = m[1], start = s.anchorOffset - url.length;
  const r = document.createRange(); r.setStart(node, start); r.setEnd(node, s.anchorOffset);
  const a = document.createElement("a"); a.href = url.startsWith("www.") ? "https://" + url : url;
  r.surroundContents(a);
  const r2 = document.createRange(); r2.setStartAfter(a); r2.collapse(true); s.removeAllRanges(); s.addRange(r2);
}

/* ---------- maiúscula automática ---------- */
function autoCap(e) {
  if (!S.prefs.autocap || e.ctrlKey || e.altKey || e.metaKey || e.key.length !== 1 || !/\p{Ll}/u.test(e.key)) return false;
  const s = getSelection(); if (!s.isCollapsed || !s.rangeCount) return false;
  const el = selEl(); if (!el || el.closest("pre,code,a")) return false;
  const block = el.closest("p,div,li,h1,h2,h3,blockquote") || ED.doc;
  const r = document.createRange(); r.selectNodeContents(block); r.setEnd(s.anchorNode, s.anchorOffset);
  const before = r.toString();
  if (/^\s*$/.test(before) || /[.!?…]\s+$/.test(before)) {
    if (/(^|\s)(ex|sr|sra|dr|dra|etc|p\.ex)\.\s+$/i.test(before)) return false;
    e.preventDefault(); document.execCommand("insertText", false, e.key.toUpperCase()); return true;
  }
  return false;
}

/* ---------- localizar (Ctrl+F) e realce da pesquisa ---------- */
let findState = { q: "", ranges: [], i: 0 };
function textRanges(q) {
  const out = []; if (!ED || !q) return out;
  const nq = norm(q);
  const w = document.createTreeWalker(ED.doc, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = w.nextNode())) {
    const t = norm(node.textContent); let i = t.indexOf(nq);
    while (i >= 0) { const r = new Range(); r.setStart(node, i); r.setEnd(node, i + nq.length); out.push(r); i = t.indexOf(nq, i + nq.length); }
  }
  return out;
}
function highlightDoc(q) {
  if (!window.CSS || !CSS.highlights) return;
  CSS.highlights.delete("busca");
  if (!q || !ED) return;
  const rs = norm(q).split(/\s+/).filter(Boolean).flatMap((w) => textRanges(w));
  if (rs.length) CSS.highlights.set("busca", new Highlight(...rs));
}
function openFind() {
  if (!ED) return;
  let bar = $("#findbar");
  if (!bar) {
    $("#edScroll").insertAdjacentHTML("beforebegin", `<div class="findbar" id="findbar">${ic("search")}<input id="findIn" placeholder="Localizar na nota" autocomplete="off" spellcheck="false"><span class="fc" id="findCount"></span>
      <button class="ib sm" id="findPrev" aria-label="Anterior" title="Anterior (Shift+Enter)" style="transform:rotate(180deg)">${ic("chev-d")}</button><button class="ib sm" id="findNext" aria-label="Próximo" title="Próximo (Enter)">${ic("chev-d")}</button><button class="ib sm" id="findClose" aria-label="Fechar">${ic("x")}</button></div>`);
    bar = $("#findbar");
    $("#edScroll").parentNode.style.position = "relative";
  }
  const sel = getSelection().toString();
  const inp = $("#findIn");
  if (sel && !sel.includes("\n") && sel.length < 60) inp.value = sel;
  inp.focus(); inp.select(); runFind();
}
function runFind() {
  const q = $("#findIn")?.value || "";
  findState = { q, ranges: textRanges(q), i: 0 };
  if (CSS.highlights) { CSS.highlights.delete("busca-atual"); findState.ranges.length ? CSS.highlights.set("busca", new Highlight(...findState.ranges)) : CSS.highlights.delete("busca"); }
  $("#findCount").textContent = q ? (findState.ranges.length ? `1 de ${findState.ranges.length}` : "Nenhum") : "";
  if (findState.ranges.length) showFind(0);
}
function showFind(d) {
  const n = findState.ranges.length; if (!n) return;
  findState.i = (findState.i + d + n) % n;
  const r = findState.ranges[findState.i];
  if (CSS.highlights) CSS.highlights.set("busca-atual", new Highlight(r));
  $("#findCount").textContent = `${findState.i + 1} de ${n}`;
  const rect = r.getBoundingClientRect(), sc = $("#edScroll"), sr = sc.getBoundingClientRect();
  if (rect.top < sr.top + 60 || rect.bottom > sr.bottom - 40) sc.scrollTo({ top: sc.scrollTop + rect.top - sr.top - sr.height / 3, behavior: "smooth" });
}
function closeFind() { $("#findbar")?.remove(); if (CSS.highlights) { CSS.highlights.delete("busca-atual"); CSS.highlights.delete("busca"); } if (S.q) highlightDoc(S.q); restoreSel(); }

/* =========================================================
   Gravação de áudio, player e transcrição
   ========================================================= */
const fmtDur = (s) => { s = Math.max(0, Math.round(s || 0)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };
let REC = null;
async function startRecording() {
  if (REC) return;
  if (!ED || ED.doc.contentEditable !== "true") { toast("Abra uma nota para gravar."); return; }
  saveSel();
  let stream;
  const base = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: S.prefs.micId ? { ...base, deviceId: { exact: S.prefs.micId } } : base }); }
  catch (e) {
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: base }); if (S.prefs.micId) toast("O microfone escolhido não foi encontrado. Usando o padrão do Windows."); }
    catch (e2) { toast("Não consegui usar o microfone. Confira em Configurações do Windows › Privacidade › Microfone."); return; }
  }
  const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "audio/webm";
  const rec = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 64000 });
  const ctx = new AudioContext(); const an = ctx.createAnalyser(); an.fftSize = 1024; ctx.createMediaStreamSource(stream).connect(an);
  REC = { stream, rec, ctx, an, chunks: [], peaks: [], acc: 0, since: performance.now(), paused: false, noteId: ED.id, cancel: false, lastPeak: 0 };
  rec.ondataavailable = (ev) => { if (ev.data.size) REC.chunks.push(ev.data); };
  rec.onstop = finishRecording;
  rec.start(250);
  const bar = document.createElement("div"); bar.className = "rec-bar"; bar.id = "recBar";
  bar.innerHTML = `<span class="rec-dot"></span><span class="rec-time" id="recTime">0:00</span><div class="rec-wave" id="recWave">${"<i></i>".repeat(28)}</div>
    <button class="ib" id="recPause" title="Pausar" aria-label="Pausar">${ic("pause")}</button>
    <button class="ib stop" id="recStop" title="Concluir gravação">${ic("stop")}Concluir</button>
    <button class="ib" id="recCancel" title="Descartar" aria-label="Descartar gravação">${ic("x")}</button>`;
  $("#pane").appendChild(bar);
  $("#recPause").onclick = () => {
    if (!REC) return;
    if (REC.paused) { REC.rec.resume(); REC.since = performance.now(); REC.paused = false; bar.classList.remove("paused"); $("#recPause").innerHTML = ic("pause"); $("#recPause").title = "Pausar"; }
    else { REC.rec.pause(); REC.acc += performance.now() - REC.since; REC.paused = true; bar.classList.add("paused"); $("#recPause").innerHTML = ic("mic"); $("#recPause").title = "Continuar"; }
  };
  $("#recStop").onclick = () => stopRecording(false);
  $("#recCancel").onclick = () => stopRecording(true);
  const data = new Uint8Array(an.fftSize);
  const tick = () => {
    if (!REC) return;
    const el = (REC.acc + (REC.paused ? 0 : performance.now() - REC.since)) / 1000;
    const tEl = $("#recTime"); if (tEl) tEl.textContent = fmtDur(el);
    an.getByteTimeDomainData(data);
    let sum = 0; for (let i = 0; i < data.length; i++) { const v = (data[i] - 128) / 128; sum += v * v; }
    const lvl = REC.paused ? 0 : Math.min(1, Math.sqrt(sum / data.length) * 4.2);
    const bars = $$("#recWave i"); if (bars.length) { for (let i = 0; i < bars.length - 1; i++) bars[i].style.height = bars[i + 1].style.height; bars[bars.length - 1].style.height = Math.max(10, lvl * 100) + "%"; }
    if (!REC.paused && performance.now() - REC.lastPeak > 90) { REC.peaks.push(lvl); REC.lastPeak = performance.now(); }
    REC.raf = requestAnimationFrame(tick);
  };
  tick();
}
function stopRecording(cancel) {
  if (!REC) return;
  REC.cancel = cancel;
  if (!REC.paused) REC.acc += performance.now() - REC.since;
  REC.rec.state !== "inactive" ? REC.rec.stop() : finishRecording();
}
async function finishRecording() {
  const R = REC; if (!R) return; REC = null;
  cancelAnimationFrame(R.raf);
  R.stream.getTracks().forEach((t) => t.stop()); try { R.ctx.close(); } catch (e) {}
  const bar = $("#recBar"); if (bar) { bar.classList.add("out"); setTimeout(() => bar.remove(), 220); }
  if (R.cancel) { toast("Gravação descartada"); return; }
  const dur = R.acc / 1000;
  if (dur < 0.6 || !R.chunks.length) { toast("Gravação muito curta"); return; }
  const blob = new Blob(R.chunks, { type: "audio/webm" });
  let name;
  try { name = await api.saveAudio(await blob.arrayBuffer(), "webm"); } catch (e) { toast("Não foi possível salvar o áudio."); return; }
  const n = 48, pk = R.peaks.length ? R.peaks : [0];
  const peaks = Array.from({ length: n }, (_, i) => { const a = Math.floor(i * pk.length / n), b2 = Math.max(a + 1, Math.floor((i + 1) * pk.length / n)); let m = 0; for (let j = a; j < b2 && j < pk.length; j++) m = Math.max(m, pk[j]); return m; });
  const html = audioBlockHTML(name, dur, peaks);
  if (ED && ED.id === R.noteId) {
    restoreSel();
    const inBlock = selEl()?.closest("li,h1,h2,h3,blockquote,pre");
    if (inBlock) { let top = inBlock; while (top.parentNode !== ED.doc) top = top.parentNode; const r = document.createRange(); r.setStartAfter(top); r.collapse(true); const sl = getSelection(); sl.removeAllRanges(); sl.addRange(r); }
    document.execCommand("insertHTML", false, html + "<p><br></p>");
    ED.doc.querySelectorAll(".audio-block").forEach((x) => { x.contentEditable = "false"; });
    saveSel(); onDocChange();
  } else {
    const note = S.notes.get(R.noteId); if (!note) return;
    note.html = (note.html || "") + html; note.updated = Date.now(); markNote(note.id);
  }
  if (S.prefs.afterRec === "never") return;
  if (S.prefs.afterRec === "always") { transcribeAudio(R.noteId, name); return; }
  const yes = await ask({ title: "Transcrever a gravação?", icon: "text-wave", text: "O ForeverNote pode transformar o que você falou em texto, logo abaixo do áudio. Tudo acontece no seu computador, sem enviar a gravação para a internet.", ok: "Transcrever", cancel: "Agora não" });
  if (yes) transcribeAudio(R.noteId, name);
}
function audioBlockHTML(file, dur, peaks) {
  const d = new Date();
  const bars = peaks.map((v) => `<b style="height:${Math.round(14 + v * 86)}%"></b>`).join("");
  return `<div class="audio-block" contenteditable="false" data-audio="${esc(file)}" data-dur="${dur.toFixed(2)}"><button class="ab-play" data-act="abplay" title="Ouvir" aria-label="Ouvir gravação"><svg class="i"><use href="#i-play"/></svg></button><div class="ab-mid"><div class="ab-wave" data-act="abseek">${bars}</div><div class="ab-meta"><span class="ab-time">${fmtDur(dur)}</span><span>Gravação · ${d.toLocaleDateString("pt-BR")} ${d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</span><span class="st"><i class="spin"></i>Transcrevendo…</span></div></div><div class="ab-actions"><button data-act="abtrans" title="Transcrever para texto"><svg class="i"><use href="#i-text-wave"/></svg>Transcrever</button><button data-act="abdel" title="Remover áudio" aria-label="Remover áudio"><svg class="i"><use href="#i-trash"/></svg></button></div></div>`;
}

/* player com Web Audio: permite pular para qualquer ponto da gravação */
const PLAYER = { ctx: null, src: null, block: null, file: null, offset: 0, startedAt: 0, playing: false, raf: 0, cache: new Map() };
async function audioBuffer(file) {
  if (PLAYER.cache.has(file)) return PLAYER.cache.get(file);
  const ab = await (await fetch(imgSrc(file))).arrayBuffer();
  PLAYER.ctx = PLAYER.ctx || new AudioContext();
  const buf = await PLAYER.ctx.decodeAudioData(ab);
  PLAYER.cache.set(file, buf); return buf;
}
function paintAudio(block, t, dur) {
  const bars = block.querySelectorAll(".ab-wave b"); const k = dur ? t / dur : 0;
  bars.forEach((b2, i) => b2.classList.toggle("done", (i + 0.5) / bars.length <= k));
  const tm = block.querySelector(".ab-time"); if (tm) tm.textContent = t > 0 ? `${fmtDur(t)} / ${fmtDur(dur)}` : fmtDur(dur);
}
function stopAudio(keep) {
  if (PLAYER.src) { try { PLAYER.src.onended = null; PLAYER.src.stop(); } catch (e) {} PLAYER.src = null; }
  cancelAnimationFrame(PLAYER.raf);
  if (PLAYER.block && !keep) { const pb = PLAYER.block.querySelector(".ab-play"); if (pb) pb.innerHTML = ic("play"); }
  PLAYER.playing = false;
}
async function playAudio(block, from) {
  const file = block.dataset.audio;
  if (PLAYER.block === block && PLAYER.playing && from === undefined) { PLAYER.offset += PLAYER.ctx.currentTime - PLAYER.startedAt; stopAudio(); return; }
  if (PLAYER.block !== block) { stopAudio(); if (PLAYER.block) paintAudio(PLAYER.block, 0, +PLAYER.block.dataset.dur); PLAYER.offset = 0; }
  else stopAudio(true);
  PLAYER.block = block; PLAYER.file = file;
  let buf; try { buf = await audioBuffer(file); } catch (e) { toast("Não foi possível tocar este áudio."); return; }
  if (PLAYER.ctx.state === "suspended") await PLAYER.ctx.resume();
  if (from !== undefined) PLAYER.offset = from;
  if (PLAYER.offset >= buf.duration - 0.05) PLAYER.offset = 0;
  const src = PLAYER.ctx.createBufferSource(); src.buffer = buf; src.connect(PLAYER.ctx.destination);
  src.start(0, PLAYER.offset); PLAYER.src = src; PLAYER.startedAt = PLAYER.ctx.currentTime; PLAYER.playing = true;
  block.dataset.dur = buf.duration.toFixed(2);
  block.querySelector(".ab-play").innerHTML = ic("pause");
  src.onended = () => { stopAudio(); PLAYER.offset = 0; paintAudio(block, 0, buf.duration); };
  const loop = () => { if (!PLAYER.playing) return; paintAudio(block, PLAYER.offset + PLAYER.ctx.currentTime - PLAYER.startedAt, buf.duration); PLAYER.raf = requestAnimationFrame(loop); };
  loop();
}
function seekAudio(block, k) {
  const dur = +block.dataset.dur || 0;
  if (PLAYER.block === block && PLAYER.playing) playAudio(block, k * dur);
  else { if (PLAYER.block !== block) { stopAudio(); PLAYER.block = block; } PLAYER.offset = k * dur; paintAudio(block, k * dur, dur); }
}

/* transcrição local (Whisper) */
async function toWav16k(arrayBuffer) {
  const ac = new AudioContext(); const dec = await ac.decodeAudioData(arrayBuffer.slice(0)); ac.close();
  const rate = 16000, len = Math.max(1, Math.ceil(dec.duration * rate));
  const off = new OfflineAudioContext(1, len, rate); const s2 = off.createBufferSource(); s2.buffer = dec; s2.connect(off.destination); s2.start();
  const d = (await off.startRendering()).getChannelData(0);
  const buf = new ArrayBuffer(44 + d.length * 2), v = new DataView(buf);
  const w = (o, str) => { for (let i = 0; i < str.length; i++) v.setUint8(o + i, str.charCodeAt(i)); };
  w(0, "RIFF"); v.setUint32(4, 36 + d.length * 2, true); w(8, "WAVE"); w(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, d.length * 2, true);
  for (let i = 0; i < d.length; i++) { const x = Math.max(-1, Math.min(1, d[i])); v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true); }
  return buf;
}
function voiceModal() {
  return new Promise((resolve) => {
    let done = false;
    const m = modal(`<div class="m-head"><div class="m-ic">${ic("text-wave")}</div><h2>Ativar a transcrição</h2></div>
      <div class="m-body" id="vBody"><p>Para transformar voz em texto, o ForeverNote precisa baixar uma vez o pacote de reconhecimento de voz em português (cerca de 190 MB).</p>
      <div class="note-tip">${ic("check")}<span>Depois disso, a transcrição funciona mesmo sem internet e suas gravações nunca saem do computador.</span></div></div>
      <div class="m-foot"><span class="grow"></span><button class="btn" id="vNo">Agora não</button><button class="btn primary" id="vGo">Baixar e ativar</button></div>`,
      { onClose: () => { if (!done) { done = true; resolve(false); } } });
    $("#vNo", m).onclick = () => m.close();
    $("#vGo", m).onclick = async () => {
      $("#vBody", m).innerHTML = `<p>Baixando o reconhecimento de voz… Pode continuar usando o app.</p><div class="progress"><i id="vBar"></i></div><div class="progress-txt"><span id="vTxt">Conectando…</span><span id="vPct">0%</span></div>`;
      $("#vGo", m).disabled = true; $("#vGo", m).textContent = "Baixando…"; $("#vNo", m).textContent = "Ocultar";
      try { await api.voiceDownload(); done = true; resolve(true); m.close(); toast("Transcrição ativada"); }
      catch (e) {
        $("#vBody", m).innerHTML = `<p>Não foi possível baixar agora. Confira sua internet e tente de novo.</p><div class="note-tip">${ic("x")}<span>${esc(e.message || e)}</span></div>`;
        $("#vGo", m).disabled = false; $("#vGo", m).textContent = "Tentar de novo"; $("#vNo", m).textContent = "Fechar";
      }
    };
  });
}
if (api.onVoiceProgress) api.onVoiceProgress(({ got, total }) => {
  const bar = $("#vBar"); if (!bar) return;
  const pct = total ? Math.round(got / total * 100) : 0;
  bar.style.width = pct + "%"; $("#vPct").textContent = pct + "%";
  $("#vTxt").textContent = `${(got / 1048576).toFixed(0)} de ${total ? (total / 1048576).toFixed(0) : "?"} MB`;
});
function setAudioState(noteId, file, state) {
  if (!ED || ED.id !== noteId) return;
  const b2 = ED.doc.querySelector(`.audio-block[data-audio="${CSS.escape(file)}"]`);
  if (b2) state ? b2.setAttribute("data-state", state) : b2.removeAttribute("data-state");
}
async function transcribeAudio(noteId, file) {
  if (!api.transcribe) { toast("A transcrição funciona no app instalado no Windows."); return; }
  const st = await api.voiceStatus();
  if (!st.bin) { toast("A ferramenta de transcrição não foi encontrada. Reinstale o app."); return; }
  if (!st.model && !(await voiceModal())) return;
  setAudioState(noteId, file, "busy");
  try {
    const raw = await (await fetch(imgSrc(file))).arrayBuffer();
    const text = await api.transcribe(await toWav16k(raw), S.prefs.lang || "pt");
    setAudioState(noteId, file, "");
    insertTranscript(noteId, file, text || "Não consegui entender a fala nesta gravação.");
    toast("Transcrição pronta");
  } catch (e) { setAudioState(noteId, file, ""); toast(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, "")); }
}
function insertTranscript(noteId, file, text) {
  const sel = `.audio-block[data-audio="${CSS.escape(file)}"]`;
  if (ED && ED.id === noteId) {
    const b2 = ED.doc.querySelector(sel); const p = document.createElement("p"); p.className = "transcript"; p.textContent = text;
    if (b2) b2.after(p); else ED.doc.appendChild(p);
    onDocChange(); setTimeout(() => { p.removeAttribute("class"); onDocChange(); }, 900);
    return;
  }
  const n = S.notes.get(noteId); if (!n) return;
  const tmp = inertDiv(n.html || "");
  const b2 = tmp.querySelector(sel); const p = document.createElement("p"); p.textContent = text;
  if (b2) b2.after(p); else tmp.appendChild(p);
  n.html = tmp.innerHTML; n.text = tmp.innerText; n.updated = Date.now(); markNote(n.id); renderList();
}

/* =========================================================
   Revisão de texto: regras do app + dicionário do Windows + LanguageTool
   ========================================================= */
const KIND = { ort: "Ortografia", gra: "Gramática", pon: "Pontuação", est: "Estilo", gir: "Gíria ou abreviação" };
/* gírias, abreviações de internet e palavras sem acento que são comuns no português do Brasil */
const SLANG = {
  nois: ["nós"], nóis: ["nós"], noiz: ["nós"], ta: ["tá", "está"], to: ["tô", "estou"], tava: ["estava"], tavam: ["estavam"], tamo: ["estamos", "tamo"],
  tlg: ["tá ligado"], tlgd: ["tá ligado"], vc: ["você"], vcs: ["vocês"], cê: null, pq: ["porque", "por que", "por quê"], q: ["que"], oq: ["o que"], oque: ["o que"],
  tb: ["também"], tbm: ["também"], tmb: ["também"], tbem: ["também"], mt: ["muito", "muita"], mto: ["muito"], mts: ["muitos", "muitas"], mta: ["muita"],
  blz: ["beleza"], vlw: ["valeu"], tmj: ["tamo junto"], pfv: ["por favor"], pfvr: ["por favor"], obg: ["obrigado", "obrigada"], msm: ["mesmo"],
  cmg: ["comigo"], ctg: ["contigo"], hj: ["hoje"], td: ["tudo"], tds: ["todos"], ñ: ["não"], nd: ["nada"], agr: ["agora"], dps: ["depois"], dpois: ["depois"],
  kd: ["cadê"], cade: ["cadê"], fds: ["fim de semana"], sdds: ["saudades"], qnd: ["quando"], qdo: ["quando"], qm: ["quem"], ngm: ["ninguém"], alg: ["alguém"],
  vdd: ["verdade"], fzr: ["fazer"], smp: ["sempre"], qlqr: ["qualquer"], qlq: ["qualquer"], dms: ["demais"], rlx: ["relaxa"], pdc: ["pode crer"], flw: ["falou"],
  bjs: ["beijos"], abs: ["abraços"], msg: ["mensagem"], msgs: ["mensagens"], sla: ["sei lá"], pprt: ["papo reto"], mds: ["meu Deus"], aki: ["aqui"], eh: ["é"],
  neh: ["né"], ne: ["né"], vamo: ["vamos"], ja: ["já"], so: ["só"], ate: ["até"], pra: null, pro: null, voce: ["você"], voces: ["vocês"], nao: ["não"], entao: ["então"],
  tambem: ["também"], porem: ["porém"], alem: ["além"], ninguem: ["ninguém"], alguem: ["alguém"], mae: ["mãe"], irmao: ["irmão"], amanha: ["amanhã"], manha: ["manhã"],
  ola: ["olá"], informacao: ["informação"], informacoes: ["informações"], atencao: ["atenção"], opcao: ["opção"], opcoes: ["opções"], video: ["vídeo"], videos: ["vídeos"],
  musica: ["música"], musicas: ["músicas"], proximo: ["próximo"], proxima: ["próxima"], ultimo: ["último"], ultima: ["última"], numero: ["número"], pagina: ["página"],
  titulo: ["título"], possivel: ["possível"], impossivel: ["impossível"], facil: ["fácil"], dificil: ["difícil"], rapido: ["rápido"], rapida: ["rápida"], unico: ["único"],
  unica: ["única"], publico: ["público"], historia: ["história"], maiuscula: ["maiúscula"], minuscula: ["minúscula"], virgula: ["vírgula"], codigo: ["código"],
  saude: ["saúde"], conteudo: ["conteúdo"], horario: ["horário"], experiencia: ["experiência"], audio: ["áudio"], audios: ["áudios"], tecnico: ["técnico"],
  pratico: ["prático"], otimo: ["ótimo"], otima: ["ótima"], obvio: ["óbvio"], inicio: ["início"], logico: ["lógico"], serie: ["série"], especifico: ["específico"],
  basico: ["básico"], automatico: ["automático"], ai: ["aí"], la: ["lá"], ce: ["cê", "você"], voo: null, tao: ["tão"], sao: ["são"], pao: ["pão"], mao: ["mão"], nos: null
};
const SLANG_KIND = (w) => (/^(ta|to|tava|tavam|nois|nóis|noiz|ja|so|ate|ai|la|ce|tao|sao|pao|mao|eh|neh|ne|aki|cade)$/.test(w) || !/^[bcdfghjklmnpqrstvwxyzñ]+$/.test(w) ? "ort" : "gir");
const deacc = (x) => String(x).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
function lev(a, b) { const m = a.length, n = b.length; if (!m) return n; if (!n) return m; let prev = Array.from({ length: n + 1 }, (_, j) => j); for (let i = 1; i <= m; i++) { const cur = [i]; for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; } return prev[n]; }
/* reordena sugestões: primeiro as que só mudam o acento, depois as mais parecidas */
function rankFixes(word, cands) {
  const w = deacc(word);
  const score = (c) => { const d = deacc(c); if (d === w) return -10; let sc = lev(w, d); if (d[0] !== w[0]) sc += 1.5; sc += Math.abs(d.length - w.length) * 0.4; if (/\s/.test(c) && !/\s/.test(word)) sc += 1; return sc; };
  return [...new Set(cands.filter(Boolean))].map((c, i) => ({ c, s: score(c) + i * 0.05 })).sort((a, b) => a.s - b.s).map((x) => x.c);
}
const matchCase = (orig, rep, cap) => (cap || /^\p{Lu}/u.test(orig) ? rep.charAt(0).toUpperCase() + rep.slice(1) : rep);
function slangIssues(text) {
  const out = []; const re = /(?<![\p{L}\d@/.:_-])[\p{L}]+(?![\p{L}\d@_-]|\.\w)/gu; let m;
  while ((m = re.exec(text))) {
    const w = m[0], low = w.toLowerCase();
    if (!SLANG[low] || S.prefs.myWords?.includes(low)) continue;
    if (w.length > 1 && w === w.toUpperCase() && low !== "ñ") continue;
    const cap = sentenceStartAt(text, m.index);
    const fixes = SLANG[low].map((r) => matchCase(w, r, cap));
    const kind = SLANG_KIND(low);
    out.push({ offset: m.index, length: w.length, replacement: fixes[0], alts: fixes.slice(1), message: kind === "gir" ? `Abreviação de “${SLANG[low][0]}”.` : `O certo é “${SLANG[low][0]}”${SLANG[low][1] ? ` (ou “${SLANG[low][1]}”)` : ""}.`, kind, prio: 3 });
  }
  return out;
}
const ltKind = (k) => (k === "misspelling" ? "ort" : k === "typographical" || k === "whitespace" ? "pon" : k === "style" || k === "locale-violation" ? "est" : "gra");
const COMMON = { voce: "você", voces: "vocês", nao: "não", entao: "então", tambem: "também", porem: "porém", alem: "além", ninguem: "ninguém", alguem: "alguém", ate: null, tem: null, sao: null, vai: null, ja: null, so: null, mae: "mãe", pai: null, irmao: "irmão", amanha: "amanhã", manha: "manhã", ola: "olá", obrigado: null, voltarei: null, informacao: "informação", informacoes: "informações", atencao: "atenção", opcao: "opção", opcoes: "opções", video: "vídeo", videos: "vídeos", musica: "música", musicas: "músicas", proximo: "próximo", proxima: "próxima", ultimo: "último", ultima: "última", numero: "número", pagina: "página", titulo: "título", possivel: "possível", impossivel: "impossível", facil: "fácil", dificil: "difícil", rapido: "rápido", unico: "único", unica: "única", publico: "público", historia: "história", maiuscula: "maiúscula", minuscula: "minúscula", virgula: "vírgula", codigo: "código", rapida: "rápida", saude: "saúde", conteudo: "conteúdo", horario: "horário", experiencia: "experiência", audio: "áudio", audios: "áudios", tecnico: "técnico", pratico: "prático", otimo: "ótimo", otima: "ótima", obvio: "óbvio", inicio: "início", logico: "lógico", serie: "série", especifico: "específico", basico: "básico", automatico: "automático" };
const ABBR = /(^|\s)(sr|sra|srta|dr|dra|prof|profa|etc|ex|obs|pág|p|av|nº|vs|aprox)\.\s*$/i;
function sentenceStartAt(text, i) {
  let j = i - 1; while (j >= 0 && (text[j] === " " || text[j] === "\u00a0")) j--;
  if (j < 0 || text[j] === "\n") return true;
  if (!/[.!?…]/.test(text[j])) return false;
  const before = text.slice(Math.max(0, j - 12), j + 1);
  if (ABBR.test(before) || /\d\.$/.test(before) || /(https?:|www\.|@)\S*$/.test(text.slice(Math.max(0, j - 60), j + 1))) return false;
  return true;
}
function localIssues(text) {
  const out = [], add = (offset, length, replacement, message, kind) => out.push({ offset, length, replacement, message, kind });
  const inUrl = (i) => { const st = text.lastIndexOf(" ", i) + 1, en = text.indexOf(" ", i); const tok = text.slice(st, en < 0 ? undefined : en); return /:\/\/|www\.|@|\.(com|br|net|org|io|gg)\b/i.test(tok); };
  let m;
  const R = (re, fn) => { re.lastIndex = 0; while ((m = re.exec(text))) fn(m); };
  R(/[ \u00a0]{2,}/g, (x) => { if (x.index > 0 && text[x.index - 1] !== "\n") add(x.index, x[0].length, " ", "Espaço duplo entre palavras.", "pon"); });
  R(/(\S)([ \u00a0]+)([,.;:!?…])(?![.\w])/g, (x) => add(x.index + 1, x[2].length, "", "Sem espaço antes da pontuação.", "pon"));
  R(/([,;:])(?=[A-Za-zÀ-ÿ])/g, (x) => { if (!inUrl(x.index) && !/\d/.test(text[x.index - 1] || "")) add(x.index, 1, x[1] + " ", "Falta um espaço depois da pontuação.", "pon"); });
  R(/(\p{Ll}{2,})([.!?])(\p{L})(?=\p{L}{2})/gu, (x) => { if (!inUrl(x.index)) add(x.index + x[1].length, 1, x[2] + " ", "Falta um espaço depois do ponto.", "pon"); });
  R(/\b(\p{L}{2,})([ \u00a0]+)\1\b/giu, (x) => { if (x[1].toLowerCase() !== "que" || true) add(x.index, x[0].length, x[1], "Palavra repetida.", "gra"); });
  R(/(\p{Ll})/gu, (x) => { if (sentenceStartAt(text, x.index) && !inUrl(x.index)) add(x.index, 1, x[1].toUpperCase(), "Frases começam com letra maiúscula.", "pon"); });
  return out;
}
function spellIssues(text) {
  if (!api.misspelled) return [];
  const out = []; const re = /(?<![\p{L}\d@/.:_-])\p{L}{3,}(?![\p{L}\d@_-]|\.\w)/gu; let m, n = 0;
  while ((m = re.exec(text)) && n < 1500) {
    n++; const w = m[0];
    if (w === w.toUpperCase()) continue;
    if (/^\p{Lu}/u.test(w) && !sentenceStartAt(text, m.index)) continue;
    if (SLANG[w.toLowerCase()] !== undefined || S.prefs.myWords?.includes(w.toLowerCase()) || !api.misspelled(w)) continue;
    const sug = rankFixes(w, (api.suggest(w) || []).filter((x) => x && x !== w));
    if (sug.length && sentenceStartAt(text, m.index)) sug[0] = sug[0][0].toUpperCase() + sug[0].slice(1);
    if (sug.length) out.push({ offset: m.index, length: w.length, replacement: sug[0], alts: sug.slice(1, 4), message: "Palavra não encontrada no dicionário.", kind: "ort" });
  }
  return out;
}
function collectText(range) {
  const segs = []; let text = "", lastBlock = null;
  const skip = (n) => n.parentElement && n.parentElement.closest(".audio-block,a.note-link,pre,code");
  const w = document.createTreeWalker(ED.doc, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = w.nextNode())) {
    if (!range.intersectsNode(node) || skip(node)) continue;
    let st = 0, en = node.textContent.length;
    if (node === range.startContainer) st = range.startOffset;
    if (node === range.endContainer) en = range.endOffset;
    if (en <= st) continue;
    const blk = node.parentElement.closest("p,li,h1,h2,h3,blockquote,td,th,div") || ED.doc;
    if (lastBlock && blk !== lastBlock) text += "\n";
    lastBlock = blk;
    segs.push({ node, nodeStart: st, len: en - st, textStart: text.length });
    text += node.textContent.slice(st, en);
  }
  return { text, segs };
}
function posAt(segs, o, isEnd) {
  for (const s2 of segs) { if (o >= s2.textStart && (o < s2.textStart + s2.len || (isEnd && o === s2.textStart + s2.len))) return [s2.node, s2.nodeStart + (o - s2.textStart)]; }
  return null;
}
let REV = null;
async function proofText(scope) {
  if (!ED || ED.doc.contentEditable !== "true") { toast("Abra uma nota para corrigir."); return; }
  const sel = getSelection();
  let range, partial = false;
  if (scope !== "all" && sel.rangeCount && !sel.isCollapsed && inDoc(sel.anchorNode) && inDoc(sel.focusNode)) { range = sel.getRangeAt(0).cloneRange(); partial = true; }
  else { range = document.createRange(); range.selectNodeContents(ED.doc); }
  const { text, segs } = collectText(range);
  if (!text.trim()) { toast(partial ? "Selecione um trecho com texto." : "A nota ainda não tem texto para corrigir."); return; }
  if (S.prefs.proofOnline === null && api.grammar) {
    const yes = await ask({ title: "Revisão mais completa?", icon: "proof", text: "O ForeverNote corrige espaços, pontuação, maiúsculas e ortografia no próprio computador. Para revisar também gramática e concordância, ele pode usar o serviço gratuito <b>LanguageTool</b>, enviando só o trecho revisado. Você pode mudar isso depois em Configurações › Editor.", ok: "Usar também online", cancel: "Só no computador" });
    S.prefs.proofOnline = !!yes; savePrefs();
  }
  const btn = $(".tb.proof"); btn && btn.classList.add("busy");
  openReview(partial);
  let issues = [...slangIssues(text), ...localIssues(text), ...spellIssues(text)], online = false, onlineErr = "";
  if (S.prefs.proofOnline && api.grammar) {
    try { const lt = await api.grammar(text, { pt: "pt-BR", en: "en-US", es: "es" }[S.prefs.lang] || "pt-BR"); issues = [...lt.map((x) => {
      const k = ltKind(x.kind), orig = text.substr(x.offset, x.length);
      if (k === "ort") { if (S.prefs.myWords?.includes(orig.toLowerCase())) return null; const all = rankFixes(orig, [x.replacement, ...(x.alts || [])]); return { ...x, replacement: all[0], alts: all.slice(1, 5), kind: k, online: true, prio: 2 }; }
      return { ...x, alts: (x.alts || []).slice(0, 4), kind: k, online: true, prio: 2 };
    }).filter(Boolean), ...issues]; online = true; }
    catch (e) { onlineErr = /limite/.test(String(e)) ? "Limite da revisão online atingido. Tente em alguns minutos." : "Sem conexão com a revisão online. Usei só a revisão do computador."; }
  }
  btn && btn.classList.remove("busy");
  if (!REV) return;
  issues.sort((a, b) => a.offset - b.offset || b.length - a.length || (b.prio || 0) - (a.prio || 0));
  const bySpan = new Map(); issues.forEach((x) => { const k = x.offset + ":" + x.length; const cur = bySpan.get(k); if (!cur || (x.prio || 0) > (cur.prio || 0)) bySpan.set(k, x); });
  issues = issues.filter((x) => bySpan.get(x.offset + ":" + x.length) === x);
  const kept = []; let lastEnd = -1;
  for (const it of issues) {
    if (it.offset < lastEnd) continue;
    const orig = text.slice(it.offset, it.offset + it.length);
    if (orig === it.replacement || orig.includes("\n")) continue;
    const a = posAt(segs, it.offset, false), b2 = posAt(segs, it.offset + it.length, true);
    if (!a || !b2) continue;
    const r = document.createRange(); try { r.setStart(a[0], a[1]); r.setEnd(b2[0], b2[1]); } catch (e) { continue; }
    kept.push({ ...it, orig, range: r }); lastEnd = it.offset + Math.max(1, it.length);
  }
  REV.items = kept; REV.online = online; REV.onlineErr = onlineErr;
  renderReview();
}
function openReview(partial) {
  closeReview(true);
  const el = document.createElement("div"); el.className = "review"; el.id = "review";
  el.innerHTML = `<div class="rv-head"><span class="rv-ic">${ic("proof")}</span><b>Revisão${partial ? " do trecho" : ""}</b><span class="rv-count" id="rvCount" hidden>0</span><button class="ib sm" id="rvClose" aria-label="Fechar revisão">${ic("x")}</button></div><div class="rv-busy"><i class="spin"></i>Revisando o texto…</div>`;
  $("#pane").appendChild(el); $("#pane").classList.add("reviewing");
  REV = { el, items: [] };
}
function paintReviewMarks(cur) {
  if (!CSS.highlights || !REV) return;
  const valid = REV.items.filter((x) => !x.done && x.range.toString() === x.orig);
  valid.length ? CSS.highlights.set("rev", new Highlight(...valid.map((x) => x.range))) : CSS.highlights.delete("rev");
  cur && cur.range.toString() === cur.orig ? CSS.highlights.set("rev-atual", new Highlight(cur.range)) : CSS.highlights.delete("rev-atual");
}
function renderReview() {
  const el = REV.el; const left = REV.items.filter((x) => !x.done);
  const cnt = $("#rvCount", el); cnt.hidden = !left.length; cnt.textContent = left.length;
  el.querySelector(".rv-busy, .rv-tools, .rv-list, .rv-done, .rv-foot")?.remove(); $$(".rv-tools,.rv-list,.rv-done,.rv-foot", el).forEach((x) => x.remove());
  const foot = `<div class="rv-foot">${REV.onlineErr ? esc(REV.onlineErr) : REV.online ? "Revisado no computador e com LanguageTool" : `Revisado no computador${api.grammar && !S.prefs.proofOnline ? ` · <button id="rvOnline">Ativar revisão online</button>` : ""}`}</div>`;
  if (!left.length) {
    el.insertAdjacentHTML("beforeend", `<div class="rv-done"><svg viewBox="0 0 72 72"><circle cx="36" cy="36" r="34"/><path d="M22 37l9.5 9.5L51 27"/></svg><b>${REV.items.length ? "Tudo corrigido!" : "Tudo certo!"}</b><span>${REV.items.length ? "Todas as sugestões foram aplicadas ou ignoradas." : "Não encontrei erros neste texto."}</span></div>${foot}`);
    const b = $(".tb.proof"); if (b) { b.classList.remove("done"); void b.offsetWidth; b.classList.add("done"); }
    paintReviewMarks(); clearTimeout(REV.t); REV.t = setTimeout(() => closeReview(), REV.items.length ? 1600 : 2200);
    return;
  }
  el.insertAdjacentHTML("beforeend", `<div class="rv-tools"><button class="btn primary" id="rvAll">${ic("check")}Corrigir tudo</button><button class="btn" id="rvSkipAll">Ignorar tudo</button></div>
    <div class="rv-list">${REV.items.map((x, i) => x.done ? "" : `<div class="rv-card" data-ri="${i}" style="--i:${Math.min(i, 12)}"><span class="rv-kind k-${x.kind}">${KIND[x.kind]}</span>
      <div class="rv-fix"><s>${esc(vis(x.orig))}</s>${ic("chev-r")}<b>${esc(x.replacement === "" ? "(remover espaço)" : vis(x.replacement))}</b></div>
      ${x.message ? `<div class="rv-msg">${esc(x.message)}</div>` : ""}
      ${x.alts && x.alts.length ? `<div class="rv-alts"><span>Ou:</span>${x.alts.map((a) => `<button data-rv="alt" data-ri="${i}" data-alt="${esc(a)}">${esc(a)}</button>`).join("")}</div>` : ""}
      <div class="rv-acts"><button class="ok" data-rv="apply" data-ri="${i}">${ic("check")}Aplicar</button><button class="no" data-rv="skip" data-ri="${i}">Ignorar</button>${x.kind === "ort" || x.kind === "gir" ? `<button class="no" data-rv="learn" data-ri="${i}" title="Nunca mais marcar esta palavra">Manter sempre</button>` : ""}</div></div>`).join("")}</div>${foot}`);
  paintReviewMarks();
}
function vis(t) { t = t.length > 42 ? t.slice(0, 42) + "…" : t; return t.trim() !== t || !t.trim() ? t.replace(/[ \u00a0]/g, "␣") : t; }
function applyIssue(x) {
  if (x.done) return false;
  x.done = true;
  if (x.range.toString() !== x.orig) return false;
  const tn = document.createTextNode(x.replacement);
  x.range.deleteContents(); if (x.replacement) x.range.insertNode(tn);
  return true;
}
function dismissCard(i, applied) {
  const card = $(`.rv-card[data-ri="${i}"]`, REV.el);
  const after = () => { if (!REV) return; if (!REV.items.some((x) => !x.done)) renderReview(); else { const c = $("#rvCount", REV.el); c.textContent = REV.items.filter((x) => !x.done).length; paintReviewMarks(); } };
  if (card) { card.classList.add("gone"); setTimeout(() => { card.remove(); after(); }, 280); } else after();
  if (applied) onDocChange();
}
function closeReview(instant) {
  if (!REV) return;
  const el = REV.el; clearTimeout(REV.t); REV = null; $("#pane")?.classList.remove("reviewing");
  if (CSS.highlights) { CSS.highlights.delete("rev"); CSS.highlights.delete("rev-atual"); }
  if (instant) el.remove(); else { el.classList.add("out"); setTimeout(() => el.remove(), 250); }
}
document.addEventListener("click", (e) => {
  if (!REV || !REV.el.contains(e.target)) return;
  const t = e.target.closest("button,[data-ri]"); if (!t) return;
  if (t.id === "rvClose") return closeReview();
  if (t.id === "rvOnline") { S.prefs.proofOnline = true; savePrefs(); closeReview(true); proofText(); return; }
  if (t.id === "rvAll") {
    let n = 0; [...REV.items].reverse().forEach((x) => { if (applyIssue(x)) n++; });
    onDocChange(); renderReview(); toast(n ? `${plural(n, "correção aplicada", "correções aplicadas")}` : "Nada para aplicar"); return;
  }
  if (t.id === "rvSkipAll") { REV.items.forEach((x) => (x.done = true)); renderReview(); return; }
  const i = +t.dataset.ri; const x = REV.items[i]; if (!x) return;
  if (t.dataset.rv === "apply") { const ok = applyIssue(x); dismissCard(i, ok); if (!ok) toast("Esse trecho mudou. Revise de novo."); return; }
  if (t.dataset.rv === "skip") { x.done = true; dismissCard(i, false); return; }
  if (t.dataset.rv === "alt") { x.replacement = t.dataset.alt; const ok = applyIssue(x); dismissCard(i, ok); return; }
  if (t.dataset.rv === "learn") {
    const w = x.orig.toLowerCase(); S.prefs.myWords = [...new Set([...(S.prefs.myWords || []), w])]; savePrefs();
    REV.items.forEach((y, j) => { if (!y.done && y.orig.toLowerCase() === w && (y.kind === "ort" || y.kind === "gir")) { y.done = true; dismissCard(j, false); } });
    toast(`“${x.orig}” não será mais marcada`); return;
  }
  $$(".rv-card.cur", REV.el).forEach((c) => c.classList.remove("cur")); t.classList.add("cur");
  paintReviewMarks(x);
  const rr = x.range.getBoundingClientRect(), sc = $("#edScroll"), sr = sc.getBoundingClientRect();
  if (rr.top < sr.top + 40 || rr.bottom > sr.bottom - 40) sc.scrollTo({ top: sc.scrollTop + rr.top - sr.top - sr.height / 3, behavior: "smooth" });
});
document.addEventListener("mouseover", (e) => { if (!REV) return; const c = e.target.closest?.(".rv-card"); if (c && REV.el.contains(c)) paintReviewMarks(REV.items[+c.dataset.ri]); });
if (api.onProof) api.onProof((v) => proofText(v === "all" ? "all" : undefined));

/* nota rápida (janela da bandeja) */
function textToHTML(t) {
  const link = (x) => esc(x).replace(/((?:https?:\/\/|www\.)[^\s<]+[^\s<.,;:!?)"'])/g, (u) => `<a href="${u.startsWith("www.") ? "https://" + u : u}">${u}</a>`);
  return t.split(/\r?\n/).map((l) => (l.trim() ? `<p>${link(l)}</p>` : "<p><br></p>")).join("").replace(/^(<p><br><\/p>)+|(<p><br><\/p>)+$/g, "");
}
if (api.onQuick) {
  api.onQuick("add", ({ text, nb, rid, audios }) => {
    const lines = (text || "").split(/\r?\n/); const i = lines.findIndex((l) => l.trim());
    let title = i < 0 ? "Gravação de voz" : (lines[i] || "").trim(), rest = i < 0 ? "" : lines.slice(i + 1).join("\n");
    if (title.length > 120) { rest = title + "\n" + rest; title = title.slice(0, 60).replace(/\s+\S*$/, "") + "…"; }
    const now = Date.now(), nbId = S.nbs.has(nb) ? nb : defaultNb();
    let html = textToHTML(rest.replace(/^\s*\n/, ""));
    (audios || []).forEach((a) => { html += audioBlockHTML(a.file, a.dur || 0, a.peaks || Array(48).fill(.2)) + "<p><br></p>"; });
    const tmp = inertDiv(html);
    const n = { id: uid("nt_"), nb: nbId, title, html, text: tmp.innerText, tags: [], prio: 0, reminder: null, reminderDone: false, fav: false, trashed: false, created: now, updated: now };
    S.notes.set(n.id, n); markNote(n.id); flushSave();
    renderSidebar(); renderList(); $(`.card[data-note="${n.id}"]`)?.classList.add("fresh");
    api.quickAdded({ rid, id: n.id, nbName: nbName(nbId) });
  });
  api.onQuick("open", (id) => { if (id && S.notes.has(id)) openNote(id, { newTab: true }); });
  api.onQuick("new", () => newNote());
}

/* ---------- atualização automática ---------- */
const appVer = () => { try { return (api.appVersion && api.appVersion()) || "2.2"; } catch (e) { return "2.2"; } };
const fmtMB = (b) => (b ? (b / 1048576).toFixed(0) + " MB" : "");
let updInfo = null, updating = false, updLater = null;
function escNotes(s) {
  return esc(String(s || "").trim()).split(/\r?\n/).filter((l) => l.trim()).slice(0, 8)
    .map((l) => `<div class="upd-li">${l.replace(/^[-*•]\s*/, "")}</div>`).join("") || "";
}
if (api.onUpdateAvailable) api.onUpdateAvailable((info) => {
  if (!info || !info.version || updating) return;
  /* o app procura de tempos em tempos: não repete o aviso já aberto nem o que você dispensou hoje */
  if ($("#updateBanner") && updInfo && updInfo.version === info.version) return;
  if (updLater && updLater.v === info.version && Date.now() - updLater.t < 864e5) return;
  updInfo = info; showUpdateBanner(info);
});
if (api.onUpdateProgress) api.onUpdateProgress(({ step, got, total }) => {
  const bar = $("#updBar"), txt = $("#updStep"); if (!bar || !txt) return;
  const mb = (n) => (n / 1048576).toFixed(1).replace(".", ",") + " MB";
  if (step === "baixar") { txt.textContent = total ? `Baixando… ${mb(got)} de ${mb(total)}` : `Baixando… ${mb(got)}`; bar.classList.toggle("ind", !total); if (total) bar.style.width = Math.round(got / total * 85) + "%"; }
  else { bar.classList.remove("ind"); bar.style.width = step === "instalar" ? "93%" : "100%"; txt.textContent = step === "instalar" ? "Instalando…" : "Reabrindo o ForeverNote…"; }
});
function showUpdateBanner(info) {
  $("#updateBanner")?.remove();
  const b = document.createElement("div");
  b.id = "updateBanner"; b.className = "update-banner";
  b.innerHTML = `<div class="ub-ic">${ic("restore")}</div>
    <div class="ub-txt"><b>Nova versão ${esc(info.version)} disponível</b><span>Clique para atualizar sozinho, sem baixar nada à mão.</span></div>
    ${info.notes ? `<button class="ub-link" data-ua="notes">Novidades</button>` : ""}
    <button class="btn primary" data-ua="go">${ic("restore")}Atualizar</button>
    <button class="ib sm" data-ua="later" title="Agora não" aria-label="Agora não">${ic("x")}</button>`;
  document.body.appendChild(b);
  b.addEventListener("click", (e) => {
    const a = e.target.closest("[data-ua]"); if (!a) return;
    if (a.dataset.ua === "later") { updLater = { v: info.version, t: Date.now() }; b.classList.add("out"); setTimeout(() => b.remove(), 250); }
    else if (a.dataset.ua === "notes") updateNotesModal(info);
    else if (a.dataset.ua === "go") runUpdate(info);
  });
}
function updateNotesModal(info) {
  modal(`<div class="m-head"><div class="m-ic">${ic("restore")}</div><h2>Novidades da versão ${esc(info.version)}</h2><button class="ib" data-close-upd aria-label="Fechar">${ic("x")}</button></div>
    <div class="m-body"><div class="upd-notes">${escNotes(info.notes) || "<span style='color:var(--muted)'>Sem descrição.</span>"}</div></div>
    <div class="m-foot"><span class="grow"></span><button class="btn primary" data-ua2="go">${ic("restore")}Atualizar agora</button></div>`).addEventListener("click", function (e) {
    if (e.target.closest("[data-close-upd]")) this.close();
    if (e.target.closest("[data-ua2=go]")) { this.close(); runUpdate(info); }
  });
}
async function runUpdate(info) {
  if (updating) return; updating = true;
  if (!api.installUpdate) { toast("Atualização automática indisponível nesta versão."); updating = false; return; }
  $("#updateBanner")?.remove();
  const o = document.createElement("div"); o.className = "scrim upd-scrim"; o.close = () => {};
  o.innerHTML = `<div class="upd-card" role="alertdialog" aria-label="Atualizando"><img src="${ICON}" alt=""><b>Atualizando para a versão ${esc(info.version)}</b>
    <span id="updStep" role="status">Preparando…</span><div class="ub-progress"><i id="updBar" class="ind"></i></div><small>O app reabre sozinho. Suas notas estão salvas.</small></div>`;
  document.body.appendChild(o); document.activeElement?.blur?.();
  let r; try { await flushSave(); r = await api.installUpdate(info); } catch (e) { r = { error: e.message }; }
  if (r && r.error) {
    updating = false;
    o.classList.add("closing"); setTimeout(() => o.remove(), 160);
    toast("Não consegui atualizar agora: " + r.error + ". Tente de novo mais tarde.");
  }
  /* se deu ok, o app fecha sozinho pra instalar */
}
function checkForUpdate(btn, m) {
  if (!api.checkUpdate) return;
  const info = $("#sUpdInfo", m); if (!info) return;
  btn.disabled = true; const old = btn.innerHTML; btn.innerHTML = `${ic("restore")}Procurando…`;
  api.checkUpdate().then((r) => {
    btn.disabled = false; btn.innerHTML = old; info.hidden = false;
    if (!r) { info.className = "upd-info ok"; info.innerHTML = `${ic("check")}Você já está na versão mais recente (${esc(appVer())}).`; }
    else if (r.error) { info.className = "upd-info"; info.innerHTML = `Não consegui verificar agora. Tente mais tarde.`; }
    else { info.className = "upd-info new"; info.innerHTML = `${ic("restore")}<div><b>Versão ${esc(r.version)} disponível!</b></div><button class="btn primary sm" id="sUpdGo">Atualizar</button>`; $("#sUpdGo", info).onclick = () => { m.close(); runUpdate(r); }; }
  });
}

/* =========================================================
   Popovers, menus, modais, avisos
   ========================================================= */
let popEl = null, popAnchor = null;
function closePop() {
  closeSub(); calClose();
  if (!popEl) return;
  const p = popEl; popEl = null; popAnchor = null;
  p.classList.add("closing"); setTimeout(() => p.remove(), 140);
}
function popover(anchor, html, o = {}) {
  closePop();
  const p = document.createElement("div"); p.className = "pop"; p.innerHTML = html;
  p.addEventListener("mousedown", (e) => { if (!e.target.closest("input,textarea,select,label")) e.preventDefault(); });
  document.body.appendChild(p); popEl = p; popAnchor = anchor;
  const r = anchor.getBoundingClientRect();
  let left = o.right ? r.right - p.offsetWidth : r.left;
  left = Math.max(8, Math.min(left, innerWidth - p.offsetWidth - 8));
  let top = r.bottom + 6;
  if (top + p.offsetHeight > innerHeight - 8) { top = r.top - p.offsetHeight - 6; p.style.transformOrigin = "bottom left"; }
  p.style.left = left + "px"; p.style.top = Math.max(8, top) + "px";
  return p;
}
function menu(anchor, items, o) {
  const html = items.map((it, i) => it === "-" ? "<hr>" : it.h ? `<div class="pop-h">${esc(it.h)}</div>` :
    `<button class="mi${it.danger ? " danger" : ""}${it.active ? " active" : ""}${it.big ? " big" : ""}" data-mi="${i}" ${it.style ? `style="${it.style}"` : ""}>${it.icon ? ic(it.icon) : ""}${it.html || esc(it.label)}${it.k ? `<span class="k">${it.k}</span>` : ""}${it.checked ? ic("check", "ck") : ""}</button>`).join("");
  const p = popover(anchor, html, o);
  p.onclick = (e) => { const b = e.target.closest("[data-mi]"); if (!b) return; const it = items[+b.dataset.mi]; if (!it.keep) closePop(); it.run && it.run(); };
  return p;
}
function modal(html, o = {}) {
  closePop();
  const L = $("#layer");
  const sc = document.createElement("div"); sc.className = "scrim";
  sc.innerHTML = `<div class="modal${o.wide ? " wide" : ""}" role="dialog" aria-modal="true" tabindex="-1">${html}</div>`;
  L.appendChild(sc);
  const close = () => { if (sc.classList.contains("closing")) return; sc.classList.add("closing"); setTimeout(() => sc.remove(), 160); o.onClose && o.onClose(); };
  sc.addEventListener("mousedown", (e) => { if (e.target === sc) close(); });
  sc.close = close;
  setTimeout(() => (sc.querySelector("[autofocus]") || sc.querySelector("input,button.primary") || sc.querySelector(".modal"))?.focus({ preventScroll: true }), 40);
  return sc;
}
function ask({ title, text, ok = "OK", cancel = "Cancelar", danger, icon = "notes", input, value = "", extra = "" }) {
  return new Promise((res) => {
    let done = false;
    const m = modal(`<form id="askF"><div class="m-head"><div class="m-ic">${ic(icon)}</div><h2>${esc(title)}</h2></div>
      <div class="m-body">${text ? `<p>${text}</p>` : ""}${input ? `<input class="field" id="askIn" value="${esc(value)}" placeholder="${esc(input)}" autocomplete="off" autofocus>` : ""}${extra}</div>
      <div class="m-foot"><span class="grow"></span><button type="button" class="btn" id="askNo">${esc(cancel)}</button><button class="btn ${danger ? "danger solid" : "primary"}">${esc(ok)}</button></div></form>`,
      { onClose: () => { if (!done) { done = true; res(input ? null : false); } } });
    $("#askNo", m).onclick = () => m.close();
    $("#askF", m).onsubmit = (e) => { e.preventDefault(); const v = input ? $("#askIn", m).value.trim() : true; const ex = m.querySelector("[data-extra]"); done = true; res(ex ? { v, extra: ex.value } : v); m.close(); };
    if (input) setTimeout(() => $("#askIn", m)?.select(), 50);
  });
}
function toast(msg, action) {
  let w = $(".toast-w"); if (!w) { w = document.createElement("div"); w.className = "toast-w"; document.body.appendChild(w); }
  const t = document.createElement("div"); t.className = "toast"; t.setAttribute("role", "status");
  t.innerHTML = `<span>${esc(msg)}</span>${action ? `<button>${esc(action.label)}</button>` : ""}`;
  w.appendChild(t);
  const kill = () => { t.classList.add("out"); setTimeout(() => t.remove(), 200); };
  if (action) t.querySelector("button").onclick = () => { action.run(); kill(); };
  setTimeout(kill, action ? 5000 : 2600);
}

/* ---------- popovers da barra ---------- */
function toolbarPop(kind, btn) {
  saveSel();
  if (kind === "block") return menu(btn, BLOCKS.map(([tag, label, cls]) => ({ big: true, html: `<span class="${cls}">${label}</span>`, run: () => exec("formatBlock", tag) })));
  if (kind === "font") {
    const cur = fontOf(selEl() ? getComputedStyle(selEl()).fontFamily : "")[0];
    const p = menu(btn, FONTS.map(([key, label, stack]) => ({ label, active: key === cur, checked: key === cur, style: `font-family:${stack.replace(/"/g, "'")}`, run: () => setFont(key) })));
    p.classList.add("font-menu"); return p;
  }
  if (kind === "size") {
    const cur = +$("#tbSize")?.textContent;
    return menu(btn, SIZES.map((s) => ({ label: String(s), checked: s === cur, run: () => setFontSize(s) })));
  }
  if (kind === "color" || kind === "hilite") {
    const isC = kind === "color", list = isC ? COLORS : HILITES;
    const el = selEl();
    let cur = "";
    if (el) {
      if (isC) { const c = el.closest("[style*='color']:not(.doc)"); cur = c && c.style.color ? toHex(getComputedStyle(el).color) : ""; }
      else { let x = el; while (x && x !== ED.doc && !(x.style && x.style.backgroundColor)) x = x.parentElement; cur = x && x !== ED.doc ? toHex(x.style.backgroundColor) : ""; }
    }
    const p = popover(btn, `<div class="colors">
      <button class="auto-btn${cur ? "" : " on"}" data-col="">${ic("auto")}${isC ? "Automático" : "Sem destaque"}</button>
      <div class="swatches">${list.map((c) => `<button class="sw${cur && cur.slice(0, 7) === c.slice(0, 7) ? " on" : ""}" data-col="${c}" style="background:${c}${isC ? "" : ";box-shadow:inset 0 0 0 1px rgba(127,127,127,.3)"}" aria-label="Cor ${c}"></button>`).join("")}</div>
      <label class="custom"><input type="color" id="colCustom" value="${(cur || "#4f6ef7").slice(0, 7)}">Escolher outra cor…</label></div>`);
    p.onclick = (e) => { const b = e.target.closest("[data-col]"); if (!b) return; closePop(); setColor(kind, b.dataset.col); };
    $("#colCustom", p).addEventListener("change", (e) => { const v = e.target.value; closePop(); setColor(kind, isC ? v : v + "55"); });
    return p;
  }
  if (kind === "align") return menu(btn, [["justifyLeft", "al", "Alinhar à esquerda"], ["justifyCenter", "ac", "Centralizar"], ["justifyRight", "ar", "Alinhar à direita"], ["justifyFull", "aj", "Justificar"]].map(([c, i, l]) => ({ icon: i, label: l, run: () => exec(c) })));
  if (kind === "more") {
    const hidden = $$("#toolbar .tgroup[hidden]");
    const p = popover(btn, `<div style="display:flex;flex-direction:column;gap:4px;padding:2px">${hidden.map((g) => `<div class="tgroup" style="padding:0">${g.innerHTML}</div>`).join("")}</div>`, { right: true });
    updateToolbar();
    return p;
  }
}

/* =========================================================
   Ações: notas e cadernos
   ========================================================= */
function setSel(sel) {
  if (TPLED) endTplEdit(true);
  S.sel = sel; S.q = ""; $("#search").value = ""; S.picked.clear(); S.lastPick = null;
  if (CSS.highlights) CSS.highlights.delete("busca");
  $("#app").classList.remove("drawer");
  mobShowList();
  renderSidebar(); renderList(true); saveSession();
}
/* navegação de celular: lista ⇄ nota */
const mqMobile = matchMedia("(max-width:640px)");
function mobShowList() { $("#app")?.classList.remove("note-open"); }
function mobShowNote() { if (mqMobile.matches) { $("#app")?.classList.add("note-open"); try { history.pushState({ fn: "note" }, ""); } catch (e) {} } }
function applyMobile() { document.documentElement.classList.toggle("mobile", mqMobile.matches); if (!mqMobile.matches) mobShowList(); }
mqMobile.addEventListener("change", applyMobile);
let SHEET_POP_SKIP = false;
addEventListener("popstate", () => {
  if (SHEET_POP_SKIP) { SHEET_POP_SKIP = false; return; }
  if ($("#mbSheet") && BRD && BRD.bid) { closeBoardSheet(true); return; }
  if ($("#app")?.classList.contains("note-open")) mobShowList();
});
function openNote(id, o = {}) {
  if (!S.notes.has(id)) return;
  if ($("#mbSheet") && BRD && BRD.bid && BRD.id !== id) closeBoardSheet();
  if (TPLED && id !== TPLED.id) endTplEdit(true);
  if (S.sel.type === "tpl") { S.sel = { type: "all" }; renderSidebar(); renderList(true); saveSession(); }
  rememberScroll();
  if (!S.tabs.includes(id)) { const i = S.tabs.indexOf(S.active); if (o.newTab || !S.active || i < 0) S.tabs.push(id); else S.tabs.splice(i + 1, 0, id); }
  S.active = id;
  if (!o.noHist) pushHist(id);
  renderTabs(); renderPane(o);
  $$(".card").forEach((c) => c.classList.toggle("on", c.dataset.note === id));
  mobShowNote();
  saveSession();
}
function closeTab(id) {
  const i = S.tabs.indexOf(id); if (i < 0) return;
  rememberScroll();
  S.tabs.splice(i, 1);
  const n = S.notes.get(id);
  if (n && !n.trashed && !(n.title || "").trim() && !(n.text || "").trim() && !/<img/.test(n.html || "")) { S.notes.delete(id); deleted.add(id); dirty.delete(id); queueSave(); }
  if (S.active === id) S.active = S.tabs[Math.min(i, S.tabs.length - 1)] || null;
  renderTabs(); renderPane(); renderList(); renderSidebar(); saveSession();
}
function defaultNb() {
  const s = S.sel;
  if (s.type === "nb" && S.nbs.has(s.id)) return s.id;
  if (s.type === "stack") { const nb = [...S.nbs.values()].find((x) => x.stack === s.id); if (nb) return nb.id; }
  const cur = S.notes.get(S.active); if (cur && S.nbs.has(cur.nb)) return cur.nb;
  let nb = sortedNbs([...S.nbs.values()])[0];
  if (!nb) { nb = { id: uid("nb_"), name: "Primeiro Caderno", stack: "", created: Date.now() }; S.nbs.set(nb.id, nb); markNotebooks(); }
  return nb.id;
}
function newNote(extra = {}) {
  if (TPLED) endTplEdit(true);
  if (S.sel.type === "trash" || S.sel.type === "tpl") S.sel = { type: "all" };
  const now = Date.now();
  const n = { id: uid("nt_"), nb: defaultNb(), title: "", html: "", text: "", tags: S.sel.type === "tag" ? [S.sel.id] : [], prio: 0, reminder: null, reminderDone: false, fav: S.sel.type === "fav", stage: S.sel.type === "stage" ? S.sel.id : "", trashed: false, created: now, updated: now, ...extra };
  S.notes.set(n.id, n); markNote(n.id);
  if (S.q) { S.q = ""; $("#search").value = ""; }
  renderSidebar(); renderList();
  $(`.card[data-note="${n.id}"]`)?.classList.add("fresh");
  openNote(n.id, { focusTitle: true });
}
function trashNote(id) {
  const n = S.notes.get(id); if (!n) return;
  const card = $(`.card[data-note="${id}"]`);
  if (card && !card.classList.contains("leaving") && !document.documentElement.classList.contains("no-anim")) { card.style.height = card.offsetHeight + "px"; card.classList.add("leaving"); setTimeout(() => trashNote2(id), 300); return; }
  trashNote2(id);
}
function trashNote2(id) {
  const n = S.notes.get(id); if (!n) return;
  n.trashed = true; n.trashedAt = Date.now(); markNote(id);
  const i = S.tabs.indexOf(id); if (i >= 0) S.tabs.splice(i, 1);
  if (S.active === id) S.active = S.tabs[Math.min(i, S.tabs.length - 1)] || null;
  renderAll();
  toast("Nota movida para a lixeira", { label: "Desfazer", run: () => { n.trashed = false; markNote(id); openNote(id); renderSidebar(); renderList(); } });
}
function restoreNote(id) {
  const n = S.notes.get(id); if (!n) return;
  n.trashed = false; if (!S.nbs.has(n.nb)) n.nb = defaultNb(); markNote(id);
  renderAll(); toast("Nota restaurada para “" + nbName(n.nb) + "”");
}
/* arquivos (imagens e áudios) usados por qualquer nota, inclusive as da lixeira */
function usedAttachments() {
  const set = new Set();
  S.notes.forEach((n) => {
    const h = n.html || "";
    for (const m of h.matchAll(/anexo:\/\/img\/([\w.-]+)/g)) set.add(m[1]);
    for (const m of h.matchAll(/data-audio="([\w.-]+)"/g)) set.add(m[1]);
    for (const m of h.matchAll(/data-file="([\w.-]+)"/g)) set.add(m[1]);
  });
  (S.prefs.templates || []).forEach((t) => { for (const m of (t.html || "").matchAll(/(?:anexo:\/\/img\/|data-audio="|data-file=")([\w.-]+)/g)) set.add(m[1]); });
  return [...set];
}
async function cleanAttachments(minAge) {
  if (!api.cleanAttachments) return;
  await flushSave();
  try { return await api.cleanAttachments(usedAttachments(), minAge || 0); } catch (e) { return null; }
}
async function purgeNote(id) {
  const n = S.notes.get(id); if (!n) return;
  if (!(await ask({ title: "Excluir para sempre?", text: `“${esc(titleOf(n))}” sai da lixeira. Se se arrepender, dá para recuperar por 14 dias em Configurações › Restaurar.`, ok: "Excluir", danger: true, icon: "trash" }))) return;
  S.notes.delete(id); deleted.add(id); dirty.delete(id); queueSave();
  S.tabs = S.tabs.filter((x) => x !== id); if (S.active === id) S.active = null;
  renderAll(); cleanAttachments();
}
function duplicateNote(id) {
  const n = S.notes.get(id); if (!n) return;
  const now = Date.now();
  const c = { ...n, id: uid("nt_"), title: (n.title || "Sem título") + " (cópia)", tags: [...(n.tags || [])], created: now, updated: now, reminder: null, reminderDone: false, repeat: "" };
  delete c.share; delete c.conflictOf; delete c.conflictAt;
  if (n.kind === "moodboard" && n.board) c.board = cloneBoardFresh(n.board);
  if (n.boards) c.boards = JSON.parse(JSON.stringify(n.boards));
  S.notes.set(c.id, c); markNote(c.id); renderList(); renderSidebar(); openNote(c.id); toast("Nota duplicada");
}
function moveNote(id, nbId) {
  const n = S.notes.get(id); if (!n || n.nb === nbId) return;
  n.nb = nbId; n.updated = Date.now(); markNote(id);
  renderSidebar(); renderList(); if (S.active === id) renderPane({ keepScroll: $("#edScroll")?.scrollTop });
  toast("Nota movida para “" + nbName(nbId) + "”");
}
function moveMenu(anchor, id) {
  const n = S.notes.get(id);
  menu(anchor, [{ h: "Mover para o caderno" }, ...sortedNbs([...S.nbs.values()]).map((nb) => ({ icon: "book", label: nb.name, checked: nb.id === n.nb, run: () => moveNote(id, nb.id) })), "-", { icon: "plus", label: "Novo caderno…", run: async () => { const nb = await newNotebook(true); if (nb) moveNote(id, nb.id); } }]);
}
async function newNotebook(silent) {
  const stacks = [...new Set([...S.nbs.values()].map((x) => x.stack).filter(Boolean))];
  const r = await ask({ title: "Novo caderno", input: "Nome do caderno (ex.: Roteiros, Estudos)", ok: "Criar caderno", icon: "book",
    extra: `<label style="font-size:12px;color:var(--muted);display:flex;flex-direction:column;gap:5px">Pilha (opcional)<input class="field" data-extra list="stackList" placeholder="Junte cadernos parecidos, ex.: YouTube" autocomplete="off"><datalist id="stackList">${stacks.map((s) => `<option value="${esc(s)}">`).join("")}</datalist></label>` });
  if (!r || !r.v) return null;
  const nb = { id: uid("nb_"), name: r.v, stack: (r.extra || "").trim(), created: Date.now() };
  S.nbs.set(nb.id, nb); markNotebooks();
  if (!silent) setSel({ type: "nb", id: nb.id }); else renderSidebar();
  toast(`Caderno “${nb.name}” criado`);
  return nb;
}
function nbMenu(btn, id) {
  const nb = S.nbs.get(id); if (!nb) return;
  const stacks = [...new Set([...S.nbs.values()].map((x) => x.stack).filter(Boolean))];
  menu(btn, [
    { icon: "note-add", label: "Nova nota neste caderno", run: () => { S.sel = { type: "nb", id }; newNote(); } },
    { icon: "edit", label: "Renomear", run: async () => { const v = await ask({ title: "Renomear caderno", input: "Nome", value: nb.name, ok: "Salvar", icon: "book" }); if (v) { nb.name = v; markNotebooks(); renderAll(true); } } },
    { icon: "stack", label: nb.stack ? "Mudar de pilha" : "Adicionar a uma pilha", run: async () => {
      const v = await ask({ title: "Pilha do caderno", text: "Pilhas agrupam cadernos na barra lateral." + (stacks.length ? " Pilhas existentes: " + stacks.map(esc).join(", ") + "." : ""), input: "Nome da pilha", value: nb.stack || "", ok: "Salvar", icon: "stack" });
      if (v !== null) { nb.stack = v; markNotebooks(); renderSidebar(); } } },
    ...(nb.stack ? [{ icon: "x", label: "Tirar da pilha", run: () => { nb.stack = ""; markNotebooks(); renderSidebar(); } }] : []),
    "-",
    { icon: "trash", label: "Excluir caderno", danger: true, run: async () => {
      const ns = live().filter((n) => n.nb === id);
      if (S.nbs.size === 1 && ns.length) { toast("Crie outro caderno antes de excluir o último."); return; }
      if (!(await ask({ title: `Excluir “${nb.name}”?`, text: ns.length ? `As ${plural(ns.length, "nota", "notas")} deste caderno vão para a lixeira.` : "O caderno está vazio.", ok: "Excluir", danger: true, icon: "trash" }))) return;
      ns.forEach((n) => { n.trashed = true; n.trashedAt = Date.now(); markNote(n.id); });
      S.nbs.delete(id); markNotebooks();
      S.tabs = S.tabs.filter((t) => !ns.some((n) => n.id === t)); if (ns.some((n) => n.id === S.active)) S.active = S.tabs[0] || null;
      if (S.sel.id === id) S.sel = { type: "all" };
      renderAll(true); toast("Caderno excluído");
    } }
  ]);
}
function tagMenu(btn, tag) {
  menu(btn, [
    { icon: "edit", label: "Renomear etiqueta", run: async () => {
      const v = await ask({ title: "Renomear etiqueta", input: "Nome", value: tag, ok: "Salvar", icon: "tag" }); if (!v || v === tag) return;
      S.notes.forEach((n) => { if ((n.tags || []).includes(tag)) { n.tags = [...new Set(n.tags.map((t) => (t === tag ? v : t)))]; markNote(n.id); } });
      if (S.sel.type === "tag" && S.sel.id === tag) S.sel.id = v; S.filter.tags = S.filter.tags.map((t) => (t === tag ? v : t)); renderAll(true); } },
    { icon: "trash", label: "Remover de todas as notas", danger: true, run: async () => {
      if (!(await ask({ title: `Remover “${tag}”?`, text: "A etiqueta sai de todas as notas. As notas continuam iguais.", ok: "Remover", danger: true, icon: "tag" }))) return;
      S.notes.forEach((n) => { if ((n.tags || []).includes(tag)) { n.tags = n.tags.filter((t) => t !== tag); markNote(n.id); } });
      if (S.sel.type === "tag" && S.sel.id === tag) S.sel = { type: "all" }; S.filter.tags = S.filter.tags.filter((t) => t !== tag); renderAll(true); } }
  ]);
}
function noteMenu(btn) {
  const n = S.notes.get(S.active); if (!n) return;
  if (n.trashed) return menu(btn, [{ icon: "restore", label: "Restaurar", run: () => restoreNote(n.id) }, { icon: "trash", label: "Excluir para sempre", danger: true, run: () => purgeNote(n.id) }], { right: true });
  if (n.kind === "moodboard") return menu(btn, [
    { icon: "share", label: "Compartilhar…", run: () => shareModal(n.id) },
    { icon: "download", label: "Baixar como imagem", run: () => mbExport(n.id) },
    { icon: "copy", label: "Copiar como imagem", run: () => mbCopyImage(n) },
    "-",
    { icon: "book", label: "Mover para…", keep: true, run: () => moveMenu(btn, n.id) },
    { icon: "dup", label: "Duplicar moodboard", run: () => duplicateNote(n.id) },
    { icon: "template", label: "Salvar como modelo…", run: () => { if (mbActive()) mbSaveTemplate(); } },
    "-",
    { label: "Criado " + fmtDate(n.created, true), icon: "calendar", run: () => {} },
    "-",
    { icon: "trash", label: "Mover para a lixeira", danger: true, run: () => trashNote(n.id) }
  ], { right: true });
  menu(btn, [
    { icon: "share", label: "Compartilhar…", run: () => shareModal(n.id) },
    "-",
    { icon: "book", label: "Mover para…", keep: true, run: () => moveMenu(btn, n.id) },
    { icon: "dup", label: "Duplicar nota", run: () => duplicateNote(n.id) },
    { icon: "template", label: "Salvar como modelo…", run: () => saveAsTemplate(n.id) },
    { icon: "search", label: "Localizar na nota", k: "Ctrl+F", run: openFind },
    "-",
    { icon: "export", label: WEB ? "Salvar em PDF / imprimir" : "Exportar em PDF", run: () => exportNote("pdf") },
    { icon: "export", label: "Exportar como página (.html)", run: () => exportNote("html") },
    { icon: "export", label: "Exportar como texto (.txt)", run: () => exportNote("txt") },
    "-",
    { icon: "width", label: "Texto em largura total", checked: S.prefs.wide, run: () => { S.prefs.wide = !S.prefs.wide; $("#app").classList.toggle("wide", S.prefs.wide); savePrefs(); } },
    { label: "Criada " + fmtDate(n.created, true), icon: "calendar", run: () => {} },
    "-",
    { icon: "trash", label: "Mover para a lixeira", danger: true, run: () => trashNote(n.id) }
  ], { right: true });
}
/* folha do PDF: sempre clara, com imagens, listas de tarefas e moodboards */
const PDF_CSS = `.pr{font:15px/1.6 "Segoe UI",system-ui,sans-serif;color:#1a1d23;background:#fff;overflow-wrap:anywhere}.pr *{box-sizing:border-box}
.pr>h1:first-child{font-size:26px;line-height:1.25;margin:0 0 18px}.pr h1,.pr h2,.pr h3{break-after:avoid}.pr img{max-width:100%;height:auto;border-radius:8px;break-inside:avoid}
.pr img.pr-board{display:block;margin:14px auto;max-height:240mm;width:auto}.pr blockquote{border-left:3px solid #ccd;margin:0 0 1em;padding-left:14px;color:#555}
.pr pre{background:#f3f4f6;padding:12px;border-radius:8px;white-space:pre-wrap}.pr a{color:#3f63e0}.pr hr{border:0;border-top:1px solid #d9dce3;margin:20px 0}
.pr table{border-collapse:collapse;width:100%}.pr td,.pr th{border:1px solid #cfd3dc;padding:6px 9px;vertical-align:top}.pr tr{break-inside:avoid}
.pr ul.check{list-style:none;padding-left:2px}.pr ul.check li{position:relative;padding-left:26px}.pr ul.check li::before{content:"";position:absolute;left:0;top:4px;width:14px;height:14px;border:1.5px solid #8d939e;border-radius:4px}
.pr ul.check li[data-done]::before{background:#4067e3;border-color:#4067e3}.pr ul.check li[data-done]{color:#7a808c;text-decoration:line-through}`;
async function pdfHTML(n) {
  const d = inertDiv(n.html || "");
  d.querySelectorAll(".audio-block,script,style,iframe").forEach((e) => e.remove());
  for (const e of [...d.querySelectorAll(".mb-embed")]) {
    const b = n.boards && n.boards[e.getAttribute("data-board")]; let src = "";
    if (b) try { src = (await mbRenderCanvas(b, 1400)).toDataURL("image/jpeg", 0.9); } catch (er) {}
    if (!src) { e.remove(); continue; }
    const im = INERT.createElement("img"); im.className = "pr-board"; im.setAttribute("src", src); e.replaceWith(im);
  }
  if (WEB) for (const im of [...d.querySelectorAll("img")]) {
    const nm = im.getAttribute("data-anexo") || anexoName(im.getAttribute("src")); if (!nm) continue;
    const u = await resolveImg(nm); if (u) im.setAttribute("src", u); else im.remove();
  }
  return d.innerHTML;
}
/* celular e navegador: abre a impressão do aparelho, onde dá para salvar em PDF */
async function printNote(n) {
  $("#printRoot")?.remove(); $("#printCss")?.remove();
  const st = document.createElement("style"), r = document.createElement("div");
  st.id = "printCss"; st.textContent = PDF_CSS + "#printRoot{display:none}@media print{@page{margin:16mm}html,body{height:auto!important;overflow:visible!important;background:#fff!important;position:static!important}body>*:not(#printRoot){display:none!important}#printRoot{display:block!important}}";
  r.id = "printRoot"; r.className = "pr"; r.innerHTML = (n.title ? `<h1>${esc(n.title)}</h1>` : "") + await pdfHTML(n);
  document.head.appendChild(st); document.body.appendChild(r);
  await Promise.all([...r.querySelectorAll("img")].map((i) => i.decode().catch(() => {})));
  const old = document.title; document.title = titleOf(n);
  /* no celular a tela de impressão pode continuar aberta depois do print(): só limpa quando ela fecha */
  addEventListener("afterprint", () => { document.title = old; r.remove(); st.remove(); }, { once: true });
  window.print();
}
async function exportNote(format) {
  const n = S.notes.get(S.active); if (!n) return;
  if (format === "pdf") {
    try {
      if (WEB) return await printNote(n);
      toast("Gerando o PDF…");
      if (await api.exportNote({ title: n.title, html: await pdfHTML(n), css: PDF_CSS, format })) toast("PDF salvo");
    } catch (e) { console.error(e); toast("Não consegui gerar o PDF."); }
    return;
  }
  if (!window.api) { toast("Exportar funciona no app instalado."); return; }
  const ok = await api.exportNote({ title: n.title, html: n.html, text: (n.title ? n.title + "\n\n" : "") + (n.text || ""), format });
  if (ok) toast("Nota exportada");
}

/* ---------- lembretes e prioridade ---------- */
function reminderPop(btn, ids) {
  const ctx = !!ids; ids = ids || [S.active];
  const notes = ids.map((x) => S.notes.get(x)).filter((n) => n && !n.trashed); if (!notes.length) return;
  const n = notes[0], opts = reminderOpts();
  const at = (d, h) => { const x = new Date(); x.setDate(x.getDate() + d); x.setHours(h, 0, 0, 0); return x.getTime(); };
  const local = (t) => { const d = new Date(t - new Date(t).getTimezoneOffset() * 6e4); return d.toISOString().slice(0, 16); };
  const has = notes.some((x) => x.reminder);
  const p = popover(btn, `<div class="pop-h">Lembrete${notes.length > 1 ? ` · ${plural(notes.length, "nota", "notas")}` : ""}</div>
    ${opts.map((o, i) => `<button class="mi" data-rq="${i}">${ic("clock")}${o[0]}</button>`).join("")}
    <hr><form class="pop-form" id="remF" style="padding:6px 6px 4px;min-width:260px"><div class="fl-l"><span>Data e hora</span>${dateField("remAt", local(n.reminder || at(1, 9)), true)}</div>
    <div class="fl-l"><span>Repetir</span><input type="hidden" id="remRep" value="${REPEAT[n.repeat] ? n.repeat : ""}"><div class="opts rep-opts">${[["", "Não repetir"], ["day", "Todo dia"], ["work", "Dias úteis"], ["week", "Toda semana"], ["month", "Todo mês"]].map(([k, l]) => `<button type="button" class="opt${(REPEAT[n.repeat] ? n.repeat : "") === k ? " on" : ""}" data-rep="${k}">${l}</button>`).join("")}</div></div>
    <div class="row">${has ? `<button type="button" class="btn ghost danger" id="remDel">Remover</button><span style="flex:1"></span>` : ""}<button class="btn primary">Definir</button></div></form>`);
  const set = (t) => {
    const rep = $("#remRep").value;
    closePop();
    if (ctx) return setReminder(notes.map((x) => x.id), t, rep);
    applyReminder(n, t, rep); n.updated = Date.now(); markNote(n.id); renderFoot(); renderList(); renderSidebar();
    if (t) toast("Lembrete para " + remText(n).replace(" · ", ", "));
  };
  p.onclick = (e) => {
    const r = e.target.closest("[data-rep]"); if (r) { $("#remRep").value = r.dataset.rep; $$("[data-rep]", p).forEach((x) => x.classList.toggle("on", x === r)); return; }
    const b = e.target.closest("[data-rq]"); if (b) set(opts[+b.dataset.rq][1]);
  };
  $("#remF").onsubmit = (e) => { e.preventDefault(); const v = $("#remAt").value; if (v) set(new Date(v).getTime()); };
  if ($("#remDel")) $("#remDel").onclick = () => set(null);
}
function prioPop(btn) {
  const n = S.notes.get(S.active); if (!n || n.trashed) return;
  menu(btn, [3, 2, 1, 0].map((p) => ({ icon: "flag", label: PRIO[p], checked: (n.prio || 0) === p, style: p ? `color:var(--p${p})` : "", run: () => { n.prio = p; n.updated = Date.now(); markNote(n.id); renderFoot(); renderList(); } })));
}
function checkReminders() {
  const now = Date.now();
  S.notes.forEach((n) => {
    if (!n.reminder || n.reminderDone || n.trashed || n.reminder > now) return;
    if (REPEAT[n.repeat]) n.reminder = nextReminder(n.reminder, n.repeat, n.repeatDay, now); else n.reminderDone = true;
    markNote(n.id);
    try {
      const notif = new Notification("Lembrete: " + titleOf(n), { body: (n.text || "").slice(0, 120) || "Abra a nota para ver.", silent: false });
      notif.onclick = () => { api.focus(); openNote(n.id); };
    } catch (e) {}
    toast("Lembrete: " + titleOf(n), { label: "Abrir", run: () => openNote(n.id) });
    if (S.active === n.id) renderFoot();
    renderList();
  });
}

/* ---------- calendário do app (no lugar do calendário do sistema) ---------- */
let CAL = null;
const pad2 = (n) => String(n).padStart(2, "0");
const ymd = (d) => d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
const calDate = (v) => { const d = v ? new Date(v.length > 10 ? v : v + "T00:00") : null; return d && !isNaN(d) ? d : null; };
function dateText(v, time) {
  const d = calDate(v); if (!d) return "Escolher data";
  return d.toLocaleDateString("pt-BR", { weekday: "short", day: "numeric", month: "short", year: "numeric" }).replace(/\./g, "") + (time ? " · " + pad2(d.getHours()) + ":" + pad2(d.getMinutes()) : "");
}
/* campo de data: o valor fica num input escondido (mesmo formato do campo do sistema) */
function dateField(id, v, time) { return `<input type="hidden" id="${id}" value="${esc(v || "")}"><button type="button" class="field dt${v ? "" : " none"}" data-dt="${id}"${time ? ` data-time="1"` : ""} aria-haspopup="dialog">${ic("calendar")}<span>${dateText(v, time)}</span></button>`; }
function calClose(refocus) {
  if (!CAL) return;
  const { el, btn } = CAL; CAL = null; btn.classList.remove("open"); btn.removeAttribute("aria-expanded");
  el.classList.add("closing"); setTimeout(() => el.remove(), 150);
  if (refocus && btn.isConnected) btn.focus({ preventScroll: true });
}
function calCommit(d) {
  const { btn, inp, time } = CAL; CAL.sel = d;
  inp.value = d ? ymd(d) + (time ? "T" + pad2(d.getHours()) + ":" + pad2(d.getMinutes()) : "") : "";
  btn.classList.toggle("none", !d); btn.querySelector("span").textContent = dateText(inp.value, time);
  inp.dispatchEvent(new Event("change", { bubbles: true }));
}
function calPaint(dir, focus) {
  const { el, view, sel, months } = CAL, y = view.getFullYear(), m = view.getMonth(), today = ymd(new Date()), on = sel ? ymd(sel) : "";
  const name = (d, o) => d.toLocaleDateString("pt-BR", o).replace(".", "");
  let g = "";
  if (months) for (let i = 0; i < 12; i++) g += `<button type="button" class="cal-m${sel && sel.getFullYear() === y && sel.getMonth() === i ? " on" : ""}" data-cm="${i}">${name(new Date(y, i, 1), { month: "short" })}</button>`;
  else for (let i = 0; i < 42; i++) {
    const d = new Date(y, m, 1 - view.getDay() + i), k = ymd(d);
    g += `<button type="button" class="cal-d${d.getMonth() !== m ? " out" : ""}${k === today ? " today" : ""}${k === on ? " on" : ""}" data-cd="${k}" tabindex="${k === (focus || on || today) ? 0 : -1}" aria-label="${name(d, { day: "numeric", month: "long", year: "numeric" })}"${k === on ? ` aria-current="date"` : ""}>${d.getDate()}</button>`;
  }
  el.querySelector(".cal-top").innerHTML = `<div class="cal-h"><button type="button" class="cal-t" data-ca="mode" aria-label="Escolher mês e ano">${months ? y : name(view, { month: "long" }).replace(/^./, (c) => c.toUpperCase()) + " " + y}${ic("chev-d")}</button><button type="button" class="ib sm" data-ca="prev" aria-label="${months ? "Ano" : "Mês"} anterior">${ic("chev-r")}</button><button type="button" class="ib sm" data-ca="next" aria-label="Próximo ${months ? "ano" : "mês"}">${ic("chev-r")}</button></div>
    ${months ? "" : `<div class="cal-w">${["D", "S", "T", "Q", "Q", "S", "S"].map((x) => `<span>${x}</span>`).join("")}</div>`}<div class="cal-g${months ? " ms" : ""}${dir ? (dir > 0 ? " nx" : " pv") : ""}">${g}</div>`;
  el.classList.toggle("months", !!months);
  if (focus) el.querySelector(`[data-cd="${focus}"]`)?.focus({ preventScroll: true });
  calTime();
}
function calTime() {
  if (!CAL.time || !CAL.sel) return;
  const h = pad2(CAL.sel.getHours()), mi = pad2(CAL.sel.getMinutes());
  CAL.el.querySelectorAll("[data-ch]").forEach((i) => { if (document.activeElement !== i) i.value = i.dataset.ch === "h" ? h : mi; });
  CAL.el.querySelectorAll("[data-ct]").forEach((b) => b.classList.toggle("on", b.dataset.ct === h + ":" + mi));
}
function calMove(n) { const v = CAL.view; CAL.view = CAL.months ? new Date(v.getFullYear() + n, v.getMonth(), 1) : new Date(v.getFullYear(), v.getMonth() + n, 1); calPaint(n); }
function calPick(k) {
  const [y, m, d] = k.split("-").map(Number), s = CAL.sel, other = m - 1 !== CAL.view.getMonth();
  calCommit(new Date(y, m - 1, d, s ? s.getHours() : 9, s ? s.getMinutes() : 0));
  if (!CAL.time) { calClose(true); return; }
  const dir = other ? (new Date(y, m - 1, 1) > CAL.view ? 1 : -1) : 0;
  CAL.view = new Date(y, m - 1, 1); calPaint(dir, k);
}
function calSetTime(h, m) { const d = new Date(CAL.sel || new Date()); d.setHours(((h % 24) + 24) % 24, ((m % 60) + 60) % 60, 0, 0); calCommit(d); calTime(); }
function calOpen(btn) {
  if (CAL) { const same = CAL.btn === btn; calClose(); if (same) return; }
  const inp = document.getElementById(btn.dataset.dt); if (!inp) return;
  const time = !!btn.dataset.time, sel = calDate(inp.value), base = sel || new Date();
  const el = document.createElement("div"); el.className = "cal"; el.setAttribute("role", "dialog"); el.setAttribute("aria-label", "Escolher data");
  el.innerHTML = `<div class="cal-top"></div>${time ? `<div class="cal-time"><span class="cal-clock">${ic("clock")}<input data-ch="h" inputmode="numeric" maxlength="2" autocomplete="off" aria-label="Hora"><b>:</b><input data-ch="m" inputmode="numeric" maxlength="2" autocomplete="off" aria-label="Minutos"></span><span class="cal-qs">${["09:00", "12:00", "18:00", "21:00"].map((x) => `<button type="button" data-ct="${x}">${x}</button>`).join("")}</span></div>` : ""}
    <div class="cal-f">${time ? "" : `<button type="button" class="btn ghost" data-ca="clear">Limpar</button>`}<button type="button" class="btn ghost" data-ca="today">Hoje</button><span style="flex:1"></span>${time ? `<button type="button" class="btn primary" data-ca="ok">Pronto</button>` : ""}</div>`;
  document.body.appendChild(el);
  CAL = { el, btn, inp, time, sel, view: new Date(base.getFullYear(), base.getMonth(), 1), months: false };
  btn.classList.add("open"); btn.setAttribute("aria-expanded", "true");
  calPaint(0, ymd(base));
  /* ao lado da janelinha do lembrete quando cabe; senão, embaixo ou em cima do campo */
  const r = btn.getBoundingClientRect(), host = btn.closest(".pop"), w = el.offsetWidth, h = el.offsetHeight;
  let left = r.left, top = r.bottom + 6;
  if (host && host.offsetLeft + host.offsetWidth + 8 + w < innerWidth - 8) { left = host.offsetLeft + host.offsetWidth + 8; top = host.offsetTop + host.offsetHeight - h; }
  else if (top + h > innerHeight - 8) top = r.top - h - 6;
  el.style.left = Math.max(8, Math.min(left, innerWidth - w - 8)) + "px"; el.style.top = Math.max(8, Math.min(top, innerHeight - h - 8)) + "px";
  /* os cliques aqui dentro não podem fechar a janela de trás */
  el.addEventListener("mousedown", (e) => { e.stopPropagation(); if (!e.target.closest("input")) e.preventDefault(); });
  el.addEventListener("click", (e) => {
    e.stopPropagation(); const b = e.target.closest("button"); if (!b || !CAL) return;
    if (b.dataset.cd) return calPick(b.dataset.cd);
    if (b.dataset.cm) { CAL.view = new Date(CAL.view.getFullYear(), +b.dataset.cm, 1); CAL.months = false; return calPaint(); }
    if (b.dataset.ct) { const [x, y] = b.dataset.ct.split(":").map(Number); document.activeElement.blur?.(); return calSetTime(x, y); }
    const a = b.dataset.ca;
    if (a === "prev" || a === "next") calMove(a === "next" ? 1 : -1);
    else if (a === "mode") { CAL.months = !CAL.months; calPaint(); }
    else if (a === "today") { CAL.months = false; const n = new Date(); CAL.view = new Date(n.getFullYear(), n.getMonth(), 1); calPick(ymd(n)); }
    else if (a === "clear") { calCommit(null); calClose(true); }
    else if (a === "ok") calClose(true);
  });
  el.addEventListener("input", (e) => {
    const i = e.target; i.value = i.value.replace(/\D/g, ""); if (!i.value || !CAL) return;
    const isH = i.dataset.ch === "h", v = Math.min(+i.value, isH ? 23 : 59), s = CAL.sel || new Date();
    if (v !== +i.value) i.value = pad2(v);
    calSetTime(isH ? v : s.getHours(), isH ? s.getMinutes() : v);
    if (isH && i.value.length === 2) el.querySelector(`[data-ch="m"]`).focus();
  });
  el.addEventListener("focusin", (e) => { if (e.target.dataset.ch) e.target.select(); });
  el.addEventListener("focusout", (e) => { if (e.target.dataset.ch) setTimeout(() => CAL && calTime(), 0); });
  const step = (i, n) => { const s = CAL.sel || new Date(), isH = i.dataset.ch === "h"; calSetTime(s.getHours() + (isH ? n : 0), isH ? s.getMinutes() : (Math.round(s.getMinutes() / 5) + n) * 5); i.value = pad2(isH ? CAL.sel.getHours() : CAL.sel.getMinutes()); };
  el.addEventListener("wheel", (e) => { const i = e.target.closest("[data-ch]"); if (i) { e.preventDefault(); step(i, e.deltaY < 0 ? 1 : -1); } }, { passive: false });
  el.addEventListener("keydown", (e) => {
    if (e.key === "Escape") return;
    e.stopPropagation(); const t = e.target;
    if (t.dataset.ch) { if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); step(t, e.key === "ArrowUp" ? 1 : -1); t.select(); } else if (e.key === "Enter") { e.preventDefault(); calClose(true); } return; }
    if (e.key === "PageUp" || e.key === "PageDown") { e.preventDefault(); calMove(e.key === "PageDown" ? 1 : -1); return; }
    const n = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key]; if (!n || !t.dataset.cd) return;
    e.preventDefault(); const d = calDate(t.dataset.cd); d.setDate(d.getDate() + n);
    const v = new Date(d.getFullYear(), d.getMonth(), 1), dir = Math.sign(v - CAL.view); CAL.view = v; calPaint(dir, ymd(d));
  });
}
document.addEventListener("click", (e) => { const b = e.target.closest?.("[data-dt]"); if (b) calOpen(b); });
document.addEventListener("mousedown", (e) => { if (CAL && !CAL.el.contains(e.target) && !CAL.btn.contains(e.target)) calClose(); }, true);
document.addEventListener("keydown", (e) => { if (CAL && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); calClose(true); } }, true);
addEventListener("resize", () => { if (CAL && !CAL.el.contains(document.activeElement)) calClose(); });

/* ---------- filtrar e classificar ---------- */
function filterModal() {
  const f = JSON.parse(JSON.stringify(S.filter));
  const tags = allTags();
  const pc = { 0: 0, 1: 0, 2: 0, 3: 0 }; live().forEach((n) => pc[n.prio || 0]++);
  const sc = {}; live().forEach((n) => n.stage && (sc[n.stage] = (sc[n.stage] || 0) + 1)); f.stage = f.stage || [];
  const body = () => `
    <div class="fsec"><div class="fl">${ic("tag")}Etiquetas</div><div class="opts">${tags.length ? tags.map(([t, c]) => `<button type="button" class="opt${f.tags.includes(t) ? " on" : ""}" data-ft="${esc(t)}">${esc(t)}<span class="n">${c}</span></button>`).join("") : `<span style="color:var(--faint);font-size:13px">Nenhuma etiqueta criada ainda.</span>`}</div></div>
    <div class="fsec"><div class="fl">${ic("flag")}Prioridade</div><div class="opts">${[3, 2, 1, 0].map((p) => `<button type="button" class="opt p${p}${f.prio.includes(p) ? " on" : ""}" data-fp="${p}">${p ? ic("flag") : ""}${PRIO[p]}<span class="n">${pc[p]}</span></button>`).join("")}</div></div>
    <div class="fsec"><div class="fl">${ic("video")}Etapa do vídeo</div><div class="opts">${STAGES.map((st) => `<button type="button" class="opt opt-stage${f.stage.includes(st.k) ? " on" : ""}" data-fs="${st.k}" style="--sc:${st.c}">${stageDot(st)}${st.label}<span class="n">${sc[st.k] || 0}</span></button>`).join("")}</div></div>
    <div class="fsec"><div class="fl">${ic("calendar")}Data de criação</div><div class="opts">${[["any", "Qualquer data"], ["today", "Hoje"], ["7", "Últimos 7 dias"], ["30", "Últimos 30 dias"], ["custom", "Personalizado"]].map(([v, l]) => `<button type="button" class="opt${f.created === v ? " on" : ""}" data-fc="${v}">${l}</button>`).join("")}</div>
      ${f.created === "custom" ? `<div class="dates"><div class="fl-l"><span>De</span>${dateField("fFrom", f.from)}</div><div class="fl-l"><span>Até</span>${dateField("fTo", f.to)}</div></div>` : ""}</div>
    <div class="fsec"><div class="fl">${ic("check")}Mostrar só notas</div><div class="opts">${[["fav", "star", "Favoritas"], ["reminder", "bell", "Com lembrete"], ["img", "image", "Com imagens"], ["link", "link", "Com links"]].map(([k, i, l]) => `<button type="button" class="opt${f[k] ? " on" : ""}" data-fb="${k}">${ic(i)}${l}</button>`).join("")}</div></div>`;
  const count = () => { const keep = S.filter; S.filter = f; const c = visibleNotes().length; S.filter = keep; return c; };
  const m = modal(`<div class="m-head"><div class="m-ic">${ic("filter")}</div><h2>Filtrar notas</h2><button class="ib" id="fX" aria-label="Fechar">${ic("x")}</button></div>
    <div class="m-body" id="fBody">${body()}</div>
    <div class="m-foot"><button class="btn ghost" id="fClear">Limpar filtros</button><span class="grow"></span><button class="btn primary" id="fApply">Mostrar ${plural(count(), "nota", "notas")}</button></div>`, { wide: true });
  const refresh = () => { $("#fBody", m).innerHTML = body(); $("#fApply", m).textContent = "Mostrar " + plural(count(), "nota", "notas"); };
  m.addEventListener("click", (e) => {
    const t = e.target.closest("button"); if (!t) return;
    if (t.dataset.ft) { const v = t.dataset.ft; f.tags = f.tags.includes(v) ? f.tags.filter((x) => x !== v) : [...f.tags, v]; refresh(); }
    else if (t.dataset.fp) { const v = +t.dataset.fp; f.prio = f.prio.includes(v) ? f.prio.filter((x) => x !== v) : [...f.prio, v]; refresh(); }
    else if (t.dataset.fc) { f.created = t.dataset.fc; refresh(); }
    else if (t.dataset.fs) { const v = t.dataset.fs; f.stage = f.stage.includes(v) ? f.stage.filter((x) => x !== v) : [...f.stage, v]; refresh(); }
    else if (t.dataset.fb) { f[t.dataset.fb] = !f[t.dataset.fb]; refresh(); }
    else if (t.id === "fClear") { Object.assign(f, blankFilter()); refresh(); }
    else if (t.id === "fApply") { S.filter = f; m.close(); renderList(true); saveSession(); }
    else if (t.id === "fX") m.close();
  });
  m.addEventListener("change", (e) => { if (e.target.id === "fFrom") f.from = e.target.value; if (e.target.id === "fTo") f.to = e.target.value; $("#fApply", m).textContent = "Mostrar " + plural(count(), "nota", "notas"); });
}
function sortPop(btn) {
  const s = S.sort, nbs = S.nbSort;
  const dirLabel = (by, d) => by === "title" || by === "name" ? (d === "asc" ? "A → Z" : "Z → A") : by === "priority" ? (d === "desc" ? "Mais alta primeiro" : "Mais baixa primeiro") : d === "desc" ? "Mais recentes primeiro" : "Mais antigas primeiro";
  menu(btn, [
    { h: "Classificar notas por" },
    ...[["manual", "Manual (arraste as notas)"], ["title", "Título"], ["updated", "Data de atualização"], ["created", "Data de criação"], ["priority", "Prioridade"]].map(([by, l]) => ({ label: l, checked: s.by === by, keep: true, run: () => { S.sort = { by, dir: by === "title" || by === "manual" ? "asc" : "desc" }; renderList(true); saveSession(); sortPop(btn); } })),
    ...(s.by === "manual" ? [] : ["-", { h: "Ordem" },
    ...["desc", "asc"].map((d) => ({ label: dirLabel(s.by, d), checked: s.dir === d, keep: true, run: () => { S.sort.dir = d; renderList(true); saveSession(); sortPop(btn); } }))]),
    "-", { h: "Cadernos na barra lateral" },
    ...[["name", "Nome"], ["updated", "Atualização mais recente"], ["created", "Data de criação"]].map(([by, l]) => ({ label: l, checked: nbs.by === by, keep: true, run: () => { S.nbSort = { by, dir: by === "name" ? "asc" : "desc" }; renderSidebar(); saveSession(); sortPop(btn); } }))
  ], { right: true });
}

/* ---------- configurações ---------- */
function settingsModal(tab) {
  const P = S.prefs;
  let cur = tab || "geral", meterStop = null;
  const TABS = [["geral", "folder", "Geral"], ["aparencia", "palette", "Aparência"], ["editor", "type", "Editor"], ...(WEB ? [] : [["voz", "mic", "Microfone e voz"], ["atalhos", "keyboard", "Atalhos"]])];
  const sw = (k, label, sub) => `<div class="set-row"><div class="sl"><b>${label}</b><span>${sub}</span></div><button class="switch${P[k] ? " on" : ""}" data-sw="${k}" role="switch" aria-checked="${!!P[k]}" aria-label="${label}"></button></div>`;
  const pane = {
    geral: () => `<div class="set-card pad about-card"><div class="about"><img src="${ICON}" alt=""><div><b>ForeverNote</b><br><span>by revmpt · ${WEB ? "versão celular" : "versão " + esc(appVer())}</span></div>${WEB ? "" : `<button class="btn" id="sUpd">${ic("restore")}Procurar atualizações</button>`}</div><div id="sUpdInfo" class="upd-info" hidden></div></div><h3>Geral</h3>
      ${syncCardHTML()}
      ${WEB ? "" : `<div class="set-card pad"><b>Onde as notas ficam salvas</b><div class="path-box">${esc(S.dataDir)}</div>
        <p style="font-size:12.5px;color:var(--muted);margin:0">Para ter uma cópia na nuvem, escolha uma pasta dentro do <b>Google Drive</b> (por exemplo, “Meu Drive”). As notas atuais são copiadas para lá.</p>
        <div class="opts"><button class="btn" id="sOpen">${ic("folder")}Abrir pasta</button><button class="btn" id="sChange">Trocar pasta…</button></div></div>
      <div class="set-card"><div class="set-row"><div class="sl"><b>Nota rápida</b><span>Clique no ícone do ForeverNote na bandeja (perto do relógio) ou use o atalho</span></div><kbd>Ctrl+Alt+N</kbd></div>
        ${sw("closeToTray", "Fechar leva para a bandeja", "O X esconde o app perto do relógio, sem fechar. Para sair de vez: botão direito no ícone › Sair.")}
        ${sw("minToTray", "Minimizar leva para a bandeja", "Ao minimizar, o app some da barra de tarefas e fica perto do relógio.")}
        ${sw("startLogin", "Iniciar com o Windows", "Abre escondido na bandeja quando o computador liga, pronto para notas rápidas.")}</div>
      <div class="set-card pad"><div style="display:flex;align-items:center;gap:12px"><span class="ev-logo">${ic("restore")}</span><div style="flex:1"><b>Importar do Evernote</b><p style="font-size:12.5px;color:var(--muted);margin:2px 0 0">Traz cadernos, notas, etiquetas, imagens e anexos, mantendo as datas de criação e edição.</p></div><button class="btn primary" id="sEnex">Importar…</button></div></div>
      <div class="set-card pad"><b>Cópias de segurança</b><p style="font-size:12.5px;color:var(--muted);margin:0">Todo dia o app guarda uma cópia de todas as suas notas, cadernos, imagens e áudios. As cópias dos últimos 14 dias ficam disponíveis, e notas excluídas da lixeira podem ser recuperadas por 14 dias. Suas notas em si nunca são apagadas.</p><div class="opts"><button class="btn primary" id="sRestore">${ic("restore")}Restaurar…</button><button class="btn" id="sBackups">${ic("folder")}Abrir pasta das cópias</button></div></div>`}`,
    aparencia: () => `<h3>Aparência</h3>
      <div class="set-card"><div class="set-row"><div class="sl"><b>Tema</b><span>Claro, escuro ou igual ao ${WEB ? "sistema" : "Windows"}</span></div><div class="seg" id="sTheme">${[["system", "Sistema"], ["light", "Claro"], ["dark", "Escuro"]].map(([v, l]) => `<button data-theme="${v}" class="${P.theme === v ? "on" : ""}">${l}</button>`).join("")}</div></div>
      ${sw("anim", "Animações", "Transições suaves ao abrir notas, menus e janelas.")}
      ${sw("wide", "Texto em largura total", "Usa toda a largura da tela para o texto das notas.")}</div>`,
    editor: () => `<h3>Editor</h3>
      <div class="set-card"><div class="set-row"><div class="sl"><b>Fonte padrão das notas</b><span>Usada no texto sem fonte escolhida</span></div><select class="field" id="sFont" style="width:180px">${FONTS.map(([k, l, st]) => `<option value="${esc(k === "fn-sans" ? "" : st)}"${(P.font || "") === (k === "fn-sans" ? "" : st) ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></div>
      <div class="set-row"><div class="sl"><b>Tamanho padrão</b><span>Tamanho da letra do texto da nota</span></div><select class="field" id="sSize" style="width:90px">${[13, 14, 15, 16, 17, 18, 20].map((x) => `<option${(P.size || 16) === x ? " selected" : ""}>${x}</option>`).join("")}</select></div>
      <div class="set-row"><div class="sl"><b>Ritmo de fala</b><span>Usado no tempo estimado que aparece no rodapé da nota</span></div><div class="seg" id="sWpm">${PACES.map(([v, l]) => `<button data-wpm="${v}" class="${(P.wpm || 150) === v ? "on" : ""}" title="${v} palavras por minuto">${l}</button>`).join("")}</div></div>
      ${sw("spell", "Correção ortográfica", WEB ? "Sublinha palavras erradas enquanto você escreve." : "Sublinha palavras erradas. Botão direito mostra sugestões.")}
      ${sw("autocap", "Maiúscula automática", "Começa frases com letra maiúscula.")}
      ${sw("autolink", "Links automáticos", "Transforma www.site.com em link clicável.")}
      ${sw("hints", "Dica na linha vazia", "Mostra “Digite / para comandos ou @ para vincular uma nota”.")}
      ${sw("proofOnline", "Revisão online (LanguageTool)", "Gramática e concordância mais completas. O trecho revisado é enviado ao serviço gratuito LanguageTool.")}</div>`,
    voz: () => `<h3>Microfone e voz</h3>
      <div class="set-card pad"><b>Microfone</b>
        <div class="mic-row"><select class="field" id="sMic"><option value="">Padrão do Windows</option></select><button class="btn" id="sMicTest">${ic("mic")}Testar</button></div>
        <div class="meter" id="sMeterW" hidden><i id="sMeter"></i></div>
        <span id="sMicHint" style="font-size:12px;color:var(--faint)">Fale algo durante o teste: a barra deve se mexer.</span></div>
      <div class="set-card"><div class="set-row"><div class="sl"><b>Idioma da transcrição</b><span>Língua falada nas gravações</span></div><select class="field" id="sLang" style="width:200px">${[["pt", "Português"], ["en", "Inglês"], ["es", "Espanhol"], ["auto", "Detectar automaticamente"]].map(([v, l]) => `<option value="${v}"${(P.lang || "pt") === v ? " selected" : ""}>${l}</option>`).join("")}</select></div>
        <div class="set-row"><div class="sl"><b>Depois de gravar</b><span>O que fazer quando a gravação termina</span></div><div class="seg" id="sAfter">${[["ask", "Perguntar"], ["always", "Transcrever"], ["never", "Só guardar"]].map(([v, l]) => `<button data-after="${v}" class="${(P.afterRec || "ask") === v ? "on" : ""}">${l}</button>`).join("")}</div></div>
        <div class="set-row"><div class="sl"><b>Pacote de reconhecimento de voz</b><span id="sVoiceSub">Verificando…</span></div><div id="sVoiceBtns"></div></div></div>`,
    atalhos: () => `<h3>Atalhos</h3><div class="set-card pad"><div class="keys">
      ${[["Nova nota", "Ctrl+N"], ["Novo caderno", "Ctrl+Shift+N"], ["Pesquisar", "Ctrl+K"], ["Localizar na nota", "Ctrl+F"], ["Comandos rápidos", "/"], ["Vincular uma nota", "@"], ["Inserir link", "Ctrl+Shift+K"], ["Lista de tarefas", "Ctrl+Shift+L"], ["Data e hora", "F5"], ["Corrigir texto", "F7"], ["Nota rápida (de qualquer lugar)", "Ctrl+Alt+N"], ["Expandir a nota", "Ctrl+Shift+E"], ["Tela cheia", "F11 · Esc sai"], ["Fechar aba", "Ctrl+W"], ["Próxima aba", "Ctrl+Tab"], ["Voltar / avançar", "Alt+← / Alt+→"], ["Zoom do texto", "Ctrl + / Ctrl − / Ctrl+0"]].map(([a, b]) => `<span>${a}</span><kbd>${b}</kbd>`).join("")}</div></div>`
  };
  const m = modal(`<div class="m-head"><div class="m-ic">${ic("gear")}</div><h2>Configurações</h2><button class="ib" id="sX" aria-label="Fechar">${ic("x")}</button></div>
    <div class="set-wrap"><nav class="set-nav">${TABS.map(([k, i, l]) => `<button data-tab-set="${k}">${ic(i)}<span>${l}</span></button>`).join("")}</nav><div class="set-pane" id="sPane"></div></div>`,
    { wide: true, onClose: () => meterStop && meterStop() });
  m.querySelector(".modal").classList.add("settings");
  const show = (k) => {
    if (meterStop) meterStop();
    cur = k; $$("[data-tab-set]", m).forEach((b) => b.classList.toggle("on", b.dataset.tabSet === k));
    const pn = $("#sPane", m); pn.innerHTML = pane[k](); pn.style.animation = "none"; void pn.offsetWidth; pn.style.animation = "";
    if (k === "voz") { loadMics(); voiceInfo(); }
  };
  async function loadMics() {
    const sel = $("#sMic", m); if (!sel || !navigator.mediaDevices) return;
    let devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput" && d.deviceId !== "default" && d.deviceId !== "communications");
    if (devs.length && !devs[0].label) { try { const st = await navigator.mediaDevices.getUserMedia({ audio: true }); st.getTracks().forEach((t) => t.stop()); devs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput" && d.deviceId !== "default" && d.deviceId !== "communications"); } catch (e) {} }
    sel.innerHTML = `<option value="">Padrão do Windows</option>` + devs.map((d, i) => `<option value="${esc(d.deviceId)}"${P.micId === d.deviceId ? " selected" : ""}>${esc(d.label || "Microfone " + (i + 1))}</option>`).join("");
    if (P.micId && !devs.some((d) => d.deviceId === P.micId)) $("#sMicHint", m).textContent = "O microfone escolhido antes não está conectado. Usando o padrão.";
  }
  async function voiceInfo() {
    const sub = $("#sVoiceSub", m), box = $("#sVoiceBtns", m); if (!sub) return;
    if (!api.voiceStatus) { sub.textContent = "Disponível no app instalado"; box.innerHTML = ""; return; }
    const st = await api.voiceStatus();
    sub.innerHTML = st.model ? `<span class="pill ok">${ic("check")}Instalado</span> Funciona sem internet` : `<span class="pill no">Não instalado</span> Cerca de ${st.size} MB`;
    box.innerHTML = st.model ? `<button class="btn ghost danger" id="sVoiceDel">Remover</button>` : `<button class="btn primary" id="sVoiceGet">Baixar agora</button>`;
  }
  async function toggleMeter() {
    if (meterStop) { meterStop(); return; }
    const btn = $("#sMicTest", m);
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: P.micId ? { deviceId: { exact: P.micId } } : true }); }
    catch (e) { $("#sMicHint", m).textContent = "Não consegui acessar esse microfone. Confira se ele está conectado e permitido no Windows."; return; }
    const ctx = new AudioContext(), an = ctx.createAnalyser(); an.fftSize = 512; ctx.createMediaStreamSource(stream).connect(an);
    const data = new Uint8Array(an.fftSize); let raf, peak = 0;
    $("#sMeterW", m).hidden = false; btn.innerHTML = ic("stop") + "Parar"; btn.classList.add("primary");
    const loop = () => { an.getByteTimeDomainData(data); let sum = 0; for (const v of data) { const x = (v - 128) / 128; sum += x * x; } const lvl = Math.min(1, Math.sqrt(sum / data.length) * 5); peak = Math.max(lvl, peak * .92); const el = $("#sMeter", m); if (el) el.style.width = (peak * 100) + "%"; raf = requestAnimationFrame(loop); };
    loop();
    meterStop = () => { cancelAnimationFrame(raf); stream.getTracks().forEach((t) => t.stop()); ctx.close(); meterStop = null; const b2 = $("#sMicTest", m); if (b2) { b2.innerHTML = ic("mic") + "Testar"; b2.classList.remove("primary"); } const w = $("#sMeterW", m); if (w) w.hidden = true; };
  }
  m.addEventListener("click", async (e) => {
    const t = e.target.closest("button"); if (!t) return;
    if (t.dataset.tabSet) return show(t.dataset.tabSet);
    if (t.id === "sX") m.close();
    if (t.id === "sOpen") api.openFolder("data");
    if (t.id === "sBackups") api.openFolder("backups");
    if (t.id === "sRestore") { m.close(); setTimeout(restoreModal, 180); }
    if (t.id === "sEnex") { m.close(); setTimeout(importEvernote, 180); }
    if (t.id === "sUpd") checkForUpdate(t, m);
    if (t.id === "syncIn") loginModal();
    if (t.id === "syncOut") { if (await ask({ title: "Sair da conta?", text: "Suas notas continuam neste aparelho, mas param de sincronizar até você entrar de novo.", ok: "Sair", danger: true, icon: "restore" })) { await cloudSignOut(); refreshSyncUI(); toast("Você saiu da conta"); } }
    if (t.id === "sChange") { flushSave(); const r = await api.chooseFolder(); if (r) { toast(r.usedExisting ? "Usando as notas que já estavam nessa pasta" : "Notas copiadas para a nova pasta"); setTimeout(() => (api.reload ? api.reload() : location.reload()), 900); } }
    if (t.dataset.theme) { P.theme = t.dataset.theme; $$("#sTheme button", m).forEach((b) => b.classList.toggle("on", b === t)); savePrefs(); }
    if (t.dataset.wpm) { P.wpm = +t.dataset.wpm; $$("#sWpm button", m).forEach((b) => b.classList.toggle("on", b === t)); savePrefs(); updateWordCount(); }
    if (t.dataset.after) { P.afterRec = t.dataset.after; $$("#sAfter button", m).forEach((b) => b.classList.toggle("on", b === t)); savePrefs(); }
    if (t.dataset.sw) {
      const k = t.dataset.sw; P[k] = !P[k]; t.classList.toggle("on", P[k]); t.setAttribute("aria-checked", P[k]); savePrefs();
      if (k === "anim") document.documentElement.classList.toggle("no-anim", !P.anim);
      if (k === "wide") $("#app").classList.toggle("wide", P.wide);
      if (k === "spell" && ED) { ED.doc.spellcheck = P.spell; ED.title.spellcheck = P.spell; }
      if (k === "hints") hideLineHint();
      if (k === "startLogin" && api.setLogin) api.setLogin(P.startLogin);
    }
    if (t.id === "sMicTest") toggleMeter();
    if (t.id === "sVoiceGet") { if (await voiceModal()) voiceInfo(); }
    if (t.id === "sVoiceDel") { if (await ask({ title: "Remover o reconhecimento de voz?", text: "Libera cerca de 190 MB. Para transcrever de novo, o app baixa o pacote outra vez.", ok: "Remover", danger: true, icon: "mic" })) { await api.voiceRemove(); voiceInfo(); toast("Pacote de voz removido"); } }
  });
  m.addEventListener("change", (e) => {
    const id = e.target.id;
    if (id === "sFont") { P.font = e.target.value; savePrefs(); if (ED) ED.doc.style.fontFamily = P.font; }
    if (id === "sSize") { P.size = +e.target.value; savePrefs(); if (ED) ED.doc.style.fontSize = `calc(${P.size}px * var(--zoom))`; }
    if (id === "sMic") { P.micId = e.target.value; savePrefs(); if (meterStop) { meterStop(); toggleMeter(); } toast("Microfone salvo"); }
    if (id === "sLang") { P.lang = e.target.value; savePrefs(); }
  });
  show(cur);
}

/* =========================================================
   Arrastar blocos dentro da nota
   ========================================================= */
let DRAGB = null, BLK_DROP = null, hoverBlk = null;
function blockCandidates() {
  const out = [];
  [...ED.doc.children].forEach((c) => { if (c.tagName === "UL" || c.tagName === "OL") { const lis = [...c.children].filter((x) => x.tagName === "LI"); lis.length ? out.push(...lis) : out.push(c); } else out.push(c); });
  return out;
}
function blockAtY(y, wantLi) {
  if (!ED) return null;
  let list = blockCandidates();
  if (wantLi === false) list = [...ED.doc.children];
  let best = null, bd = 1e9;
  for (const b of list) { const r = b.getBoundingClientRect(); if (y >= r.top - 3 && y <= r.bottom + 3) return b; const d = Math.min(Math.abs(y - r.top), Math.abs(y - r.bottom)); if (d < bd) { bd = d; best = b; } }
  return best;
}
function placeHandle(b) {
  const h = $("#blkHandle"); if (!h || !b) return;
  const page = h.parentNode.getBoundingClientRect(), r = b.getBoundingClientRect(), dr = ED.doc.getBoundingClientRect();
  const lh = parseFloat(getComputedStyle(b).lineHeight) || 26;
  h.style.top = (r.top - page.top + Math.max(0, (Math.min(lh, r.height) - 26) / 2)) + "px";
  h.style.left = (dr.left - page.left - 30 - (b.tagName === "LI" ? 22 : 0)) + "px";
  h.classList.add("show"); hoverBlk = b;
}
function hideHandle() { const h = $("#blkHandle"); if (h && !DRAGB) h.classList.remove("show"); }
document.addEventListener("mousemove", (e) => {
  if (!ED || DRAGB || ED.doc.contentEditable !== "true") return;
  const page = e.target.closest?.(".page");
  if (!page) { hideHandle(); return; }
  if (e.target.closest(".blk-handle")) return;
  const b = blockAtY(e.clientY);
  if (b) placeHandle(b); else hideHandle();
});
document.addEventListener("dragstart", (e) => {
  if (!e.target.closest?.(".blk-handle") || !hoverBlk) return;
  DRAGB = hoverBlk;
  e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/x-fn-block", "1");
  try { e.dataTransfer.setDragImage(DRAGB, 20, 16); } catch (er) {}
  requestAnimationFrame(() => DRAGB && DRAGB.classList.add("blk-dragging"));
}, true);
function blockDropTarget(y) {
  const isLi = DRAGB.tagName === "LI";
  let t = blockAtY(y, isLi ? undefined : false);
  if (!t) return null;
  if (isLi && t.tagName !== "LI") return null;
  const r = t.getBoundingClientRect();
  return { el: t, after: y > r.top + r.height / 2 };
}
document.addEventListener("dragover", (e) => {
  if (!DRAGB) return;
  if (!e.target.closest?.(".page")) return;
  e.preventDefault(); e.dataTransfer.dropEffect = "move";
  const tg = blockDropTarget(e.clientY); BLK_DROP = tg;
  const line = $("#blkDrop"); if (!line) return;
  if (!tg || tg.el === DRAGB) { line.classList.remove("show"); return; }
  const page = line.parentNode.getBoundingClientRect(), r = tg.el.getBoundingClientRect(), dr = ED.doc.getBoundingClientRect();
  line.style.top = ((tg.after ? r.bottom + 3 : r.top - 4) - page.top) + "px";
  line.style.left = (r.left - page.left) + "px"; line.style.width = (dr.right - r.left) + "px";
  line.classList.add("show");
}, true);
document.addEventListener("drop", (e) => {
  if (!DRAGB) return;
  e.preventDefault(); e.stopPropagation();
  const tg = BLK_DROP, b = DRAGB;
  if (tg && tg.el !== b) {
    const oldList = b.tagName === "LI" ? b.parentNode : null;
    const first = b.getBoundingClientRect().top;
    tg.after ? tg.el.after(b) : tg.el.before(b);
    if (oldList && !oldList.children.length) oldList.remove();
    b.classList.remove("blk-dragging");
    const dy = first - b.getBoundingClientRect().top;
    b.animate([{ transform: `translateY(${dy}px)`, background: "var(--accent-soft)" }, { transform: "none", background: "transparent" }], { duration: 380, easing: "cubic-bezier(.22,1,.36,1)" });
    onDocChange();
  }
  endBlockDrag();
}, true);
document.addEventListener("dragend", () => { if (DRAGB) endBlockDrag(); }, true);
function endBlockDrag() { if (DRAGB) DRAGB.classList.remove("blk-dragging"); if (DRAGB && !DRAGB.getAttribute("class")) DRAGB.removeAttribute("class"); DRAGB = null; BLK_DROP = null; $("#blkDrop")?.classList.remove("show"); hideHandle(); }
function blockMenu(btn) {
  const b = hoverBlk; if (!b || !ED) return;
  const caretIn = () => { const r = document.createRange(); r.selectNodeContents(b); r.collapse(false); savedRange = r; };
  const turn = (fn) => () => { caretIn(); fn(); };
  menu(btn, [
    { h: "Transformar em" },
    { icon: "notes", label: "Texto", run: turn(() => exec("formatBlock", "p")) },
    { icon: "h1", label: "Título grande", run: turn(() => exec("formatBlock", "h1")) },
    { icon: "h2", label: "Título médio", run: turn(() => exec("formatBlock", "h2")) },
    { icon: "check-list", label: "Lista de tarefas", run: turn(toggleChecklist) },
    { icon: "quote", label: "Citação", run: turn(() => exec("formatBlock", "blockquote")) },
    "-",
    { icon: "up", label: "Mover para cima", run: () => { const p = b.previousElementSibling; if (p) { p.before(b); onDocChange(); } } },
    { icon: "down", label: "Mover para baixo", run: () => { const n2 = b.nextElementSibling; if (n2) { n2.after(b); onDocChange(); } } },
    { icon: "dup", label: "Duplicar", run: () => { const c = b.cloneNode(true); b.after(c); c.animate([{ opacity: 0, transform: "translateY(-6px)" }, { opacity: 1, transform: "none" }], { duration: 300 }); onDocChange(); } },
    { icon: "trash", label: "Excluir bloco", danger: true, run: () => { const pl = b.parentNode; b.remove(); if ((pl.tagName === "UL" || pl.tagName === "OL") && !pl.children.length) pl.remove(); onDocChange(); hideHandle(); } }
  ]);
}
document.addEventListener("click", (e) => { const h = e.target.closest?.(".blk-handle"); if (h) { e.stopPropagation(); blockMenu(h); } }, true);

/* dica na linha vazia */
function hideLineHint() { $("#lineHint")?.classList.remove("show"); }
function updateLineHint() {
  const h = $("#lineHint"); if (!h || !ED) return;
  if (!S.prefs.hints || TRIG || document.activeElement !== ED.doc || ED.doc.contentEditable !== "true") return hideLineHint();
  const el = selEl(); const b = el && el !== ED.doc ? el.closest("p,h1,h2,h3,li,div:not(.callout):not(.audio-block)") : null;
  if (!b || b.textContent.replace(/\u200b/g, "").length || b.querySelector("img,.audio-block,table,hr") || b.closest("pre,td,th") || b.hasAttribute("data-ph")) return hideLineHint();
  const page = h.parentNode.getBoundingClientRect(), r = b.getBoundingClientRect(), cs = getComputedStyle(b);
  // linha vazia sem altura (ex.: um <p> vazio colado numa imagem) não mostra a dica
  const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.4 || 20;
  if (r.height < lh * 0.6 || r.width < 40) return hideLineHint();
  const top = r.top + (parseFloat(cs.paddingTop) || 0), left = r.left + (parseFloat(cs.paddingLeft) || 0);
  // nunca por cima de imagem, áudio, tabela ou divisória
  const box = { l: left, t: top, r: left + Math.min(r.width, 440), b: top + lh };
  const hit = [...ED.doc.querySelectorAll("img,.audio-block,table,hr,pre,video,iframe")].some((x) => { const q = x.getBoundingClientRect(); return q.width && q.height && q.left < box.r && q.right > box.l && q.top < box.b && q.bottom > box.t; });
  if (hit) return hideLineHint();
  h.style.top = (top - page.top) + "px";
  h.style.left = (left - page.left) + "px";
  h.style.maxWidth = Math.max(80, r.width - 8) + "px"; h.style.lineHeight = cs.lineHeight; h.style.fontSize = cs.fontSize;
  h.classList.add("show");
}

/* =========================================================
   Menus "/" (comandos) e "@" (vincular nota)
   ========================================================= */
const SLASH = [
  { sec: "Essenciais" },
  { id: "todo", icon: "check-list", label: "Lista de tarefas", desc: "Itens com caixinha para marcar", k: "Ctrl+Shift+L", kw: "tarefa todo check checklist" },
  { id: "ul", icon: "ul", label: "Lista com marcadores", desc: "Lista simples com pontos", kw: "lista bullet topicos" },
  { id: "ol", icon: "ol", label: "Lista numerada", desc: "Passos em ordem", kw: "numero passos" },
  { id: "h1", icon: "h1", label: "Título grande", kw: "titulo h1 cabecalho" },
  { id: "h2", icon: "h2", label: "Título médio", kw: "titulo h2 subtitulo" },
  { id: "h3", icon: "h3", label: "Título pequeno", kw: "titulo h3" },
  { id: "callout", icon: "callout", label: "Caixa de destaque", desc: "Bloco colorido para chamar atenção", kw: "destaque aviso nota callout" },
  { id: "quote", icon: "quote", label: "Citação", kw: "citacao quote" },
  { id: "table", icon: "table", label: "Tabela", desc: "Grade de 3 × 3. Tab vai para a próxima célula", kw: "tabela grade planilha" },
  { id: "code", icon: "code", label: "Bloco de código", kw: "codigo code" },
  { id: "hr", icon: "hr", label: "Divisor", desc: "Linha separando seções", k: "---", kw: "linha separador divisor" },
  { sec: "Inserir" },
  { id: "notelink", icon: "link-note", label: "Link para nota", desc: "Vincular outra nota a esta", k: "@", kw: "vincular nota link mencionar" },
  { id: "newlinked", icon: "note-add", label: "Nova nota vinculada", desc: "Cria uma nota e coloca o link aqui", kw: "nova nota vinculada criar" },
  { id: "link", icon: "link", label: "Link", desc: "Endereço de site", k: "Ctrl+Shift+K", kw: "link url site" },
  { id: "image", icon: "image", label: "Imagem", kw: "imagem foto figura" },
  { id: "board", icon: "board", label: "Moodboard", desc: "Painel de fotos, cores e textos dentro da nota", kw: "moodboard painel referencias paleta colagem fotos" },
  { id: "mic", icon: "mic", label: "Gravar áudio", desc: "Grave e transforme em texto", kw: "audio gravar voz microfone transcrever" },
  { id: "date", icon: "clock", label: "Data e hora", k: "F5", kw: "data hora hoje" },
  { id: "proof", icon: "proof", label: "Corrigir texto", desc: "Gramática, pontuação e ortografia", k: "F7", kw: "corrigir revisar gramatica ortografia pontuacao" },
  { sec: "Nota" },
  { id: "reminder", icon: "bell", label: "Lembrete", desc: "Avisar sobre esta nota", kw: "lembrete alarme aviso" },
  { id: "tag", icon: "tag", label: "Adicionar etiqueta", kw: "etiqueta tag" },
  { id: "prio", icon: "flag", label: "Prioridade", kw: "prioridade urgente" },
  { id: "stage", icon: "video", label: "Etapa do vídeo", desc: "Ideia, roteiro, gravação, edição ou postado", kw: "etapa status video ideia roteiro gravacao edicao postado" },
  { id: "template", icon: "template", label: "Modelo", desc: "Preencher com um modelo pronto", kw: "modelo template roteiro short checklist publi" }
];
let TRIG = null;
function caretInfo() { const s = getSelection(); if (!s.rangeCount || !s.isCollapsed) return null; return { node: s.anchorNode, off: s.anchorOffset }; }
function openTrigger(ch) {
  const c = caretInfo(); if (!c || c.node.nodeType !== 3) return;
  if (selEl()?.closest("pre,code,a")) return;
  const start = c.off - 1, before = c.node.textContent.slice(0, start);
  if (before.length && !/[\s ]$/.test(before)) return;
  TRIG = { kind: ch, node: c.node, start, q: "", sel: 0, items: [] };
  hideLineHint(); renderTrigger();
}
function updateTrigger(fromSel) {
  if (!TRIG) return;
  const c = caretInfo();
  if (!c || c.node !== TRIG.node || c.off <= TRIG.start || TRIG.node.textContent[TRIG.start] !== TRIG.kind) { closeTrigger(); return; }
  const q = TRIG.node.textContent.slice(TRIG.start + 1, c.off);
  if (q === TRIG.q && fromSel) return;
  if ((TRIG.kind === "/" && (/\s/.test(q) || q.length > 24)) || q.length > 48 || /\s\s$/.test(q)) { closeTrigger(); return; }
  TRIG.q = q; TRIG.sel = 0; renderTrigger();
}
function trigItems() {
  const q = norm(TRIG.q.replace(/ /g, " ")).trim();
  if (TRIG.kind === "/") {
    const out = []; let sec = null;
    SLASH.forEach((it) => { if (it.sec) { sec = it.sec; return; } if (WEB && it.id === "mic") return; if (!q || norm(it.label + " " + (it.kw || "")).includes(q)) out.push({ ...it, secName: sec }); });
    return out;
  }
  const notes = [...S.notes.values()].filter((n) => !n.trashed && n.id !== (ED && ED.id)).filter((n) => !q || norm(titleOf(n) + " " + nbName(n.nb)).includes(q))
    .sort((a, b) => (b.updated || 0) - (a.updated || 0)).slice(0, 30).map((n) => ({ id: "note:" + n.id, note: n, icon: "notes", label: titleOf(n), desc: nbName(n.nb) }));
  if (q) notes.push({ id: "create", icon: "plus", label: `Criar nota “${TRIG.q.trim()}”`, desc: "Nova nota vinculada a esta", create: true });
  return notes;
}
function renderTrigger() {
  TRIG.items = trigItems();
  const r = document.createRange();
  try { r.setStart(TRIG.node, TRIG.start); r.setEnd(TRIG.node, TRIG.start + 1); } catch (e) { closeTrigger(); return; }
  const rect = r.getBoundingClientRect();
  const anchor = { getBoundingClientRect: () => ({ left: rect.left - 6, right: rect.right, top: rect.top - 2, bottom: rect.bottom + 2 }), contains: () => false };
  let h = "", lastSec = null;
  if (TRIG.kind === "@") h += `<div class="pop-h">${TRIG.q ? "Notas encontradas" : "Notas recentes"}</div>`;
  TRIG.items.forEach((it, i) => {
    if (TRIG.kind === "/" && it.secName !== lastSec) { lastSec = it.secName; h += `<div class="pop-h">${esc(it.secName)}</div>`; }
    h += `<button class="cmd-item${i === TRIG.sel ? " sel" : ""}${it.create ? " cmd-new" : ""}" data-ti="${i}"><span class="ci">${ic(it.icon)}</span><span class="ct"><b>${TRIG.kind === "@" && !it.create ? hlq(it.label, TRIG.q) : esc(it.label)}</b>${it.desc ? `<span>${esc(it.desc)}</span>` : ""}</span>${it.k ? `<span class="k hide-sel">${esc(it.k)}</span>` : ""}<span class="enter">${TRIG.kind === "@" ? "Enter para adicionar" : ""}${ic("enter")}</span></button>`;
  });
  if (!TRIG.items.length) h += `<div class="cmd-empty">${TRIG.kind === "/" ? "Nenhum comando encontrado" : "Nenhuma nota encontrada"}</div>`;
  const keepScroll = popEl && popEl.classList.contains("cmd-pop") ? popEl.scrollTop : 0;
  const wasOpen = popEl && popEl.classList.contains("cmd-pop");
  if (wasOpen) { popEl.innerHTML = h; }
  else { popover(anchor, h); popEl.classList.add("cmd-pop"); popEl.addEventListener("mousemove", (e) => { const b = e.target.closest("[data-ti]"); if (b && TRIG && +b.dataset.ti !== TRIG.sel) { TRIG.sel = +b.dataset.ti; paintTrigSel(); } }); popEl.addEventListener("click", (e) => { const b = e.target.closest("[data-ti]"); if (b) chooseTrig(+b.dataset.ti); }); }
  if (wasOpen) popEl.scrollTop = keepScroll;
  const pr = popEl.getBoundingClientRect();
  let top = rect.bottom + 6; if (top + pr.height > innerHeight - 8) top = Math.max(8, rect.top - pr.height - 6);
  popEl.style.top = top + "px"; popEl.style.left = Math.max(8, Math.min(rect.left - 6, innerWidth - pr.width - 8)) + "px";
}
const hlq = (text, q) => { const nq = norm(q).trim(); if (!nq) return esc(text); const i = norm(text).indexOf(nq); if (i < 0) return esc(text); return esc(text.slice(0, i)) + "<mark>" + esc(text.slice(i, i + nq.length)) + "</mark>" + esc(text.slice(i + nq.length)); };
function paintTrigSel() { if (!popEl) return; $$(".cmd-item", popEl).forEach((b, i) => b.classList.toggle("sel", i === TRIG.sel)); $(".cmd-item.sel", popEl)?.scrollIntoView({ block: "nearest" }); }
function moveTrigSel(d) { if (!TRIG.items.length) return; TRIG.sel = (TRIG.sel + d + TRIG.items.length) % TRIG.items.length; paintTrigSel(); }
function closeTrigger() { if (!TRIG) return; TRIG = null; if (popEl && popEl.classList.contains("cmd-pop")) closePop(); }
function deleteTrigText() {
  const c = caretInfo(); const end = c && c.node === TRIG.node ? c.off : TRIG.start + 1 + TRIG.q.length;
  const r = document.createRange(); r.setStart(TRIG.node, TRIG.start); r.setEnd(TRIG.node, Math.min(end, TRIG.node.textContent.length));
  const s = getSelection(); s.removeAllRanges(); s.addRange(r); document.execCommand("delete"); saveSel();
}
function insertNoteLink(n) {
  restoreSel();
  const sel = getSelection(); if (!sel.rangeCount) return;
  const r = sel.getRangeAt(0); r.deleteContents();
  const tmp = inertDiv(noteLinkHTML(n));
  const a = tmp.firstChild, sp = document.createTextNode("\u00a0");
  r.insertNode(sp); r.insertNode(a);
  const r2 = document.createRange(); r2.setStartAfter(sp); r2.collapse(true); sel.removeAllRanges(); sel.addRange(r2);
  a.animate([{ transform: "scale(.7)", opacity: 0 }, { transform: "scale(1.08)", opacity: 1, offset: .6 }, { transform: "none" }], { duration: 380, easing: "ease-out" });
  saveSel(); refreshNoteLinks(); onDocChange();
}
function noteLinkHTML(n) { return `<a class="note-link" data-note="${n.id}" href="#" contenteditable="false">${ic("notes")}<span>${esc(titleOf(n))}</span></a>&nbsp;`; }
function refreshNoteLinks(root) { (root || ED?.doc)?.querySelectorAll("a.note-link").forEach((a) => { const n = S.notes.get(a.dataset.note); const sp = a.querySelector("span"); if (sp) sp.textContent = n ? titleOf(n) : "Nota excluída"; a.classList.toggle("missing", !n || !!n.trashed); a.contentEditable = "false"; }); }
function createLinkedNote(title) {
  const now = Date.now(), cur = S.notes.get(ED.id);
  const n = { id: uid("nt_"), nb: cur ? cur.nb : defaultNb(), title: title || "Nova nota", html: "", text: "", tags: [], prio: 0, reminder: null, reminderDone: false, fav: false, trashed: false, created: now, updated: now };
  S.notes.set(n.id, n); markNote(n.id); renderList(); renderSidebar();
  return n;
}
function chooseTrig(i) {
  const it = TRIG && TRIG.items[i]; if (!it) return;
  const kind = TRIG.kind, q0 = TRIG.q.trim();
  deleteTrigText(); closeTrigger();
  if (kind === "@") {
    const n = it.create ? createLinkedNote(q0) : it.note;
    insertNoteLink(n);
    if (it.create) toast("Nota criada e vinculada", { label: "Abrir", run: () => openNote(n.id, { newTab: true }) });
    return;
  }
  const curBlock = () => selEl()?.closest("p,div,h1,h2,h3,blockquote,li");
  const caretInto = (el) => { const r = document.createRange(); r.selectNodeContents(el); r.collapse(true); const sl = getSelection(); sl.removeAllRanges(); sl.addRange(r); saveSel(); };
  switch (it.id) {
    case "todo": toggleChecklist(); break;
    case "ul": listToggle("ul"); break;
    case "ol": listToggle("ol"); break;
    case "h1": case "h2": case "h3": exec("formatBlock", it.id); break;
    case "quote": exec("formatBlock", "blockquote"); break;
    case "code": exec("formatBlock", "pre"); break;
    case "hr": exec("insertHorizontalRule"); break;
    case "callout": {
      const b = curBlock(); exec("insertHTML", `<div class="callout"><p id="fnNew"><br></p></div><p><br></p>`);
      if (b && b.tagName === "P" && !b.textContent.trim() && b.parentNode === ED.doc) b.remove();
      const np = $("#fnNew"); if (np) { np.removeAttribute("id"); caretInto(np); } onDocChange(); break;
    }
    case "table": {
      const b = curBlock(); const row = (tag) => `<tr>${`<${tag}><br></${tag}>`.repeat(3)}</tr>`;
      exec("insertHTML", `<table><tbody>${row("td").replace("<td>", '<td id="fnNew">')}${row("td")}${row("td")}</tbody></table><p><br></p>`);
      if (b && b.tagName === "P" && !b.textContent.trim() && b.parentNode === ED.doc) b.remove();
      const c = $("#fnNew"); if (c) { c.removeAttribute("id"); caretInto(c); } onDocChange(); break;
    }
    case "notelink": exec("insertText", "@"); openTrigger("@"); break;
    case "newlinked": { const n = createLinkedNote("Nova nota"); insertNoteLink(n); toast("Nota criada e vinculada", { label: "Abrir", run: () => openNote(n.id, { newTab: true }) }); break; }
    case "link": openLinkEditor(); break;
    case "image": $("#imgInput").click(); break;
    case "board": saveSel(); boardPickerForNote(); break;
    case "mic": startRecording(); break;
    case "date": insertDateTime(); break;
    case "proof": proofText("all"); break;
    case "reminder": { const b = $('[data-act="reminder"]'); if (b) reminderPop(b); break; }
    case "tag": $("#tagIn")?.focus(); break;
    case "prio": { const b = $('[data-act="prio"]'); if (b) prioPop(b); break; }
    case "stage": { const b = $('[data-act="stage"]'); if (b) stagePop(b, [ED.id]); break; }
    case "template": templatePicker("apply"); break;
  }
}

/* ---------- seleção múltipla ---------- */
function togglePick(id) { S.picked.has(id) ? S.picked.delete(id) : S.picked.add(id); S.lastPick = id; paintPicks(); }
function pickRange(a, b) {
  const ids = visibleNotes().map((n) => n.id); let i = ids.indexOf(a), j = ids.indexOf(b);
  if (i < 0 || j < 0) return togglePick(b);
  if (i > j) [i, j] = [j, i];
  ids.slice(i, j + 1).forEach((x) => S.picked.add(x)); S.lastPick = b; paintPicks();
}
function pickAll() { const ids = visibleNotes().map((n) => n.id); const all = ids.length && ids.every((x) => S.picked.has(x)); S.picked = all ? new Set() : new Set(ids); paintPicks(); }
function clearPicks() { S.picked.clear(); S.pickMode = false; S.lastPick = null; paintPicks(); }
function paintPicks() {
  $$(".card", $("#notes")).forEach((c) => c.classList.toggle("picked", S.picked.has(c.dataset.note)));
  $("#list").classList.toggle("picking", S.pickMode || S.picked.size > 0);
  $("#listPick").classList.toggle("on", S.pickMode || S.picked.size > 0);
  renderBulk();
}
function renderBulk() {
  const bar = $("#bulk"); const n = S.picked.size;
  $("#listPick")?.classList.toggle("on", S.pickMode || n > 0);
  if (!n && !S.pickMode) { if (!bar.hidden) { bar.classList.add("out"); setTimeout(() => { bar.hidden = true; bar.classList.remove("out"); }, 200); } return; }
  const trash = S.sel.type === "trash";
  const total = visibleNotes().length;
  const allFav = n && [...S.picked].every((id) => S.notes.get(id)?.fav);
  bar.innerHTML = `<div class="bulk-top"><b>${n ? plural(n, "nota selecionada", "notas selecionadas") : "Toque nas notas para selecionar"}</b>
      <button class="bulk-link" data-bk="all">${n === total && n ? "Desmarcar todas" : "Selecionar todas"}</button><button class="ib sm" data-bk="cancel" title="Cancelar (Esc)" aria-label="Cancelar seleção">${ic("x")}</button></div>
    <div class="bulk-acts">${trash
      ? `<button class="bk" data-bk="restore"${n ? "" : " disabled"}>${ic("restore")}<span>Restaurar</span></button><button class="bk danger" data-bk="purge"${n ? "" : " disabled"}>${ic("trash")}<span>Excluir para sempre</span></button>`
      : `<button class="bk" data-bk="move"${n ? "" : " disabled"}>${ic("book")}<span>Mover</span></button><button class="bk" data-bk="tag"${n ? "" : " disabled"}>${ic("tag")}<span>Etiqueta</span></button><button class="bk" data-bk="stage"${n ? "" : " disabled"}>${ic("video")}<span>Etapa</span></button><button class="bk" data-bk="fav"${n ? "" : " disabled"}>${ic("star")}<span>${allFav ? "Desfavoritar" : "Favoritar"}</span></button><button class="bk danger" data-bk="trash"${n ? "" : " disabled"}>${ic("trash")}<span>Lixeira</span></button>`}</div>`;
  if (bar.hidden) { bar.hidden = false; }
}
function afterBulk(ids) {
  ids.forEach((id) => { const i = S.tabs.indexOf(id); if (i >= 0) S.tabs.splice(i, 1); if (S.active === id) S.active = null; });
  if (!S.active) S.active = S.tabs[S.tabs.length - 1] || null;
}
function bulkTrash() {
  const ids = [...S.picked].filter((id) => S.notes.has(id) && !S.notes.get(id).trashed); if (!ids.length) return;
  const cards = ids.map((id) => $(`.card[data-note="${id}"]`)).filter(Boolean);
  cards.forEach((c) => { c.style.height = c.offsetHeight + "px"; c.classList.add("leaving"); });
  setTimeout(() => {
    const now = Date.now(); ids.forEach((id) => { const n = S.notes.get(id); n.trashed = true; n.trashedAt = now; markNote(id); });
    afterBulk(ids); S.picked.clear(); S.pickMode = false; renderAll();
    toast(`${plural(ids.length, "nota movida", "notas movidas")} para a lixeira`, { label: "Desfazer", run: () => { ids.forEach((id) => { const n = S.notes.get(id); if (n) { n.trashed = false; markNote(id); } }); renderSidebar(); renderList(); } });
  }, cards.length && !document.documentElement.classList.contains("no-anim") ? 300 : 0);
}
async function bulkPurge() {
  const ids = [...S.picked].filter((id) => S.notes.get(id)?.trashed); if (!ids.length) return;
  if (!(await ask({ title: `Excluir ${plural(ids.length, "nota", "notas")}?`, text: "Elas saem da lixeira. Se se arrepender, dá para recuperar por 14 dias em Configurações › Restaurar.", ok: "Excluir", danger: true, icon: "trash" }))) return;
  ids.forEach((id) => { S.notes.delete(id); deleted.add(id); dirty.delete(id); });
  afterBulk(ids); S.picked.clear(); S.pickMode = false; queueSave(); renderAll(); cleanAttachments();
  toast(`${plural(ids.length, "nota excluída", "notas excluídas")}`);
}
function bulkRestore() {
  const ids = [...S.picked].filter((id) => S.notes.get(id)?.trashed);
  ids.forEach((id) => { const n = S.notes.get(id); n.trashed = false; if (!S.nbs.has(n.nb)) n.nb = defaultNb(); markNote(id); });
  S.picked.clear(); S.pickMode = false; renderAll(); toast(`${plural(ids.length, "nota restaurada", "notas restauradas")}`);
}
function bulkMove(nbId) {
  const ids = [...S.picked]; ids.forEach((id) => { const n = S.notes.get(id); if (n && n.nb !== nbId) { n.nb = nbId; n.updated = Date.now(); markNote(id); } });
  S.picked.clear(); S.pickMode = false; renderAll(true); toast(`${plural(ids.length, "nota movida", "notas movidas")} para “${nbName(nbId)}”`);
}
$("#bulk").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-bk]"); if (!b || b.disabled) return;
  const k = b.dataset.bk;
  if (k === "cancel") return clearPicks();
  if (k === "all") return pickAll();
  if (k === "trash") return bulkTrash();
  if (k === "purge") return bulkPurge();
  if (k === "restore") return bulkRestore();
  if (k === "fav") { const ids = [...S.picked]; const all = ids.every((id) => S.notes.get(id)?.fav); ids.forEach((id) => { const n = S.notes.get(id); n.fav = !all; markNote(id); }); renderSidebar(); renderList(); return; }
  if (k === "stage") return stagePop(b, [...S.picked], (v) => { const c = S.picked.size; S.picked.clear(); S.pickMode = false; renderBulk(); toast(v ? `${plural(c, "nota", "notas")} em “${stageOf(v).label}”` : "Etapa removida"); });
  if (k === "move") return menu(b, [{ h: "Mover para o caderno" }, ...sortedNbs([...S.nbs.values()]).map((nb) => ({ icon: "book", label: nb.name, run: () => bulkMove(nb.id) })), "-", { icon: "plus", label: "Novo caderno…", run: async () => { const nb = await newNotebook(true); if (nb) bulkMove(nb.id); } }]);
  if (k === "tag") {
    const v = await ask({ title: "Adicionar etiqueta", icon: "tag", input: "Nome da etiqueta", ok: "Adicionar", extra: `<datalist id="bkTags">${allTags().map(([t]) => `<option value="${esc(t)}">`).join("")}</datalist>` });
    const t = (typeof v === "string" ? v : "").replace(/^#/, "").trim(); if (!t) return;
    [...S.picked].forEach((id) => { const n = S.notes.get(id); n.tags = n.tags || []; if (!n.tags.includes(t)) { n.tags.push(t); markNote(id); } });
    renderSidebar(); renderList(); toast(`Etiqueta “${t}” adicionada a ${plural(S.picked.size, "nota", "notas")}`);
  }
});

/* ---------- importar do Evernote ---------- */
const IMPORT_STYLE = /^(color|background-color|font-weight|font-style|text-decoration|text-decoration-line|text-align)$/;
function enmlToHtml(enml, res, tasks, tasksAs) {
  const src = String(enml).replace(/<\?xml[^>]*\?>|<!DOCTYPE[^>]*>/gi, "").replace(/<(en-todo|en-media|en-crypt)\b([^>]*?)\s*\/>/gi, "<$1$2></$1>");
  const doc = new DOMParser().parseFromString(src, "text/html");
  const root = doc.querySelector("en-note") || doc.body;
  const mk = (h) => { const t = doc.createElement("template"); t.innerHTML = h; return t.content; };
  // Tarefas do Evernote (bolinhas): ficam fora do texto no arquivo; voltam para o lugar delas
  const taskHTML = (list) => {
    const sorted = list.slice().sort((a, b) => String(a.order).localeCompare(String(b.order)));
    return tasksAs === "text" ? sorted.map((t) => `<p>${esc(t.title)}</p>`).join("") : `<ul class="check">${sorted.map((t) => `<li${t.done ? " data-done" : ""}>${esc(t.title)}</li>`).join("")}</ul>`;
  };
  const pending = (tasks || []).slice();
  root.querySelectorAll("div[style*='en-task-group']").forEach((d) => {
    const id = (/--en-id\s*:\s*([^;]+)/.exec(d.getAttribute("style") || "") || [])[1]?.trim();
    const mine = pending.filter((t) => t.group === id);
    mine.forEach((t) => pending.splice(pending.indexOf(t), 1));
    if (mine.length) d.replaceWith(mk(taskHTML(mine))); else d.remove();
  });
  if (pending.length) root.appendChild(mk(taskHTML(pending)));
  root.querySelectorAll("en-crypt").forEach((x) => x.replaceWith(mk("<p><i>Trecho criptografado no Evernote (não foi importado)</i></p>")));
  root.querySelectorAll("en-media").forEach((x) => {
    const r = res[x.getAttribute("hash")];
    if (!r) { x.remove(); return; }
    if (r.mime.startsWith("image/")) x.replaceWith(mk(`<img src="anexo://img/${r.file}" alt="">`));
    else if (r.mime.startsWith("audio/")) x.replaceWith(mk(audioBlockHTML(r.file, 0, Array(48).fill(0.25))));
    else x.replaceWith(mk(`<a class="file-link" data-file="${esc(r.file)}" href="#" contenteditable="false">📎 <span>${esc(r.name)}</span></a>&nbsp;`));
  });
  // listas de tarefas do Evernote novo (ul com --en-todo) e antigo (en-todo no início da linha)
  root.querySelectorAll("ul").forEach((ul) => { if (/--en-todo\s*:\s*true/.test(ul.getAttribute("style") || "")) { ul.classList.add("check"); ul.querySelectorAll(":scope > li").forEach((li) => { if (/--en-checked\s*:\s*true/.test(li.getAttribute("style") || "")) li.setAttribute("data-done", ""); }); } });
  [...root.querySelectorAll("en-todo")].forEach((td) => {
    const blk = td.closest("div,p,li") || td.parentElement;
    const li = doc.createElement("li"); if (td.getAttribute("checked") === "true") li.setAttribute("data-done", "");
    td.remove(); li.innerHTML = blk && blk !== root ? blk.innerHTML : "";
    const prev = blk && blk.previousElementSibling;
    if (blk && blk !== root) {
      if (prev && prev.tagName === "UL" && prev.classList.contains("check")) { prev.appendChild(li); blk.remove(); }
      else { const ul = doc.createElement("ul"); ul.className = "check"; ul.appendChild(li); blk.replaceWith(ul); }
    }
  });
  root.querySelectorAll("div").forEach((d) => { if (/-en-codeblock\s*:\s*true/.test(d.getAttribute("style") || "")) { const pre = doc.createElement("pre"); pre.textContent = d.innerText || d.textContent; d.replaceWith(pre); } });
  // limpar: manter só o que o editor entende
  const KEEPI = new Set([...KEEP, "TABLE", "COLGROUP", "COL", "SUB", "SUP", "FONT"]);
  const walk = (node) => [...node.childNodes].forEach((c) => {
    if (c.nodeType === 8) return c.remove();
    if (c.nodeType !== 1) return;
    if (c.matches("a.file-link,.audio-block") ) return;
    const tag = c.tagName;
    if (DROP.has(tag)) return c.remove();
    if (/^H[4-6]$/.test(tag)) { const h = doc.createElement("h3"); h.innerHTML = c.innerHTML; c.replaceWith(h); return walk(h); }
    if (tag === "FONT") { const sp = doc.createElement("span"); if (c.getAttribute("color")) sp.style.color = c.getAttribute("color"); sp.innerHTML = c.innerHTML; c.replaceWith(sp); return walk(sp); }
    if (!KEEPI.has(tag)) { walk(c); c.replaceWith(...c.childNodes); return; }
    const keepAttr = {};
    if (tag === "A") { const h = c.getAttribute("href") || ""; if (/^(https?:|mailto:)/i.test(h)) keepAttr.href = h; }
    if (tag === "IMG") keepAttr.src = c.getAttribute("src");
    if (tag === "UL" && c.classList.contains("check")) keepAttr.class = "check";
    if (tag === "LI" && c.hasAttribute("data-done")) keepAttr["data-done"] = "";
    if ((tag === "TD" || tag === "TH") && c.getAttribute("colspan")) keepAttr.colspan = c.getAttribute("colspan");
    const st = [];
    for (let i = 0; i < c.style.length; i++) { const k = c.style[i]; if (IMPORT_STYLE.test(k)) { let v = c.style.getPropertyValue(k); if (k === "background-color" && /^(rgb\(255, 255, 255\)|white|#fff(fff)?)$/i.test(v.trim())) continue; if (k === "color" && /^(rgb\(0, 0, 0\)|black|#000(000)?)$/i.test(v.trim())) continue; st.push(k + ":" + v); } }
    [...c.attributes].forEach((a) => c.removeAttribute(a.name));
    Object.entries(keepAttr).forEach(([k, v]) => v !== null && v !== undefined && c.setAttribute(k, v));
    if (st.length) c.setAttribute("style", st.join(";"));
    walk(c);
  });
  walk(root);
  // blocos de primeiro nível: div vira parágrafo
  [...root.children].forEach((c) => { if (c.tagName === "DIV" && !c.matches(".audio-block,.callout")) { const p = doc.createElement("p"); p.innerHTML = c.innerHTML.trim() ? c.innerHTML : "<br>"; c.replaceWith(p); } });
  return root.innerHTML.replace(/(<p><br><\/p>\s*){3,}/g, "<p><br></p><p><br></p>").trim();
}
async function importEvernote() {
  if (!api.enexPick) { toast("Disponível no app instalado."); return; }
  const stacks = [...new Set([...S.nbs.values()].map((x) => x.stack).filter(Boolean))];
  const m = modal(`<div class="m-head"><div class="m-ic">${ic("restore")}</div><h2>Importar do Evernote</h2><button class="ib" id="evX" aria-label="Fechar">${ic("x")}</button></div>
    <div class="m-body" id="evBody">
      <div class="ev-steps">
        <div><span>1</span><p>No Evernote, clique com o botão direito em um caderno e escolha <b>Exportar caderno…</b> (formato <b>ENEX</b>). Faça isso com cada caderno que quiser trazer.</p></div>
        <div><span>2</span><p>Aqui, clique em <b>Escolher arquivos .enex</b> e selecione todos de uma vez. Cada arquivo vira um caderno com o mesmo nome.</p></div>
        <div><span>3</span><p>As datas de criação e edição, etiquetas, imagens, áudios, anexos e listas de tarefas vêm junto. Importar o mesmo arquivo de novo não duplica as notas.</p></div>
      </div>
      <label style="font-size:12px;color:var(--muted);display:flex;flex-direction:column;gap:5px">Colocar os cadernos importados numa pilha (opcional)<input class="field" id="evStack" list="evStacks" placeholder="Ex.: Evernote" autocomplete="off"><datalist id="evStacks">${stacks.map((x) => `<option value="${esc(x)}">`).join("")}</datalist></label>
    </div>
    <div class="m-foot"><span class="grow"></span><button class="btn" id="evNo">Cancelar</button><button class="btn primary" id="evGo">Escolher arquivos .enex</button></div>`, { wide: true });
  $("#evX", m).onclick = $("#evNo", m).onclick = () => m.close();
  const tasksAs = "text";
  $("#evGo", m).onclick = async () => {
    const stack = $("#evStack", m).value.trim();
    $("#evGo", m).disabled = true; $("#evGo", m).textContent = "Lendo arquivos…";
    const files = await api.enexPick();
    if (!files) { $("#evGo", m).disabled = false; $("#evGo", m).textContent = "Escolher arquivos .enex"; return; }
    const total = files.reduce((a, f) => a + (f.notes ? f.notes.length : 0), 0);
    $("#evBody", m).innerHTML = `<p>Importando <b>${total}</b> ${total === 1 ? "nota" : "notas"}…</p><div class="progress"><i id="evBar"></i></div><div class="progress-txt"><span id="evTxt">Preparando…</span><span id="evPct">0%</span></div>`;
    m.querySelector(".m-foot").hidden = true;
    const known = new Set([...S.notes.values()].map((n) => n.src).filter(Boolean));
    const summary = []; let done = 0, added = 0, skipped = 0, files2 = 0;
    for (const f of files) {
      if (f.error) { summary.push({ name: f.fileName, error: f.error }); continue; }
      const nbName2 = (f.notebook || "Evernote").trim();
      let nb = [...S.nbs.values()].find((x) => x.name.toLowerCase() === nbName2.toLowerCase());
      if (!nb) { nb = { id: uid("nb_"), name: nbName2, stack, created: Math.min(...f.notes.map((n) => n.created || Date.now()), Date.now()) }; S.nbs.set(nb.id, nb); markNotebooks(); }
      else if (stack && !nb.stack) { nb.stack = stack; markNotebooks(); }
      let a = 0, sk = 0;
      for (const en of f.notes) {
        const src = "ever:" + (en.created || 0) + ":" + (en.title || "");
        done++;
        if (known.has(src)) { sk++; skipped++; continue; }
        let html = ""; try { html = enmlToHtml(en.enml, en.resources || {}, en.tasks || [], tasksAs); } catch (e) { html = `<p>${esc(en.enml.replace(/<[^>]+>/g, " "))}</p>`; }
        if (en.sourceUrl && /^https?:/i.test(en.sourceUrl)) html += `<p>Fonte: <a href="${esc(en.sourceUrl)}">${esc(en.sourceUrl)}</a></p>`;
        const tmp = inertDiv(html.replace(/<\/(p|div|li|h1|h2|h3|pre|tr|blockquote)>|<br\s*\/?>/gi, "$&\n"));
        tmp.querySelectorAll(".audio-block").forEach((x) => x.remove());
        const created = en.created || Date.now(), updated = en.updated || created;
        const n = { id: uid("nt_"), nb: nb.id, title: en.title || "Sem título", html, text: (tmp.textContent || "").replace(/\n{3,}/g, "\n\n").trim(), tags: en.tags || [], prio: 0, reminder: null, reminderDone: false, fav: false, trashed: false, created, updated, src };
        S.notes.set(n.id, n); markNote(n.id); known.add(src); a++; added++;
        files2 += Object.keys(en.resources || {}).length;
        if (done % 20 === 0) { const pct = Math.round(done / Math.max(1, total) * 100); $("#evBar", m).style.width = pct + "%"; $("#evPct", m).textContent = pct + "%"; $("#evTxt", m).textContent = `${done} de ${total}`; await new Promise((r) => setTimeout(r, 0)); }
      }
      summary.push({ name: nbName2, added: a, skipped: sk });
    }
    await flushSave();
    renderSidebar(); renderList(true);
    $("#evBody", m).innerHTML = `<div class="rv-done" style="padding:10px 0 4px"><svg viewBox="0 0 72 72"><circle cx="36" cy="36" r="34"/><path d="M22 37l9.5 9.5L51 27"/></svg><b>Importação concluída</b><span>${plural(added, "nota importada", "notas importadas")}${files2 ? ` · ${plural(files2, "anexo", "anexos")}` : ""}${skipped ? ` · ${plural(skipped, "já existia", "já existiam")}` : ""}</span></div>
      <div class="rs-list">${summary.map((x) => `<div class="rs-item"><div class="rs-ic">${ic(x.error ? "x" : "book")}</div><div class="rs-main"><b>${esc(x.name)}</b><span class="rs-meta">${x.error ? "Não foi possível ler este arquivo" : `${plural(x.added, "nota nova", "notas novas")}${x.skipped ? ` · ${x.skipped} já existiam` : ""}`}</span></div></div>`).join("")}</div>`;
    const foot = m.querySelector(".m-foot"); foot.hidden = false; foot.innerHTML = `<span class="grow"></span><button class="btn primary" id="evOk">Ver as notas</button>`;
    $("#evOk", m).onclick = () => { m.close(); const first = summary.find((x) => x.added); const nb = first && [...S.nbs.values()].find((y) => y.name === first.name); setSel(nb ? { type: "nb", id: nb.id } : { type: "all" }); };
  };
}

/* ---------- restaurar notas excluídas e cópias diárias ---------- */
async function restoreModal(tab) {
  if (!api.backupList) { toast("Disponível no app instalado."); return; }
  let cur = tab || "deleted", data = await api.backupList();
  const dayName = (d) => { const x = new Date(d + "T12:00"); const t = x.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" }); return t.charAt(0).toUpperCase() + t.slice(1); };
  const left = (t) => { const dd = Math.max(0, Math.ceil((t - Date.now()) / 864e5)); return dd <= 1 ? "some amanhã" : `some em ${dd} dias`; };
  const body = () => cur === "deleted"
    ? (data.deleted.length ? data.deleted.map((x, i) => `<div class="rs-item" data-id="${esc(x.id)}" style="--i:${Math.min(i, 12)}"><div class="rs-ic">${ic("notes")}</div><div class="rs-main"><b>${esc(x.title)}</b>${x.snippet ? `<span class="rs-snip">${esc(x.snippet)}</span>` : ""}<span class="rs-meta">Excluída ${fmtDate(x.deletedAt, true)} · ${left(x.expires)}${x.nb ? " · " + esc(x.nb) : ""}${x.hasFiles ? ` · ${plural(x.hasFiles, "anexo", "anexos")}` : ""}</span></div><button class="btn primary" data-rn="${esc(x.id)}">${ic("restore")}Recuperar</button></div>`).join("")
      : `<div class="empty" style="padding:30px 10px"><div class="em-ic">${ic("check")}</div><b>Nenhuma nota excluída</b><span>Notas que você excluir da lixeira aparecem aqui por 14 dias.</span></div>`)
    : (data.days.length ? data.days.map((x, i) => `<div class="rs-item" style="--i:${Math.min(i, 12)}"><div class="rs-ic">${ic("calendar")}</div><div class="rs-main"><b>${dayName(x.date)}${i === 0 && x.date === new Date().toISOString().slice(0, 10) ? " · hoje" : ""}</b><span class="rs-meta">${plural(x.count, "nota", "notas")}</span></div><button class="btn" data-rd="${x.date}">Voltar para este dia</button></div>`).join("")
      : `<div class="empty" style="padding:30px 10px"><div class="em-ic">${ic("calendar")}</div><b>Ainda não há cópias</b><span>A primeira cópia é feita amanhã, quando você abrir o app.</span></div>`);
  const m = modal(`<div class="m-head"><div class="m-ic">${ic("restore")}</div><h2>Restaurar</h2><button class="ib" id="rsX" aria-label="Fechar">${ic("x")}</button></div>
    <div class="m-body"><div class="seg" id="rsTabs"><button data-rt="deleted">Notas excluídas <span class="rs-n">${data.deleted.length}</span></button><button data-rt="days">Cópias diárias <span class="rs-n">${data.days.length}</span></button></div>
    <p id="rsHint" style="font-size:12.5px"></p><div class="rs-list" id="rsList"></div></div>`, { wide: true });
  const paint = () => {
    $$("#rsTabs button", m).forEach((b) => b.classList.toggle("on", b.dataset.rt === cur));
    $("#rsHint", m).textContent = cur === "deleted" ? "Notas excluídas da lixeira ficam guardadas por 14 dias, com imagens e áudios." : "Volta todas as notas para como estavam no dia escolhido. O estado de agora é guardado antes, então dá para desfazer.";
    const l = $("#rsList", m); l.innerHTML = body(); l.classList.remove("enter"); void l.offsetWidth; l.classList.add("enter");
  };
  m.addEventListener("click", async (e) => {
    const t = e.target.closest("button"); if (!t) return;
    if (t.id === "rsX") return m.close();
    if (t.dataset.rt) { cur = t.dataset.rt; paint(); return; }
    if (t.dataset.rn) {
      t.disabled = true;
      try {
        const n = await api.restoreNote(t.dataset.rn);
        if (!S.nbs.has(n.nb)) n.nb = defaultNb();
        n.tags = n.tags || []; S.notes.set(n.id, n); markNote(n.id);
        renderSidebar(); renderList();
        const row = t.closest(".rs-item"); row.classList.add("gone"); setTimeout(() => row.remove(), 300);
        data.deleted = data.deleted.filter((x) => x.id !== n.id); $("#rsTabs .rs-n", m).textContent = data.deleted.length;
        toast(`“${titleOf(n)}” recuperada em “${nbName(n.nb)}”`, { label: "Abrir", run: () => { m.close(); openNote(n.id); } });
      } catch (er) { t.disabled = false; toast(String(er.message || er).replace(/^Error invoking remote method '[^']+': (Error: )?/, "")); }
      return;
    }
    if (t.dataset.rd) {
      const d = t.dataset.rd;
      if (!(await ask({ title: "Voltar as notas para " + dayName(d).toLowerCase() + "?", icon: "restore", text: "Todas as notas e cadernos ficam como estavam nesse dia. Antes, o app guarda uma cópia de como está agora. Notas criadas depois dessa data vão para “Notas excluídas”, de onde podem ser recuperadas.", ok: "Restaurar" }))) return;
      await flushSave(); S.restoring = true;
      try { await api.restoreDay(d); toast("Notas restauradas. Recarregando…"); setTimeout(() => (api.reload ? api.reload() : location.reload()), 700); }
      catch (er) { S.restoring = false; toast(String(er.message || er).replace(/^Error invoking remote method '[^']+': (Error: )?/, "")); }
    }
  });
  paint();
}

/* ---------- modo expandido e tela cheia ---------- */
function setExpanded(on) {
  S.expanded = on; $("#app").classList.toggle("expanded", on);
  const b = $("#btnExpand"); if (b) { b.innerHTML = ic(on ? "uncollapse" : "collapse"); b.title = (on ? "Mostrar cadernos e lista" : "Expandir nota") + " (Ctrl+Shift+E)"; }
  saveSession(); setTimeout(layoutToolbar, 400);
}
async function setFullscreen(on) { await api.setFullscreen(on); applyFullscreen(on); }
function applyFullscreen(on) {
  S.fullscreen = on; $("#app").classList.toggle("fullscreen", on);
  const b = $("#btnFull"); if (b) { b.innerHTML = ic(on ? "shrink" : "expand"); b.title = on ? "Sair da tela cheia (Esc)" : "Tela cheia (F11)"; }
  if (on && !S.expanded) { S._expBeforeFs = true; setExpanded(true); }
  if (!on && S._expBeforeFs) { S._expBeforeFs = false; setExpanded(false); }
  setTimeout(layoutToolbar, 400);
}
api.onFullscreen((v) => applyFullscreen(v));

function setZoom(z) { S.prefs.zoom = Math.max(.7, Math.min(2, Math.round(z * 10) / 10)); document.documentElement.style.setProperty("--zoom", S.prefs.zoom); savePrefs(); toast("Zoom do texto: " + Math.round(S.prefs.zoom * 100) + "%"); }

function renderAll(keepScroll) {
  renderSidebar(); renderList(); renderTabs();
  renderPane(keepScroll ? { keepScroll: $("#edScroll")?.scrollTop } : {});
  saveSession();
}

/* =========================================================
   Eventos
   ========================================================= */
document.addEventListener("mousedown", (e) => {
  if (e.target.closest?.(".audio-block")) e.preventDefault();
  if (TRIG && !e.target.closest?.(".cmd-pop")) closeTrigger();
  if (e.target.closest(".toolbar .tb, .pop .tb")) { e.preventDefault(); saveSel(); }
  if (popEl && !popEl.contains(e.target) && !e.target.closest?.(".pop-sub") && !(popAnchor && popAnchor.contains && popAnchor.contains(e.target))) closePop();
  if (!e.target.closest(".tag-input-w")) $(".suggest")?.remove();
  if (e.button === 1) { const t = e.target.closest("[data-tab]"); if (t) { e.preventDefault(); closeTab(t.dataset.tab); } }
});

document.addEventListener("click", async (e) => {
  const t = e.target;
  /* bloco de áudio */
  const ab = ED && ED.doc.contains(t) && t.closest(".audio-block");
  if (ab) {
    e.preventDefault();
    const act = t.closest("[data-act]")?.dataset.act;
    if (act === "abplay") playAudio(ab);
    else if (act === "abseek") { const w = t.closest(".ab-wave").getBoundingClientRect(); seekAudio(ab, Math.max(0, Math.min(1, (e.clientX - w.left) / w.width))); }
    else if (act === "abtrans") transcribeAudio(ED.id, ab.dataset.audio);
    else if (act === "abdel") { if (PLAYER.block === ab) stopAudio(); const nx = ab.nextElementSibling; ab.remove(); if (nx && nx.tagName === "P" && !nx.textContent.trim()) nx.remove(); onDocChange(); toast("Áudio removido da nota"); }
    return;
  }
  /* dentro do texto da nota */
  if (ED && ED.doc.contains(t)) {
    const emb = t.closest(".mb-embed");
    if (emb) { e.preventDefault(); embedClick(emb, t); return; }
    $$("img.selected", ED.doc).forEach((i) => i !== t && i.classList.remove("selected"));
    const li = t.closest("ul.check > li");
    if (li && ED.doc.contentEditable === "true" && e.clientX - li.getBoundingClientRect().left < 26) { li.toggleAttribute("data-done"); onDocChange(); return; }
    const fl = t.closest("a.file-link");
    if (fl) { e.preventDefault(); api.openAttachment && api.openAttachment(fl.dataset.file).then((r) => { if (r) toast(r === "missing" ? "Esse anexo não foi encontrado." : "Não foi possível abrir o anexo."); }); return; }
    const nl = t.closest("a.note-link");
    if (nl) { e.preventDefault(); const target = S.notes.get(nl.dataset.note); if (!target) toast("Essa nota foi excluída."); else { if (target.trashed) toast("Essa nota está na lixeira."); openNote(target.id, { newTab: true }); } return; }
    const a = t.closest("a");
    if (a) { if (e.ctrlKey || e.metaKey || ED.doc.contentEditable !== "true") { e.preventDefault(); api.openLink(a.getAttribute("href")); } else linkCard(a); return; }
    if (t.tagName === "IMG") { t.classList.add("selected"); imageMenu(t); return; }
    return;
  }
  const b = t.closest("button,[data-sel],[data-tab],[data-note]");
  if (!b) return;
  if (b.dataset.close) { e.stopPropagation(); closeTab(b.dataset.close); return; }
  if (b.dataset.nbmenu) { e.stopPropagation(); nbMenu(b, b.dataset.nbmenu); return; }
  if (b.dataset.tagmenu) { e.stopPropagation(); tagMenu(b, b.dataset.tagmenu); return; }
  if (b.dataset.sec) { S.closed[b.dataset.sec] = !S.closed[b.dataset.sec]; renderSidebar(); saveSession(); return; }
  if (b.dataset.stack !== undefined && b.classList.contains("stack-h")) {
    const st = b.dataset.stack;
    if (e.target.closest(".chev")) { S.closed["st-" + st] = !S.closed["st-" + st]; renderSidebar(); saveSession(); }
    else setSel({ type: "stack", id: st });
    return;
  }
  if (b.dataset.sel) { setSel(b.dataset.id !== undefined ? { type: b.dataset.sel, id: b.dataset.id } : { type: b.dataset.sel }); return; }
  if (b.dataset.tab) { openNote(b.dataset.tab); return; }
  if (b.dataset.note) {
    const id = b.dataset.note;
    if (e.shiftKey && S.lastPick) { pickRange(S.lastPick, id); return; }
    if (e.ctrlKey || e.metaKey || e.target.closest("[data-pick]") || S.pickMode || S.picked.size) { togglePick(id); return; }
    openNote(id); return;
  }
  if (b.dataset.cmd) { closePop(); runCmd(b.dataset.cmd); return; }
  if (b.dataset.pop) { if (popAnchor === b) { closePop(); return; } toolbarPop(b.dataset.pop, b); return; }
  if (b.dataset.chip !== undefined) { $("#activeChips")._fns[+b.dataset.chip](); renderList(true); saveSession(); return; }
  if (b.dataset.rmtag) { const n = S.notes.get(S.active); n.tags = (n.tags || []).filter((x) => x !== b.dataset.rmtag); n.updated = Date.now(); markNote(n.id); refreshTags(); return; }
  if (b.dataset.sugtag) { addTag(b.dataset.sugtag); return; }
  if (b.dataset.crumb === "nb") { moveMenu(b, S.active); return; }
  if (b.dataset.crumb === "stack") { const nb = S.nbs.get(S.notes.get(S.active)?.nb); if (nb) setSel({ type: "stack", id: nb.stack }); return; }
  switch (b.dataset.act || b.id) {
    case "new": case "sideNew": case "tabAdd": newNote(); break;
    case "listNew": moodboardPicker(); break;
    case "share": shareModal(S.active); break;
    case "sharelink": shareQuickLink(S.active); break;
    case "mbexport": mbExport(S.active); break;
    case "sideNewNb": case "secNewNb": newNotebook(); break;
    case "sideSettings": settingsModal(); break;
    case "listFilter": filterModal(); break;
    case "listSort": sortPop(b); break;
    case "listPick": S.pickMode = !S.pickMode; if (!S.pickMode) S.picked.clear(); renderList(); break;
    case "clearfilters": S.filter = blankFilter(); renderList(true); saveSession(); break;
    case "emptytrash": emptyTrash(); break;
    case "expand": setExpanded(!S.expanded); break;
    case "restoremodal": restoreModal(); break;
    case "fullscreen": setFullscreen(!S.fullscreen); break;
    case "fav": { const n = S.notes.get(S.active); n.fav = !n.fav; markNote(n.id); b.classList.toggle("on", n.fav); renderList(); renderSidebar(); break; }
    case "notemenu": noteMenu(b); break;
    case "restore": restoreNote(S.active); break;
    case "purge": purgeNote(S.active); break;
    case "reminder": reminderPop(b); break;
    case "prio": prioPop(b); break;
    case "stage": if (!S.notes.get(S.active)?.trashed) stagePop(b, [S.active]); break;
    case "sideNewTpl": templatePicker(); break;
    case "tpldone": endTplEdit(); break;
    case "tplback": endTplEdit(); break;
    case "mobback": if (history.state && history.state.fn === "note") history.back(); else mobShowList(); break;
    case "navBack": goHist(-1); break;
    case "navFwd": goHist(1); break;
    case "drawerBtn": $("#app").classList.toggle("drawer"); break;
    case "drawerScrim": $("#app").classList.remove("drawer"); break;
    case "findNext": showFind(1); break;
    case "findPrev": showFind(-1); break;
    case "findClose": closeFind(); break;
  }
});
$("#drawerScrim").addEventListener("click", () => $("#app").classList.remove("drawer"));

function imageMenu(img) {
  menu(img, [
    { h: "Tamanho da imagem" },
    ...[["w-s", "Pequena"], ["w-m", "Média"], ["w-l", "Largura total"], ["", "Original"]].map(([c, l]) => ({ label: l, checked: c ? img.classList.contains(c) : !/w-[sml]/.test(img.className), run: () => { img.classList.remove("w-s", "w-m", "w-l"); if (c) img.classList.add(c); finishImg(img); } })),
    "-",
    { icon: "ac", label: "Centralizar", checked: img.classList.contains("center"), run: () => { img.classList.toggle("center"); finishImg(img); } },
    { icon: "trash", label: "Remover imagem", danger: true, run: () => { img.remove(); onDocChange(); } }
  ], { below: true });
}
function finishImg(img) { img.classList.remove("selected"); onDocChange(); }
/* com uma imagem selecionada: Enter/↓ cria linha embaixo, ↑ cria em cima, Delete apaga */
document.addEventListener("keydown", (e) => {
  if (!ED || ED.doc.contentEditable !== "true" || e.ctrlKey || e.metaKey || e.altKey) return;
  const img = ED.doc.querySelector("img.selected"); if (!img) return;
  const k = e.key;
  if (k === "Delete" || k === "Backspace") { e.preventDefault(); e.stopImmediatePropagation(); closePop(); img.remove(); ensureTrail(ED.doc); onDocChange(); return; }
  if (k !== "Enter" && k !== "ArrowDown" && k !== "ArrowUp") return;
  e.preventDefault(); e.stopImmediatePropagation(); closePop();
  img.classList.remove("selected");
  let top = img; while (top.parentNode && top.parentNode !== ED.doc) top = top.parentNode;
  const up = k === "ArrowUp";
  let p = up ? top.previousElementSibling : top.nextElementSibling;
  if (!(p && p.tagName === "P" && !p.textContent.trim() && !p.querySelector("img,.mb-embed"))) { p = document.createElement("p"); p.innerHTML = "<br>"; top.parentNode.insertBefore(p, up ? top : top.nextSibling); }
  ED.doc.focus({ preventScroll: true }); caretAt(p); p.scrollIntoView({ block: "nearest" }); onDocChange();
}, true);
function sc0BelowClick() {
  const sc = $("#edScroll"); if (!sc) return;
  sc.addEventListener("mousedown", (e) => {
    if (!ED || ED.doc.contentEditable !== "true" || e.button !== 0) return;
    if (e.target !== sc && !(e.target.classList && e.target.classList.contains("page"))) return;
    const r = ED.doc.getBoundingClientRect(); if (e.clientY < r.bottom - 2) return;
    e.preventDefault();
    if (!ED.doc.firstElementChild) { ED.doc.focus(); return; }
    ensureTrail(ED.doc);
    const last = ED.doc.lastElementChild; ED.doc.focus({ preventScroll: true });
    if (last) caretAt(last, true);
  });
}

document.addEventListener("input", (e) => {
  const t = e.target;
  if (ED && t === ED.doc) {
    if (e.inputType === "insertText" && (e.data === "/" || e.data === "@")) openTrigger(e.data);
    else if (TRIG) updateTrigger();
    if (e.inputType === "insertParagraph") { const li = selEl()?.closest("ul.check > li"); if (li && !li.textContent.trim()) li.removeAttribute("data-done"); }
    onDocChange(); return;
  }
  if (ED && t === ED.title) { onTitleChange(); return; }
  if (t.id === "search") {
    S.q = t.value.trim();
    renderList(); renderSidebar();
    if (ED) highlightDoc(S.q);
    return;
  }
  if (t.id === "findIn") { runFind(); return; }
  if (t.id === "tagIn") { tagSuggest(t); return; }
});

document.addEventListener("selectionchange", () => {
  if (!ED) return;
  const s = getSelection();
  if (s.rangeCount && inDoc(s.anchorNode)) { saveSel(); updateToolbarSoon(); updateLineHint(); updateWordCountSoon(); if (TRIG) updateTrigger(true); }
  else { hideLineHint(); if (wcMode === "sel") updateWordCountSoon(); }
});
const updateToolbarSoon = debounce(updateToolbar, 60);

document.addEventListener("paste", async (e) => {
  if (!ED || !ED.doc.contains(e.target) || ED.doc.contentEditable !== "true") return;
  const cd = e.clipboardData;
  const files = [...cd.files].filter((f) => f.type.startsWith("image/"));
  if (files.length) { e.preventDefault(); saveSel(); insertImages(files); return; }
  const html = cd.getData("text/html");
  if (html && !e.shiftKey) {
    e.preventDefault();
    if (selEl()?.closest("pre")) document.execCommand("insertText", false, cd.getData("text/plain"));
    else { document.execCommand("insertHTML", false, webImgHTML(sanitize(html))); hydrateEmbeds(ED.doc); hydrateImgs(ED.doc); ensureTrail(ED.doc); }
    onDocChange();
    return;
  }
  const text = cd.getData("text/plain");
  if (!text && !WEB && api.clipboardImages) { e.preventDefault(); saveSel(); clipboardFiles().then((fs) => { if (fs.length) insertImages(fs); }); return; }
  if (/^(https?:\/\/|www\.)\S+$/.test(text.trim()) && S.prefs.autolink && !selEl()?.closest("a,pre")) {
    e.preventDefault();
    const url = normUrl(text.trim()); const s = getSelection();
    if (!s.isCollapsed) document.execCommand("createLink", false, url);
    else document.execCommand("insertHTML", false, `<a href="${esc(url)}">${esc(text.trim())}</a>&nbsp;`);
    onDocChange();
  }
});
document.addEventListener("dragover", (e) => { if (ED && ED.doc.contains(e.target) && [...e.dataTransfer.types].includes("Files")) e.preventDefault(); });
document.addEventListener("drop", (e) => {
  if (!ED || !ED.doc.contains(e.target)) return;
  const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith("image/"));
  if (!files.length) return;
  e.preventDefault();
  const pos = document.caretRangeFromPoint(e.clientX, e.clientY);
  if (pos) savedRange = pos;
  insertImages(files);
});
$("#imgInput").addEventListener("change", (e) => { insertImages([...e.target.files]); e.target.value = ""; });

/* arrastar notas: reordenar, mover para caderno ou lixeira */
let dragId = null, dropAt = null;
const clearDropMarks = () => $$(".drop-before,.drop-after").forEach((x) => x.classList.remove("drop-before", "drop-after"));
document.addEventListener("dragstart", (e) => {
  const c = e.target.closest?.(".card"); if (!c) return;
  dragId = c.dataset.note; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", titleOf(S.notes.get(dragId)));
  requestAnimationFrame(() => { c.classList.add("dragging"); $("#app").classList.add("note-drag"); $("#notes").classList.add("dragging-on"); });
});
document.addEventListener("dragend", () => {
  dragId = null; dropAt = null; clearDropMarks();
  $$(".dragging,.drop,.over").forEach((x) => x.classList.remove("dragging", "drop", "over"));
  $("#app").classList.remove("note-drag"); $("#notes").classList.remove("dragging-on");
});
$("#notes").addEventListener("dragover", (e) => {
  if (!dragId) return; e.preventDefault(); e.dataTransfer.dropEffect = "move";
  let c = e.target.closest(".card");
  if (!c) { const cards = $$(".card", $("#notes")); c = cards[cards.length - 1]; if (!c) return; dropAt = { id: c.dataset.note, after: true }; }
  else { const r = c.getBoundingClientRect(); dropAt = { id: c.dataset.note, after: e.clientY > r.top + r.height / 2 }; }
  if (dropAt.id === dragId) { clearDropMarks(); return; }
  clearDropMarks(); c.classList.add(dropAt.after ? "drop-after" : "drop-before");
});
$("#notes").addEventListener("dragleave", (e) => { if (!$("#notes").contains(e.relatedTarget)) clearDropMarks(); });
$("#notes").addEventListener("drop", (e) => { if (!dragId || !dropAt || dropAt.id === dragId) return; e.preventDefault(); reorderNote(dragId, dropAt.id, dropAt.after); });
const td = $("#trashDrop");
td.addEventListener("dragover", (e) => { if (!dragId) return; e.preventDefault(); td.classList.add("over"); clearDropMarks(); });
td.addEventListener("dragleave", () => td.classList.remove("over"));
td.addEventListener("drop", (e) => { if (!dragId) return; e.preventDefault(); const id = dragId; td.classList.remove("over"); if (S.picked.has(id) && S.picked.size > 1) bulkTrash(); else trashNote(id); });
$("#sideNav").addEventListener("dragover", (e) => { const d = e.target.closest("[data-drop]"); if (!d || !dragId) return; e.preventDefault(); $$(".drop").forEach((x) => x !== d && x.classList.remove("drop")); d.classList.add("drop"); });
$("#sideNav").addEventListener("dragleave", (e) => { const d = e.target.closest("[data-drop]"); if (d && !d.contains(e.relatedTarget)) d.classList.remove("drop"); });
$("#sideNav").addEventListener("drop", (e) => { const d = e.target.closest("[data-drop]"); if (!d || !dragId) return; e.preventDefault(); const many = S.picked.has(dragId) && S.picked.size > 1; if (d.dataset.drop === "trash") many ? bulkTrash() : trashNote(dragId); else if (d.dataset.drop.startsWith("stage:")) { const k = d.dataset.drop.slice(6), ids = many ? [...S.picked] : [dragId]; setStage(ids, k); d.classList.remove("drop"); renderAfterStage(); toast(`${ids.length > 1 ? plural(ids.length, "nota", "notas") : "Nota"} em “${stageOf(k).label}”`); } else many ? bulkMove(d.dataset.drop) : moveNote(dragId, d.dataset.drop); });

function reorderNote(id, targetId, after) {
  const arr = visibleNotes();
  const ids = arr.map((n) => n.id).filter((x) => x !== id);
  let i = ids.indexOf(targetId); if (i < 0) return;
  ids.splice(after ? i + 1 : i, 0, id);
  const slots = arr.map(ordOf).sort((a, b) => a - b);
  for (let k = 1; k < slots.length; k++) if (slots[k] <= slots[k - 1]) slots[k] = slots[k - 1] + 0.001;
  ids.forEach((nid, k) => { const n = S.notes.get(nid); if (n && n.order !== slots[k]) { n.order = slots[k]; markNote(nid); } });
  const first = new Map($$(".card", $("#notes")).map((c) => [c.dataset.note, c.getBoundingClientRect().top]));
  if (S.sort.by !== "manual") { S.sort = { by: "manual", dir: "asc" }; saveSession(); toast("Ordem manual ativada. Arraste as notas para organizar."); }
  renderList(false, true);
  $$(".card", $("#notes")).forEach((c) => {
    const old = first.get(c.dataset.note); if (old === undefined) return;
    const dy = old - c.getBoundingClientRect().top; if (!dy) return;
    c.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], { duration: 320, easing: "cubic-bezier(.22,1,.36,1)" });
  });
  const moved = $(`.card[data-note="${id}"]`);
  if (moved) moved.animate([{ boxShadow: "0 0 0 2px var(--accent)" }, { boxShadow: "0 0 0 0 transparent" }], { duration: 700 });
}

/* menu de contexto dos cartões */
/* esvaziar a lixeira (também pelo botão direito na barra lateral, sem abrir) */
async function emptyTrash() {
  const tr = [...S.notes.values()].filter((n) => n.trashed);
  if (!tr.length) { toast("A lixeira já está vazia"); return; }
  if (!(await ask({ title: "Esvaziar a lixeira?", text: `${plural(tr.length, "nota sai", "notas saem")} da lixeira. Se se arrepender, dá para recuperar por 14 dias em Configurações › Restaurar.`, ok: "Esvaziar", danger: true, icon: "trash" }))) return;
  const finish = () => {
    tr.forEach((n) => { S.notes.delete(n.id); deleted.add(n.id); dirty.delete(n.id); S.tabs = S.tabs.filter((x) => x !== n.id); if (S.active === n.id) S.active = null; });
    S.picked.clear();
    $$(".toast").forEach((t) => { t.classList.add("out"); setTimeout(() => t.remove(), 200); }); /* "Desfazer" antigo não vale mais */
    queueSave(); renderAll(); cleanAttachments();
    const row = $('#sideNav [data-sel="trash"]'); if (row) { row.classList.remove("emptied"); void row.offsetWidth; row.classList.add("emptied"); }
    toast(`Lixeira esvaziada · ${plural(tr.length, "nota excluída", "notas excluídas")}`, api.backupList ? { label: "Recuperar", run: () => restoreModal() } : undefined);
  };
  /* se a lixeira estiver aberta na lista, as notas saem uma a uma */
  const cards = S.sel.type === "trash" && !document.documentElement.classList.contains("no-anim") ? $$("#notes .card") : [];
  if (!cards.length) return finish();
  cards.forEach((c, i) => { c.style.height = c.offsetHeight + "px"; c.style.animationDelay = Math.min(i, 8) * 35 + "ms"; c.classList.add("leaving"); });
  setTimeout(finish, 300 + Math.min(cards.length, 8) * 35);
}
function trashCtx(e, row) {
  const n = [...S.notes.values()].filter((x) => x.trashed).length;
  const fake = { getBoundingClientRect: () => ({ left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY }) };
  row.classList.add("ctx");
  const p = menu(fake, [
    { h: n ? `Lixeira · ${plural(n, "nota", "notas")}` : "Lixeira" },
    n ? { icon: "trash", label: "Esvaziar lixeira…", danger: true, run: emptyTrash } : { icon: "check", label: "A lixeira está vazia", style: "color:var(--faint);pointer-events:none" },
    "-",
    { icon: "open", label: "Abrir lixeira", run: () => setSel({ type: "trash" }) },
    ...(api.backupList ? [{ icon: "restore", label: "Recuperar notas excluídas…", run: () => restoreModal() }] : [])
  ]);
  p.classList.add("trash-ctx");
  new MutationObserver((_, o) => { if (!p.isConnected) { row.classList.remove("ctx"); o.disconnect(); } }).observe(document.body, { childList: true });
}

document.addEventListener("contextmenu", (e) => {
  const tr = e.target.closest('#sideNav [data-sel="trash"]'); if (tr) { e.preventDefault(); trashCtx(e, tr); return; }
  const c = e.target.closest(".card"); if (!c) return;
  e.preventDefault();
  noteCtx(e, c);
});

/* aba Modelos: eventos */
document.addEventListener("click", (e) => {
  const v = e.target.closest("#tplView"); if (!v) return;
  const a = e.target.closest("[data-tvact]");
  const id = TV.sel;
  if (a) {
    const k = a.dataset.tvact;
    if (k === "new") return newTemplate();
    if (k === "close") { TV.sel = null; return paintTvSide(); }
    if (k === "use") return useTemplate(id);
    if (k === "edit") return startTplEdit(id);
    if (k === "dup") return dupTemplate(id);
    if (k === "more") return menu(a, [{ icon: "edit", label: "Editar", run: () => startTplEdit(id) }, { icon: "type", label: "Renomear", run: () => renameTemplate(id) }, { icon: "dup", label: "Duplicar", run: () => dupTemplate(id) }, "-", { icon: "trash", label: "Excluir modelo", danger: true, run: () => deleteTemplate(id) }], { right: true });
    return;
  }
  const rm = e.target.closest("[data-tvrmtag]");
  if (rm) { const t = getTpl(id); setTplDef(id, { tags: (t.tags || []).filter((g) => g !== rm.dataset.tvrmtag) }); paintTvSide(); return; }
  const c = e.target.closest("[data-tv]"); if (c) tvSelect(c.dataset.tv);
});
document.addEventListener("dblclick", (e) => { const c = e.target.closest("#tplView [data-tv]"); if (c) useTemplate(c.dataset.tv); });
document.addEventListener("change", (e) => {
  const d = e.target.closest?.("#tplView [data-tvdef]"); if (!d || !TV.sel) return;
  setTplDef(TV.sel, { [d.dataset.tvdef]: d.value });
  if (d.dataset.tvdef === "stage") renderTplView();
  toast("Padrão do modelo atualizado");
});
document.addEventListener("keydown", (e) => {
  const t = e.target;
  if (t.id === "tvTagIn" && e.key === "Enter") {
    e.preventDefault();
    const g = t.value.replace(/^#/, "").trim().slice(0, 40); if (!g || !TV.sel) return;
    const cur = getTpl(TV.sel).tags || [];
    if (!cur.some((x) => x.toLowerCase() === g.toLowerCase())) setTplDef(TV.sel, { tags: [...cur, g] });
    paintTvSide(); setTimeout(() => $("#tvTagIn")?.focus(), 0);
    return;
  }
  if (t.closest?.("#tplView [data-tv]") && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); tvSelect(t.closest("[data-tv]").dataset.tv); }
});

/* teclado */
document.addEventListener("keydown", (e) => {
  const t = e.target, mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (TRIG && ED && t === ED.doc) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); moveTrigSel(e.key === "ArrowDown" ? 1 : -1); return; }
    if (e.key === "Enter" || e.key === "Tab") { if (TRIG.items.length) { e.preventDefault(); chooseTrig(TRIG.sel); return; } }
    if (e.key === "Escape") { e.preventDefault(); closeTrigger(); return; }
  }
  if ((t.matches?.("[data-sel],[data-tab]")) && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); t.click(); return; }
  const inText = t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || "");
  if (!inText && !$(".scrim") && !popEl) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a") { e.preventDefault(); pickAll(); return; }
    if ((e.key === "Delete" || e.key === "Backspace") && S.picked.size) { e.preventDefault(); S.sel.type === "trash" ? bulkPurge() : bulkTrash(); return; }
  }
  if (e.key === "Escape" && !inText && !popEl && !$(".scrim") && (S.picked.size || S.pickMode)) { clearPicks(); return; }
  if (e.key === "Escape") {
    if (popEl) { closePop(); return; }
    const sc = $$(".scrim:not(.closing)").pop(); if (sc) { sc.close(); return; }
    if ($("#findbar")) { closeFind(); return; }
    if (REV) { closeReview(); return; }
    if ($("#app").classList.contains("drawer")) { $("#app").classList.remove("drawer"); return; }
    if (S.fullscreen) { setFullscreen(false); return; }
    if (S.expanded) { setExpanded(false); return; }
    if (t.id === "search" && t.value) { t.value = ""; S.q = ""; renderList(true); renderSidebar(); highlightDoc(""); return; }
  }
  if (popEl && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
    const items = $$(".mi", popEl); if (!items.length) return;
    e.preventDefault(); const i = items.indexOf(document.activeElement);
    items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length].focus(); return;
  }
  if (t.id === "findIn" && e.key === "Enter") { e.preventDefault(); showFind(e.shiftKey ? -1 : 1); return; }
  if (t.id === "tagIn") {
    if (e.key === "Enter" || e.key === ",") { e.preventDefault(); const first = $(".suggest .mi.focus"); addTag(first ? first.dataset.sugtag : t.value); return; }
    if (e.key === "Backspace" && !t.value) { const n = S.notes.get(S.active); if (n.tags?.length) { n.tags.pop(); markNote(n.id); refreshTags(); } return; }
  }
  if (ED && t === ED.title) {
    if (e.key === "Enter" || (e.key === "ArrowDown" && t.selectionStart === t.value.length)) {
      e.preventDefault();
      ED.doc.focus(); const first = ED.doc.firstElementChild && !ED.doc.firstElementChild.matches(".audio-block,table,hr") ? ED.doc.firstElementChild : ED.doc; const r = document.createRange(); r.selectNodeContents(first); r.collapse(true); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return;
    }
  }
  if (ED && t === ED.doc) {
    if (!mod && (e.key === " " || e.key === "Enter")) tryAutolink();
    if (!mod && autoCap(e)) return;
    const cell = selEl()?.closest("td,th");
    if (e.key === "Tab" && cell) {
      e.preventDefault();
      const cells = [...cell.closest("table").querySelectorAll("td,th")]; let i = cells.indexOf(cell) + (e.shiftKey ? -1 : 1);
      if (i >= cells.length) { const tr = cell.closest("tr").cloneNode(true); tr.querySelectorAll("td,th").forEach((c) => (c.innerHTML = "<br>")); cell.closest("tbody,table").appendChild(tr); onDocChange(); i = cells.length; }
      const all = [...cell.closest("table").querySelectorAll("td,th")]; const nc = all[Math.max(0, i)];
      const r = document.createRange(); r.selectNodeContents(nc); r.collapse(false); const sl = getSelection(); sl.removeAllRanges(); sl.addRange(r); return;
    }
    if (e.key === "Tab") { e.preventDefault(); if (selEl()?.closest("li")) exec(e.shiftKey ? "outdent" : "indent"); else if (!e.shiftKey) exec("insertText", "    "); return; }
    if (e.key === "Backspace" && !mod) {
      const s = getSelection(); const li = selEl()?.closest("ul.check > li");
      if (li && s.isCollapsed && !li.textContent && li.parentNode.children.length === 1) { e.preventDefault(); toggleChecklist(); return; }
    }
  }
  if (e.key === "F5") { e.preventDefault(); insertDateTime(); return; }
  if (e.key === "F7") { e.preventDefault(); proofText(); return; }
  if (e.altKey && e.key === "ArrowLeft") { e.preventDefault(); goHist(-1); return; }
  if (e.altKey && e.key === "ArrowRight") { e.preventDefault(); goHist(1); return; }
  if (!mod) return;
  if (k === "n" && e.shiftKey) { e.preventDefault(); newNotebook(); }
  else if (k === "n") { e.preventDefault(); newNote(); }
  else if (k === "k" && e.shiftKey) { e.preventDefault(); if (ED) openLinkEditor(); }
  else if (k === "k") { e.preventDefault(); if (S.expanded) setExpanded(false); $("#search").focus(); $("#search").select(); }
  else if (k === "f" && !e.shiftKey) { e.preventDefault(); if (ED) openFind(); else $("#search").focus(); }
  else if (k === "e" && e.shiftKey) { e.preventDefault(); setExpanded(!S.expanded); }
  else if (k === "l" && e.shiftKey) { e.preventDefault(); if (ED) toggleChecklist(); }
  else if (k === "w") { e.preventDefault(); if (S.active) closeTab(S.active); }
  else if (k === "s") { e.preventDefault(); flushSave(); toast("Tudo salvo — o app salva sozinho enquanto você digita"); }
  else if (k === "tab") { e.preventDefault(); if (S.tabs.length > 1) { const i = S.tabs.indexOf(S.active); openNote(S.tabs[(i + (e.shiftKey ? -1 : 1) + S.tabs.length) % S.tabs.length]); } }
  else if (k === "=" || k === "+") { e.preventDefault(); setZoom((S.prefs.zoom || 1) + .1); }
  else if (k === "-") { e.preventDefault(); setZoom((S.prefs.zoom || 1) - .1); }
  else if (k === "0") { e.preventDefault(); setZoom(1); }
  else if (k === "y" && ED && t === ED.doc) { e.preventDefault(); runCmd("redo"); }
});
window.addEventListener("resize", debounce(() => { if (innerWidth > 980) $("#app").classList.remove("drawer"); }, 100));

/* =========================================================
   Início
   ========================================================= */
function welcomeNote(nbId) {
  const now = Date.now();
  const html = `<p>Este é o seu novo app de notas. Algumas coisas para experimentar:</p>
<h2>Escrever e formatar</h2>
<ul><li>Use a barra no topo para <b>negrito</b>, <i>itálico</i>, <u>sublinhado</u>, <span style="color: #4b8cf0;">cores</span>, <span style="background-color: #ffd60a55;">destaque</span>, tamanhos e fontes.</li>
<li>Cole um endereço como www.youtube.com e ele vira um link. Clique no link para abrir, copiar ou editar.</li>
<li>Arraste uma imagem para cá, cole com Ctrl+V ou use o botão de imagem.</li></ul>
<h2>Organizar</h2>
<ul class="check"><li data-done="">Crie cadernos no + ao lado de “Cadernos”</li><li>Junte cadernos numa pilha pelo menu ⋯ do caderno</li><li>Adicione etiquetas, prioridade e lembretes no rodapé da nota</li><li>Filtre e classifique pelos botões acima da lista de notas</li></ul>
<blockquote>Tudo é salvo sozinho enquanto você digita. Ao fechar e abrir o app, ele volta exatamente onde você parou.</blockquote>
<p>Atalhos úteis: <b>Ctrl+N</b> nova nota · <b>Ctrl+K</b> pesquisar · <b>Ctrl+F</b> localizar · <b>Ctrl+Shift+E</b> expandir · <b>F11</b> tela cheia (Esc sai).</p>`;
  const tmp = inertDiv(html);
  return { id: uid("nt_"), nb: nbId, title: "Bem-vindo ao ForeverNote", html, text: tmp.innerText, tags: ["começo"], prio: 0, reminder: null, reminderDone: false, fav: true, trashed: false, created: now, updated: now };
}

/* =========================================================
   Moodboard: painel visual (fotos, cores, textos)
   ========================================================= */
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const r3 = (v) => Math.round(v * 1000) / 1000;
const MB_UI = '"Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,sans-serif';
const MB_FONTS = [["", "Padrão", "var(--ui)", MB_UI], ["serif", "Serif", "Lora, Georgia, serif"], ["slab", "Slab", "'Roboto Slab', Rockwell, serif"], ["script", "Script", "'Dancing Script', cursive"], ["hand", "À mão", "Caveat, 'Segoe Print', cursive"]];
const boardFontCss = (f, forCanvas) => { const x = MB_FONTS.find((y) => y[0] === (f || "")) || MB_FONTS[0]; return forCanvas && x[3] ? x[3] : x[2]; };
const MB_RATIOS = [["Retrato", "4:5", 1.25], ["Quadrado", "1:1", 1], ["Story", "9:16", 1.7778], ["Paisagem", "4:3", 0.75], ["A4", "folha", 1.4142]];
const MB_SIZES = [1.6, 2, 2.4, 2.8, 3.2, 3.6, 4, 4.4, 4.8, 5.6, 6.4, 7.2, 8, 9.6, 11.2, 12.8, 14.4, 16, 19.2, 22.4];
const MB_SWATCHES = ["#20151a", "#ffffff", "#f6d5cf", "#e9a7a0", "#d46a7e", "#c0304f", "#9e1b32", "#7a1f2b", "#f3e2d3", "#e8c9a0", "#c99a6a", "#a7703f", "#7b4a2d", "#4a2e22", "#efe3ea", "#cfa9c4", "#9a6b8f", "#e3e7ee", "#9aa7b8", "#2b2b2b"];
const MB_BGS = ["#ffffff", "#faf6f4", "#f6efe9", "#f3e7df", "#f7ecef", "#eef0f4", "#eef1ea", "#e8e1d9", "#2a2224", "#1b1d22"];
const PAL = { gap: 3, dmax: 13, margin: 2.6, label: 4.4 };   // medidas em % da largura da folha
const PAL_DEF = ["#f3d9cf", "#e2b2a2", "#c98b7b", "#a45a5a", "#5b3a36"];
function blankBoard() { return { v: 2, bg: "#faf6f4", ratio: 1.25, items: [] }; }
let BRD = null;                 // editor aberto: { id, sel, view, base, ptrs, ... }
const HIST = new Map();         // histórico de desfazer por moodboard
let MBCLIP = null;              // item copiado (Ctrl+C)

/* ---------- utilidades de cor ---------- */
const hex2rgb = (h) => { const m = /^#?([0-9a-f]{6})$/i.exec(h || ""); if (!m) return [200, 200, 200]; const n = parseInt(m[1], 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const hexOf = (rgb) => "#" + rgb.map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, "0")).join("");
const lum = (h) => { const [r, g, b] = hex2rgb(h); return (0.299 * r + 0.587 * g + 0.114 * b) / 255; };
function normHex(v) { v = String(v || "").trim().replace(/^#/, ""); if (/^[0-9a-f]{3}$/i.test(v)) v = v.split("").map((c) => c + c).join(""); return /^[0-9a-f]{6}$/i.test(v) ? "#" + v.toLowerCase() : null; }
const hexLabelColor = (bg) => (lum(bg) > 0.55 ? "rgba(32,24,28,.68)" : "rgba(255,255,255,.78)");
function copyText(txt, msg) {
  const ok = () => toast(msg || "Copiado");
  try { navigator.clipboard.writeText(txt).then(ok, fallback); } catch (e) { fallback(); }
  function fallback() { const t = document.createElement("textarea"); t.value = txt; t.style.cssText = "position:fixed;opacity:0"; document.body.appendChild(t); t.select(); try { document.execCommand("copy"); ok(); } catch (e) { toast("Não consegui copiar"); } t.remove(); }
}
const LIN = Array.from({ length: 256 }, (_, i) => { const c = i / 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); });
function rgb2lab(r, g, b) {
  const R = LIN[r], G = LIN[g], B = LIN[b];
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047), y = f(R * 0.2126 + G * 0.7152 + B * 0.0722), z = f((R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
const dE = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/* ---------- imagens (cache) ---------- */
const MB_IMG = new Map();
function mbLoadImg(src) {
  if (!src) return Promise.resolve(null);
  if (MB_IMG.has(src)) return MB_IMG.get(src);
  const p = new Promise((res) => { const i = new Image(); i.decoding = "async"; i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
  MB_IMG.set(src, p); if (MB_IMG.size > 60) MB_IMG.delete(MB_IMG.keys().next().value);
  return p;
}
const MB_SMALL = new WeakMap();
function sampleImg(img, u, v) {
  let c = MB_SMALL.get(img);
  if (!c) { const k = Math.min(1, 360 / Math.max(img.naturalWidth, img.naturalHeight)); c = document.createElement("canvas"); c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k)); c.getContext("2d", { willReadFrequently: true }).drawImage(img, 0, 0, c.width, c.height); MB_SMALL.set(img, c); }
  const x = clamp(Math.round(u * (c.width - 1)), 1, Math.max(1, c.width - 2)), y = clamp(Math.round(v * (c.height - 1)), 1, Math.max(1, c.height - 2));
  try { const d = c.getContext("2d", { willReadFrequently: true }).getImageData(x - 1, y - 1, 3, 3).data; const s = [0, 0, 0]; for (let i = 0; i < d.length; i += 4) { s[0] += d[i]; s[1] += d[i + 1]; s[2] += d[i + 2]; } return hexOf(s.map((v2) => v2 / 9)); } catch (e) { return null; }
}
function boardImageFile(file) {
  return new Promise((res, rej) => {
    if (!file || !/^image\//.test(file.type)) return rej(new Error("tipo"));
    const fr = new FileReader();
    fr.onload = () => {
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, 1400 / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k));
        const c = document.createElement("canvas"); c.width = w; c.height = h;
        const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, w, h); x.drawImage(img, 0, 0, w, h);
        let src; try { src = c.toDataURL("image/jpeg", 0.85); } catch (e) { src = fr.result; }
        res({ src, ratio: img.width / img.height });
      };
      img.onerror = rej; img.src = fr.result;
    };
    fr.onerror = rej; fr.readAsDataURL(file);
  });
}

/* ---------- modelo de dados ---------- */
function mbMigrate(b) {
  if (!b || !Array.isArray(b.items)) return blankBoard();
  if (b.v >= 2) return b;
  b.items.forEach((it) => {
    if (it.type === "image" && it.rad != null) it.rad = r3(it.rad / 6.8);
    if (it.type === "text") { if (it.spacing && it.ls == null) it.ls = r3(it.spacing / 40); delete it.spacing; }
    if (it.type === "color") { delete it.rad; delete it.h; }
  });
  b.v = 2; return b;
}
const itemH = (b, it) => (it.type === "color" ? it.w / (b.ratio || 1.25) : it.h || 6);
const itemBox = (b, it) => ({ x: it.x, y: it.y, w: it.w, h: itemH(b, it) });
const topZ = (b) => b.items.reduce((m, x) => Math.max(m, x.z || 0), 0);
const palItems = (b) => b.items.filter((i) => i.type === "color" && i.pal);
function snap(b) { return { ...b, grid: b.grid ? { ...b.grid, area: { ...b.grid.area }, spans: b.grid.spans ? b.grid.spans.map((x) => [...x]) : undefined } : undefined, items: b.items.map((it) => ({ ...it })) }; }
function cloneBoardFresh(b) { const c = snap(mbMigrate(b)); c.items.forEach((it) => { it.id = uid("mb_"); delete it.locked; }); return c; }

/* grade: board.grid = { cols, rows, area:{x,y,w,h} (% da folha), gap (% da largura), rad, spans? } */
function gridRects(b) {
  const g = b.grid; if (!g) return [];
  const R = b.ratio || 1.25, A = g.area, gx = g.gap, gy = g.gap / R;
  const cw = (A.w - gx * (g.cols + 1)) / g.cols, ch = (A.h - gy * (g.rows + 1)) / g.rows;
  const spans = g.spans || Array.from({ length: g.cols * g.rows }, (_, i) => [i % g.cols, Math.floor(i / g.cols), 1, 1]);
  return spans.map(([c, r, sw, sh]) => ({ x: A.x + gx + c * (cw + gx), y: A.y + gy + r * (ch + gy), w: cw * sw + gx * (sw - 1), h: ch * sh + gy * (sh - 1) }));
}
function layoutGrid(b) { const rs = gridRects(b); b.items.forEach((it) => { const r = it.cell != null && rs[it.cell]; if (r) { it.x = r3(r.x); it.y = r3(r.y); it.w = r3(r.w); it.h = r3(r.h); } }); }
function growBoard(b, newR) {
  const R = b.ratio || 1.25; if (newR <= R + 1e-4) return;
  const f = R / newR;
  b.items.forEach((it) => { it.y = r3(it.y * f); if (it.type !== "color") it.h = r3((it.h || 0) * f); });
  if (b.grid) { b.grid.area.y *= f; b.grid.area.h *= f; }
  b.ratio = r3(newR); layoutGrid(b);
}
/* faixa da paleta: sempre dentro da folha, centralizada, embaixo do conteúdo (cresce a folha se faltar espaço) */
function layoutPalette(b, o = {}) {
  const pal = palItems(b).sort((a, c) => (a.pi || 0) - (c.pi || 0)); if (!pal.length) return;
  pal.forEach((p, i) => (p.pi = i));
  const n = pal.length, d = Math.min(PAL.dmax, (100 - PAL.gap * (n + 1)) / n), total = n * d + (n - 1) * PAL.gap, x0 = (100 - total) / 2;
  const stripW = d + (b.hex ? PAL.label : 0), need = stripW + PAL.margin * 2;
  const others = b.items.filter((i) => !(i.type === "color" && i.pal));
  const bottom = () => others.reduce((m, i) => { const bb = itemBox(b, i); return Math.max(m, (bb.y + bb.h) * (b.ratio || 1.25)); }, 0);
  let R = b.ratio || 1.25, bw = bottom(), avail = R * 100 - bw;
  if (avail < need - 0.01) {
    if (o.noGrow && b.grid) { const A = b.grid.area; A.h = Math.max(25, (R * 100 - need) / R - A.y); layoutGrid(b); bw = bottom(); avail = R * 100 - bw; }
    else if (!o.noGrow) { growBoard(b, (bw + need) / 100); R = b.ratio; avail = R * 100 - bw; }
  }
  let topW = avail <= need * 2.2 ? bw + (avail - stripW) / 2 : bw + PAL.margin * 1.6;
  if (avail < need - 0.01) topW = Math.max(0, R * 100 - stripW - PAL.margin);
  pal.forEach((p, i) => { p.x = r3(x0 + i * (d + PAL.gap)); p.y = r3(topW / R); p.w = r3(d); delete p.h; });
}
function mkGrid(o) {
  const b = { v: 2, bg: o.bg || "#faf6f4", ratio: o.ratio || 1.25, items: [], hex: !!o.hex };
  b.grid = { cols: o.cols, rows: o.rows, area: o.area || { x: 0, y: 0, w: 100, h: 100 }, gap: o.gap == null ? 2.4 : o.gap, rad: o.rad == null ? 1.4 : o.rad };
  if (o.spans) b.grid.spans = o.spans;
  const cells = o.spans ? o.spans.length : o.cols * o.rows;
  for (let i = 0; i < cells; i++) b.items.push({ id: uid("mb_"), type: "image", src: "", cell: i, x: 0, y: 0, w: 10, h: 10, z: i + 1, rad: b.grid.rad });
  (o.extra || []).forEach((it) => b.items.push({ id: uid("mb_"), ...it }));
  layoutGrid(b);
  if (o.pal) { o.pal.forEach((c, i) => b.items.push({ id: uid("mb_"), type: "color", color: c, pal: true, pi: i, x: 0, y: 0, w: 10, z: 60 + i })); layoutPalette(b, { noGrow: true }); }
  return b;
}
const BOARD_TEMPLATES = [
  { id: "blank", name: "Em branco", desc: "Comece do zero e monte livre", make: () => blankBoard() },
  { id: "g22", name: "Grade 2 × 2", desc: "Quatro fotos em quadrado", make: () => mkGrid({ ratio: 1, cols: 2, rows: 2 }) },
  { id: "g33", name: "Grade 3 × 3", desc: "Nove fotos, estilo clássico", make: () => mkGrid({ ratio: 1.25, cols: 3, rows: 3 }) },
  { id: "hero", name: "Destaque", desc: "Uma foto grande e duas menores", make: () => mkGrid({ ratio: 1, cols: 3, rows: 2, spans: [[0, 0, 2, 2], [2, 0, 1, 1], [2, 1, 1, 1]] }) },
  { id: "mosaic", name: "Mosaico", desc: "Tamanhos variados, cara de revista", make: () => mkGrid({ ratio: 1.25, cols: 3, rows: 3, spans: [[0, 0, 2, 1], [2, 0, 1, 2], [0, 1, 1, 2], [1, 1, 1, 1], [1, 2, 2, 1]] }) },
  { id: "pal", name: "Fotos + paleta", desc: "Grade com as cores embaixo", make: () => mkGrid({ bg: "#ffffff", ratio: 1.1, cols: 3, rows: 2, area: { x: 0, y: 0, w: 100, h: 82 }, pal: PAL_DEF, hex: true }) },
  { id: "glam", name: "Conceito", desc: "Título, fotos e paleta", make: () => mkGrid({ bg: "#fbf3f4", ratio: 1.3, cols: 3, rows: 2, area: { x: 2, y: 12, w: 96, h: 68 }, pal: PAL_DEF, extra: [{ type: "text", text: "CONCEITO", x: 6, y: 4, w: 70, h: 6, z: 90, color: "#20151a", size: 5.6, font: "slab", weight: 700, align: "left", ls: 0.12 }] }) },
  { id: "story", name: "Story", desc: "Vertical 9:16 para o Instagram", make: () => mkGrid({ bg: "#f6efe9", ratio: 1.7778, cols: 2, rows: 3, area: { x: 2, y: 10, w: 96, h: 76 }, pal: PAL_DEF.slice(0, 4), extra: [{ type: "text", text: "Inspiração", x: 8, y: 2.6, w: 84, h: 5, z: 90, color: "#3a2a2a", size: 9.6, font: "script", weight: 700, align: "center", ls: 0 }] }) }
];
const boardText = (n) => "Moodboard" + ((n.board && n.board.items) || []).filter((i) => i.type === "text" && i.text).map((i) => " · " + i.text).join("");

/* ---------- criar ---------- */
function newMoodboard(tplId) {
  const custom = (S.prefs.boardTpls || []).find((t) => t.id === tplId);
  if (custom) { newNote({ kind: "moodboard", title: custom.name, board: cloneBoardFresh(custom.board), text: "Moodboard" }); return; }
  const t = BOARD_TEMPLATES.find((x) => x.id === tplId) || BOARD_TEMPLATES[0];
  newNote({ kind: "moodboard", title: t.id === "blank" ? "" : "Moodboard", board: t.make(), text: "Moodboard" });
}
function moodboardPicker(o = {}) {
  const mine = S.prefs.boardTpls || [];
  const existing = o.onPick ? [...S.notes.values()].filter((x) => x.kind === "moodboard" && !x.trashed && x.board && (x.board.items || []).length).sort((a, c) => (c.updated || 0) - (a.updated || 0)).slice(0, 30) : [];
  const card = (id, name, desc, board, i, del) => `<div class="tpl mb-tpl" role="button" tabindex="0" data-mbt="${esc(id)}" style="--i:${i}">
      <div class="tpl-prev mb-prev">${boardPreviewHTML(board)}</div>
      <div class="tpl-meta"><span class="tpl-ic">${ic(del ? "template" : "board")}</span><div><b>${esc(name)}</b><span>${esc(desc)}</span></div></div>
      ${del ? `<button class="mb-tdel" data-mbdel="${esc(id)}" title="Apagar modelo" aria-label="Apagar modelo">${ic("x")}</button>` : ""}</div>`;
  const m = modal(`<div class="m-head"><div class="m-ic">${ic("board")}</div><h2>${o.onPick ? "Inserir moodboard na nota" : "Novo moodboard"}</h2><button class="ib" id="mbX" aria-label="Fechar">${ic("x")}</button></div>
    <div class="m-body tpl-body">
      ${existing.length ? `<div class="mb-tsec">Seus moodboards <span class="mb-tsub">entram como cópia — o original não muda</span></div><div class="tpl-grid mb-grid">${existing.map((x, i) => card("note:" + x.id, titleOf(x), "Atualizado " + fmtDate(x.updated), x.board, i, false)).join("")}</div><div class="mb-tsec">Começar do zero</div>` : ""}
      ${mine.length ? `<div class="mb-tsec">Meus modelos</div><div class="tpl-grid mb-grid">${mine.map((t, i) => card(t.id, t.name, "Seu modelo salvo", t.board, i, true)).join("")}</div><div class="mb-tsec">Prontos</div>` : ""}
      <div class="tpl-grid mb-grid">${BOARD_TEMPLATES.map((t, i) => card(t.id, t.name, t.desc, t.make(), i + mine.length, false)).join("")}</div></div>`, { wide: true });
  m.querySelector(".modal").classList.add("tpl-modal");
  const pick = (id) => {
    m.close();
    if (!o.onPick) { newMoodboard(id); return; }
    if (id.startsWith("note:")) { const src = S.notes.get(id.slice(5)); if (src && src.board) { const b = cloneBoardFresh(src.board); b.title = (src.title || "").trim() || undefined; o.onPick(b, { copy: true }); } return; }
    const custom = mine.find((t) => t.id === id);
    if (custom) { const b = cloneBoardFresh(custom.board); b.title = custom.name; o.onPick(b, {}); return; }
    const t = BOARD_TEMPLATES.find((x) => x.id === id) || BOARD_TEMPLATES[0];
    o.onPick(mbMigrate(t.make()), {});
  };
  m.addEventListener("click", async (e) => {
    if (e.target.closest("#mbX")) return m.close();
    const d = e.target.closest("[data-mbdel]");
    if (d) {
      e.stopPropagation();
      const t = mine.find((x) => x.id === d.dataset.mbdel); if (!t) return;
      m.close();
      if (await ask({ title: "Apagar modelo?", text: `O modelo “${esc(t.name)}” sai da lista. Os moodboards já criados com ele não mudam.`, ok: "Apagar", danger: true, icon: "trash" })) {
        S.prefs.boardTpls = (S.prefs.boardTpls || []).filter((x) => x.id !== t.id); savePrefs(); sysPush(); toast("Modelo apagado");
      }
      return moodboardPicker(o);
    }
    const c = e.target.closest("[data-mbt]"); if (c) pick(c.dataset.mbt);
  });
  m.addEventListener("keydown", (e) => { const c = e.target.closest?.("[data-mbt]"); if (c && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); pick(c.dataset.mbt); } });
}
function boardPreviewHTML(board) {
  const b = mbMigrate(board), R = b.ratio || 1.25;
  const its = [...b.items].sort((a, c) => (a.z || 0) - (c.z || 0));
  return `<div class="mb-mini" style="background:${esc(b.bg || "#faf6f4")};aspect-ratio:${(1 / R).toFixed(3)}">${its.map((it) => {
    const base = `left:${it.x}%;top:${it.y}%;width:${it.w}%;`;
    if (it.type === "image") return `<i style="${base}height:${it.h}%;border-radius:${(it.rad || 0) * 0.6}px;${it.src ? `background:center/cover url(${it.src})` : ""}"${it.src ? "" : ' class="e"'}></i>`;
    if (it.type === "color") return `<i class="c" style="${base}background:${esc(it.color)}"></i>`;
    if (it.type === "text") return `<i class="t" style="${base}color:${esc(it.color || "#000")};font-family:${boardFontCss(it.font).replace(/"/g, "'")};text-align:${it.align || "left"};font-size:${it.size || 5}cqw;font-weight:${it.weight || 600};letter-spacing:${it.ls || 0}em">${esc(it.caps ? (it.text || "").toUpperCase() : it.text || "")}</i>`;
    return "";
  }).join("")}</div>`;
}

/* ---------- acesso ao estado ---------- */
const mbNote = () => (BRD ? S.notes.get(BRD.id) : null);
const getBoard = (n, bid) => (n ? (bid ? (n.boards && n.boards[bid]) || null : n.board) : null);
function setBoard(n, bid, b) { if (bid) { n.boards = n.boards || {}; n.boards[bid] = b; } else n.board = b; }
const mbBoard = () => getBoard(mbNote(), BRD && BRD.bid);
const histKey = () => BRD.id + (BRD.bid ? "#" + BRD.bid : "");
const mbItem = (id) => { const b = mbBoard(); return b && id ? b.items.find((x) => x.id === id) || null : null; };
const mbActive = () => !!(BRD && S.active === BRD.id && $("#mbCanvas"));
const mbEl = (id) => (id ? $(`#mbCanvas > [data-it="${id}"]`) : null);
function boardBusy(id) { return !!(BRD && BRD.id === id && mbActive() && (BRD.drag || BRD.editing || BRD.crop || BRD.pinch || dirty.has(id))); }
function hist() { let h = HIST.get(histKey()); if (!h) { h = { s: [snap(mbBoard())], i: 0 }; HIST.set(histKey(), h); } return h; }
/* mudança real vinda do outro aparelho: vira mais um passo (dá para desfazer), sem apagar o que já havia */
function mbRemoteStep() {
  if (!BRD || !mbBoard()) return;
  const h = HIST.get(histKey()); if (!h) return;
  h.s = h.s.slice(0, h.i + 1); h.s.push(snap(mbBoard())); if (h.s.length > 150) h.s.shift(); h.i = h.s.length - 1;
}

/* ---------- render do editor ---------- */
function renderBoard(n, opts = {}) {
  const bid = opts.bid || null, host = opts.host || $("#pane");
  if (!BRD || BRD.id !== n.id || (BRD.bid || null) !== bid) { if (BRD && BRD.ro) BRD.ro.disconnect(); BRD = { id: n.id, bid, sel: null, view: 1, base: 0, ptrs: new Map() }; }
  else { if (BRD.ro) BRD.ro.disconnect(); Object.assign(BRD, { editing: null, crop: null, pick: null, drag: null, pinch: null, swap: null, ptrs: new Map() }); }
  setBoard(n, bid, mbMigrate(getBoard(n, bid)));
  const b = getBoard(n, bid), ro = n.trashed;
  const top = bid ? `
    <div class="ed-top mb-top mbs-top">
      <button class="btn mbs-back" data-mbs="close" title="Voltar para a nota (Esc)">${ic("left")}<span>Voltar para a nota</span></button>
      <div class="crumb mbs-crumb"><span>${ic("notes")}<span>${esc(titleOf(n))}</span></span>${ic("chev-r", "sep")}<span class="cur">${ic("board")}Moodboard</span></div>
      <button class="ib" data-mbs="export" title="Baixar como imagem" aria-label="Baixar como imagem">${ic("download")}</button>
      <button class="btn primary sm mbs-done" data-mbs="close">${ic("check")}<span>Concluir</span></button>
    </div>` : "";
  host.innerHTML = (top || `
    <div class="ed-top mb-top">
      <button class="ib mob-back" data-act="mobback" aria-label="Voltar">${ic("left")}</button>
      <button class="ib" data-act="expand" id="btnExpand" title="${S.expanded ? "Mostrar cadernos e lista" : "Expandir"} (Ctrl+Shift+E)" aria-label="Expandir">${ic(S.expanded ? "uncollapse" : "collapse")}</button>
      <div class="crumb"><button data-crumb="nb" title="Mover para outro caderno">${ic("book")}<span>${esc(nbName(n.nb))}</span></button>${ic("chev-r", "sep")}<span class="cur" id="crumbTitle">${esc(titleOf(n))}</span></div>
      <span class="status-pill" id="edStatus">${ic("check")}Salvo</span>
      ${ro ? "" : `<button class="ib star${n.fav ? " on" : ""}" data-act="fav" title="Favoritar" aria-label="Favoritar">${ic("star")}</button>
      <button class="ib" data-act="mbexport" title="Baixar como imagem" aria-label="Baixar como imagem">${ic("download")}</button>
      ${shareBtnsHTML(n)}`}
      <button class="ib" data-act="notemenu" title="Mais opções" aria-label="Mais opções">${ic("more")}</button>
    </div>`) + `
    ${ro ? `<div class="trash-banner">${ic("trash")}<span>${bid ? "Esta nota está na lixeira." : "Este moodboard está na lixeira."}</span><button class="btn" data-act="restore">${ic("restore")}Restaurar</button><button class="btn danger" data-act="purge">Excluir para sempre</button></div>` : `
    <div class="mb-tools" id="mbTools">
      <input class="mb-title" id="mbTitle" placeholder="${bid ? "Nome do moodboard (opcional)" : "Título do moodboard"}" value="${esc((bid ? b.title : n.title) || "")}" spellcheck="false" autocomplete="off">
      <div class="mb-tbar">
        <button class="mb-tb" data-mb="addimg" title="Adicionar fotos (ou arraste para a folha)">${ic("image")}<span>Foto</span></button>
        <button class="mb-tb" data-mb="addtext" title="Adicionar texto">${ic("type")}<span>Texto</span></button>
        <button class="mb-tb" data-mb="addcolor" title="Adicionar uma cor na paleta">${ic("swatch")}<span>Cor</span></button>
        <button class="mb-tb" data-mb="palette" title="Paleta automática das fotos">${ic("palette")}<span>Paleta</span></button>
        <button class="mb-tb" data-mb="sheet" title="Formato, fundo, espaçamento e cantos">${ic("sliders")}<span>Folha</span></button>
        <span class="mb-tsp"></span>
        <span class="mb-hist"><button class="mb-tb ic" data-mb="undo" id="mbUndo" title="Desfazer (Ctrl+Z)" aria-label="Desfazer">${ic("undo")}</button>
        <button class="mb-tb ic" data-mb="redo" id="mbRedo" title="Refazer (Ctrl+Y)" aria-label="Refazer">${ic("redo")}</button></span>
      </div>
    </div>`}
    <div class="mb-area${ro ? " ro" : ""}" id="mbArea">
      <div class="mb-stage" id="mbStage"><div class="mb-wrap" id="mbWrap">
        <div class="mb-canvas" id="mbCanvas"></div>
        <div class="mb-over" id="mbOver"><img class="mb-ghost" id="mbGhost" alt="" hidden><div class="mb-guides" id="mbGuides"></div>
          <div class="mb-sel" id="mbSel" hidden>${["nw", "n", "ne", "e", "se", "s", "sw", "w"].map((h) => `<i class="mb-hd" data-hd="${h}"></i>`).join("")}<span class="mb-lockb">${ic("lock")}</span></div></div>
        <div class="mb-empty" id="mbEmpty">${ic("board")}<b>Seu moodboard começa aqui</b><span>Use Foto, Texto e Cor lá em cima${WEB && mqMobile.matches ? "" : " — ou arraste fotos do computador para cá"}.</span></div>
      </div></div>
      <div class="mb-ctx" id="mbCtx" role="toolbar" aria-label="Opções do item"></div>
      <div class="mb-zoom" id="mbZoom"><button data-mz="out" title="Diminuir zoom" aria-label="Diminuir zoom">${ic("minus")}</button><button data-mz="fit" id="mbZoomL" title="Ajustar à tela">100%</button><button data-mz="in" title="Aumentar zoom" aria-label="Aumentar zoom">${ic("plus")}</button></div>
      <div class="mb-pickbar" id="mbPick" hidden>${ic("pipette")}<span>Toque na foto, bem no ponto da cor que você quer</span><button class="btn sm" data-mz="pickcancel">Cancelar</button></div>
      <div class="mb-dropzone" id="mbDrop"><div>${ic("image")}<b>Solte as fotos aqui</b><span>Em cima de um quadro, a foto entra nele</span></div></div>
    </div>
    <input type="file" id="mbFile" accept="image/*" multiple hidden>`;
  hist();
  wireBoard(ro);
  mbFit(true);
  syncBoard({ intro: true });
  updUndoBtns(); showCtx();
  const t = $("#mbTitle");
  if (t) {
    t.addEventListener("input", () => { const nn = mbNote(); if (!nn) return; if (BRD.bid) { const bb = mbBoard(); if (bb) { bb.title = t.value; if (!bb.title) delete bb.title; mbSaveSoft(); } return; } nn.title = t.value; nn.updated = Date.now(); markNote(nn.id); const c = $("#crumbTitle"); if (c) c.textContent = titleOf(nn); renderTabs(); renderListSoon(); });
    t.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); t.blur(); } });
    if (opts.focusTitle) setTimeout(() => t.focus(), 80);
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (mbActive()) { measureTexts(mbBoard()); placeSel(); } });
}

/* sincroniza o DOM com os dados (sem recriar o que já existe: nada pisca) */
function syncBoard(o = {}) {
  const b = mbBoard(), cv = $("#mbCanvas"); if (!b || !cv) return;
  cv.style.aspectRatio = String(1 / (b.ratio || 1.25)); cv.style.background = b.bg || "#faf6f4";
  cv.classList.toggle("hexon", !!b.hex);
  const wrap = $("#mbWrap") || cv;
  wrap.style.setProperty("--hexc", hexLabelColor(b.bg || "#fff"));
  wrap.style.setProperty("--emptyc", lum(b.bg || "#fff") > 0.55 ? "rgba(40,30,35,.5)" : "rgba(255,255,255,.62)");
  if (o.anim) { cv.classList.add("anim"); clearTimeout(BRD.animT); BRD.animT = setTimeout(() => cv.classList.remove("anim"), 420); }
  const seen = new Set(); let born = 0;
  b.items.forEach((it) => {
    seen.add(it.id);
    let el = mbEl(it.id);
    if (!el || el.dataset.t !== it.type) {
      if (el) el.remove();
      el = document.createElement("div"); el.dataset.it = it.id; el.dataset.t = it.type; el.className = "mb-item mb-" + it.type;
      if (!o.quiet) { el.classList.add(o.intro ? "intro" : "born"); el.style.animationDelay = Math.min(born++, 14) * (o.intro ? 22 : 45) + "ms"; setTimeout(() => { el.classList.remove("intro", "born"); el.style.animationDelay = ""; }, 900); }
      cv.appendChild(el);
    }
    paintItem(el, it, b);
  });
  [...cv.children].forEach((el) => { if (el.dataset.it && !seen.has(el.dataset.it)) { el.removeAttribute("data-it"); el.classList.add("gone"); setTimeout(() => el.remove(), 220); } });
  measureTexts(b);
  placeSel(); placeGhost();
  const em = $("#mbEmpty"); if (em) em.classList.toggle("show", !b.items.length);
}
function cropBox(it, b) {
  const R = b.ratio || 1.25, fa = it.w / (Math.max(0.01, it.h) * R), ia = it.ia || fa, z = it.zoom || 1;
  let wr, hr; if (ia > fa) { hr = z; wr = (z * ia) / fa; } else { wr = z; hr = (z * fa) / ia; }
  const fx = it.fx == null ? 50 : it.fx, fy = it.fy == null ? 50 : it.fy;
  return { w: wr * 100, h: hr * 100, l: -(wr - 1) * fx, t: -(hr - 1) * fy };
}
function paintCrop(img, it, b) { const c = cropBox(it, b), s = img.style; s.left = c.l + "%"; s.top = c.t + "%"; s.width = c.w + "%"; s.height = c.h + "%"; }
function paintPos(el, it) { if (!el) return; const s = el.style; s.left = it.x + "%"; s.top = it.y + "%"; s.width = it.w + "%"; if (it.type === "image") s.height = it.h + "%"; }
function paintItem(el, it, b) {
  const s = el.style;
  paintPos(el, it); s.zIndex = String(it.z || 0);
  el.classList.toggle("locked", !!it.locked);
  if (it.type === "image") {
    s.borderRadius = (it.rad || 0) + "cqw";
    el.classList.toggle("empty", !it.src);
    let img = el.querySelector("img");
    if (it.src) {
      if (!img) { el.innerHTML = ""; img = document.createElement("img"); img.alt = ""; img.draggable = false; img.decoding = "async"; el.appendChild(img); }
      if (img._src !== it.src) {
        img._src = it.src; img.src = it.src;
        img.onload = () => { const cur = mbItem(el.dataset.it); const ia = img.naturalWidth / img.naturalHeight; if (cur && ia && Math.abs((cur.ia || 0) - ia) > 0.002) { cur.ia = r3(ia); paintCrop(img, cur, mbBoard()); placeGhost(); } };
      }
      paintCrop(img, it, b);
    } else if (!el.querySelector(".mb-add")) el.innerHTML = `<span class="mb-add">${ic("image")}<b>Foto</b></span>`;
  } else if (it.type === "color") {
    s.height = ""; s.background = it.color || "#ccc";
    let hx = el.querySelector(".mb-hex"); if (!hx) { hx = document.createElement("span"); hx.className = "mb-hex"; el.appendChild(hx); }
    hx.textContent = (it.color || "").toUpperCase();
  } else if (it.type === "text") {
    s.height = "";
    let tc = el.querySelector(".mb-tc"); if (!tc) { tc = document.createElement("div"); tc.className = "mb-tc"; el.appendChild(tc); }
    if (BRD.editing !== it.id && tc.textContent !== (it.text || "")) tc.textContent = it.text || "";
    s.color = it.color || "#20151a"; s.fontFamily = boardFontCss(it.font); s.fontSize = (it.size || 5) + "cqw";
    s.fontWeight = String(it.weight || 600); s.fontStyle = it.italic ? "italic" : "normal"; s.textTransform = it.caps ? "uppercase" : "none";
    s.letterSpacing = (it.ls || 0) + "em"; s.textAlign = it.align || "left";
  }
}
function measureTexts(b) {
  const cv = $("#mbCanvas"); if (!cv || !b) return; const H = cv.clientHeight; if (!H) return;
  b.items.forEach((it) => { if (it.type !== "text") return; const el = mbEl(it.id); if (el) it.h = r3((el.offsetHeight / H) * 100); });
}
function placeSel() {
  const box = $("#mbSel"); if (!box || !BRD) return;
  const b = mbBoard(), it = BRD.sel && mbItem(BRD.sel);
  if (!it || BRD.pick) { box.hidden = true; return; }
  const r = itemBox(b, it); box.hidden = false;
  box.style.left = r.x + "%"; box.style.top = r.y + "%"; box.style.width = r.w + "%"; box.style.height = r.h + "%";
  box.className = "mb-sel t-" + it.type + (it.locked ? " locked" : "") + (BRD.crop === it.id ? " cropping" : "") + (BRD.editing === it.id ? " editing" : "") + (BRD.drag ? " moving" : "") + (it.type === "color" ? " round" : "");
}
function placeGhost() {
  const gh = $("#mbGhost"); if (!gh || !BRD) return;
  const it = BRD.crop && mbItem(BRD.crop); if (!it) { gh.hidden = true; return; }
  const b = mbBoard(), r = itemBox(b, it), c = cropBox(it, b);
  gh.style.left = r.x + (c.l / 100) * r.w + "%"; gh.style.top = r.y + (c.t / 100) * r.h + "%"; gh.style.width = (c.w / 100) * r.w + "%"; gh.style.height = (c.h / 100) * r.h + "%";
}
function updUndoBtns() { if (!BRD) return; const h = HIST.get(histKey()); const u = $("#mbUndo"), r = $("#mbRedo"); if (u) u.disabled = !h || h.i <= 0; if (r) r.disabled = !h || h.i >= h.s.length - 1; }

/* ---------- gravar e desfazer ---------- */
function mbSave(n) { n.updated = Date.now(); if (n.kind === "moodboard") n.text = boardText(n); if (BRD) BRD.soft = false; markNote(n.id); renderListSoon(); }
let mbSoftT = 0;
function mbSaveSoft() { const id = BRD && BRD.id; if (BRD) BRD.soft = true; clearTimeout(mbSoftT); mbSoftT = setTimeout(() => { const n = S.notes.get(id); if (n) mbSave(n); }, 400); }
function mbCommit(o = {}) {
  const n = mbNote(); if (!n) return;
  clearTimeout(mbSoftT);
  syncBoard(o);
  const h = hist(); h.s = h.s.slice(0, h.i + 1); h.s.push(snap(mbBoard())); if (h.s.length > 150) h.s.shift(); h.i = h.s.length - 1;
  mbSave(n); updUndoBtns();
  if (!BRD.drag) showCtx();
}
function mbRestore(sn) {
  const n = mbNote(); if (!n) return;
  setBoard(n, BRD.bid, snap(sn));
  if (!mbBoard().items.some((x) => x.id === BRD.sel)) BRD.sel = null;
  mbFit(); syncBoard({ anim: true, quiet: true }); mbSave(n); updUndoBtns(); showCtx();
}
function mbUndo() { if (!mbActive()) return; if (BRD.editing) endTextEdit(); if (BRD.crop) endCrop(); const h = hist(); if (h.i <= 0) return; h.i--; mbRestore(h.s[h.i]); }
function mbRedo() { if (!mbActive()) return; if (BRD.editing) endTextEdit(); if (BRD.crop) endCrop(); const h = hist(); if (h.i >= h.s.length - 1) return; h.i++; mbRestore(h.s[h.i]); }

/* ---------- seleção e barra contextual ---------- */
function mbSelect(id) {
  if (BRD.crop && BRD.crop !== id) endCrop();
  if (BRD.editing && BRD.editing !== id) endTextEdit();
  if (BRD.sel === id) { placeSel(); showCtx(); return; }
  BRD.sel = id; placeSel(); showCtx();
}
function hideCtx() { const bar = $("#mbCtx"); if (bar) bar.classList.remove("show"); }
function showCtx() {
  const bar = $("#mbCtx"); if (!bar || !BRD) return;
  const it = BRD.sel && mbItem(BRD.sel), n = mbNote();
  if (!it || !n || n.trashed || BRD.drag || BRD.pick) { hideCtx(); return; }
  bar.innerHTML = ctxHTML(mbBoard(), it); bar.dataset.t = it.type;
  requestAnimationFrame(() => bar.classList.add("show"));
}
const sizeLabel = (s) => Math.round((s || 5) * 10);
function ctxHTML(b, it) {
  const B = (k, icon, title, cls = "") => `<button class="mb-cb ${cls}" data-mc="${k}" title="${title}" aria-label="${title}">${ic(icon)}</button>`;
  const sep = '<span class="mb-csep"></span>';
  if (BRD.crop === it.id) return `<span class="mb-chint">${ic("crop")}Arraste a foto para enquadrar</span>${sep}<span class="mb-czoom">${ic("minus")}<input type="range" class="mb-range" data-mr="zoom" min="1" max="5" step="0.01" value="${it.zoom || 1}" aria-label="Zoom da foto">${ic("plus")}</span>${B("recenter", "target", "Centralizar de novo")}<button class="btn primary sm mb-cdone" data-mc="cropdone">${ic("check")}Concluir</button>`;
  const common = (it.locked ? "" : B("front", "up", "Trazer para a frente (Ctrl+])") + B("back", "down", "Mandar para trás (Ctrl+[)") + B("dup", "dup", "Duplicar (Ctrl+D)")) + B("lock", it.locked ? "lock" : "unlock", it.locked ? "Destravar" : "Travar no lugar", it.locked ? "on" : "") + (it.locked ? "" : B("del", "trash", "Excluir (Delete)", "danger"));
  if (it.locked) return `<span class="mb-chint">${ic("lock")}Travado</span>${sep}${common}`;
  if (it.type === "image") return (it.src ? B("crop", "crop", "Enquadrar a foto (duplo clique)") + B("replace", "image", "Trocar a foto") + B("eyedrop", "pipette", "Pegar uma cor desta foto para a paleta") : `<button class="mb-ctext" data-mc="replace">${ic("image")}Escolher foto</button>`) + sep + common;
  if (it.type === "color") return `<button class="mb-cb mb-cdot" data-mc="recolor" title="Mudar a cor" aria-label="Mudar a cor"><span style="background:${esc(it.color)}"></span></button><button class="mb-ctext mono" data-mc="copyhex" title="Copiar o código da cor">${esc((it.color || "").toUpperCase())}${ic("copy")}</button>` + sep + common;
  const f = MB_FONTS.find((x) => x[0] === (it.font || "")) || MB_FONTS[0];
  return B("edit", "edit", "Editar o texto (Enter)") + `<button class="mb-ctext mb-cfont" data-mc="font" style="font-family:${f[2].replace(/"/g, "'")}" title="Fonte">${f[1]}${ic("chev-d")}</button>`
    + `<span class="mb-cstep">${B("smaller", "minus", "Diminuir a letra")}<b title="Tamanho">${sizeLabel(it.size)}</b>${B("bigger", "plus", "Aumentar a letra")}</span>`
    + B("bold", "bold", "Negrito", (it.weight || 600) >= 700 ? "on" : "") + B("italic", "italic", "Itálico", it.italic ? "on" : "") + B("caps", "caps", "Tudo maiúsculo", it.caps ? "on" : "")
    + B("align", { left: "al", center: "ac", right: "ar" }[it.align || "left"], "Alinhamento") + B("spacing", "width", "Espaço entre as letras")
    + `<button class="mb-cb mb-cdot" data-mc="tcolor" title="Cor do texto" aria-label="Cor do texto"><span style="background:${esc(it.color || "#20151a")}"></span></button>` + sep + common;
}
function stepSize(it, dir) { const cur = it.size || 5; let i = MB_SIZES.findIndex((s) => s >= cur - 0.01); if (i < 0) i = MB_SIZES.length - 1; if (dir > 0) i = MB_SIZES[i] > cur + 0.01 ? i : i + 1; else i = MB_SIZES[i] < cur - 0.01 ? i : i - 1; it.size = MB_SIZES[clamp(i, 0, MB_SIZES.length - 1)]; }
function mbCtxClick(e) {
  const btn = e.target.closest("[data-mc]"); if (!btn) return;
  const it = mbItem(BRD.sel); if (!it) return;
  const b = mbBoard();
  switch (btn.dataset.mc) {
    case "front": it.z = topZ(b) + 1; mbCommit(); break;
    case "back": it.z = b.items.reduce((m, x) => Math.min(m, x.z || 0), 0) - 1; mbCommit(); break;
    case "dup": mbDuplicate(); break;
    case "lock": if (it.locked) delete it.locked; else it.locked = true; mbCommit(); toast(it.locked ? "Travado: não sai do lugar sem querer" : "Destravado"); break;
    case "del": mbDelete(); break;
    case "crop": startCrop(it.id); break;
    case "replace": mbPickFile(it.id); break;
    case "eyedrop": mbEyedrop((c) => mbAddPalColor(c), it.id); break;
    case "recolor": colorPop(btn, it.color, (c) => { it.color = c; mbCommit(); }); break;
    case "copyhex": copyText((it.color || "").toUpperCase(), `Código ${(it.color || "").toUpperCase()} copiado`); break;
    case "edit": startTextEdit(it.id, true); break;
    case "font": menu(btn, MB_FONTS.map(([v, l, css]) => ({ label: l, style: `font-family:${css.replace(/"/g, "'")};font-size:15px`, checked: (it.font || "") === v, run: () => { it.font = v; mbCommit(); } }))); break;
    case "smaller": case "bigger": stepSize(it, btn.dataset.mc === "bigger" ? 1 : -1); mbCommit(); break;
    case "bold": it.weight = (it.weight || 600) >= 700 ? 400 : 700; mbCommit(); break;
    case "italic": it.italic = !it.italic; if (!it.italic) delete it.italic; mbCommit(); break;
    case "caps": it.caps = !it.caps; if (!it.caps) delete it.caps; mbCommit(); break;
    case "align": it.align = { left: "center", center: "right", right: "left" }[it.align || "left"]; mbCommit(); break;
    case "spacing": spacingPop(btn, it); break;
    case "tcolor": colorPop(btn, it.color || "#20151a", (c) => { it.color = c; mbCommit(); }); break;
    case "recenter": it.fx = 50; it.fy = 50; it.zoom = 1; paintCropLive(it); { const r = $('#mbCtx [data-mr="zoom"]'); if (r) r.value = 1; } break;
    case "cropdone": endCrop(); break;
  }
}
function spacingPop(btn, it) {
  const p = popover(btn, `<div class="mb-spop"><div class="mb-plabel">Espaço entre as letras <span id="lsV">${Math.round((it.ls || 0) * 100)}</span></div><input type="range" class="mb-range" id="lsR" min="-5" max="50" step="1" value="${Math.round((it.ls || 0) * 100)}"></div>`);
  const r = $("#lsR", p);
  r.addEventListener("input", () => { it.ls = +r.value / 100; $("#lsV", p).textContent = r.value; const el = mbEl(it.id); if (el) el.style.letterSpacing = it.ls + "em"; measureTexts(mbBoard()); placeSel(); });
  r.addEventListener("change", () => mbCommit());
}

/* ---------- ações nos itens ---------- */
function mbDelete() {
  const b = mbBoard(), it = mbItem(BRD.sel); if (!it) return;
  if (BRD.editing === it.id) BRD.editing = null;
  b.items = b.items.filter((x) => x.id !== it.id);
  if (it.pal) layoutPalette(b, { noGrow: true });
  BRD.sel = null; hideCtx(); mbCommit({ anim: !!it.pal });
  toast(it.type === "image" ? "Foto excluída" : it.type === "color" ? "Cor excluída" : "Texto excluído", { label: "Desfazer", run: mbUndo });
}
function mbDuplicate() {
  const b = mbBoard(), it = mbItem(BRD.sel); if (!it) return;
  const c = { ...it, id: uid("mb_"), x: r3(it.x + 3), y: r3(it.y + 3 / (b.ratio || 1.25)), z: topZ(b) + 1 };
  delete c.cell; delete c.pal; delete c.pi; delete c.locked;
  b.items.push(c); BRD.sel = c.id; mbCommit();
}
function mbPasteItem() {
  if (!MBCLIP || !mbActive()) return;
  const b = mbBoard(), c = { ...MBCLIP, id: uid("mb_"), z: topZ(b) + 1 };
  delete c.cell; delete c.pal; delete c.pi; delete c.locked;
  if (b.items.some((x) => Math.abs(x.x - c.x) < 0.5 && Math.abs(x.y - c.y) < 0.5)) { c.x = r3(c.x + 3); c.y = r3(c.y + 3 / (b.ratio || 1.25)); }
  MBCLIP = { ...c };
  b.items.push(c); BRD.sel = c.id; mbCommit();
}
function mbAddText() {
  const b = mbBoard(), c = viewCenterPct();
  const it = { id: uid("mb_"), type: "text", text: "Seu texto", x: r3(clamp(c.x - 30, 0, 40)), y: r3(clamp(c.y - 4, 1, 90)), w: 60, h: 8, z: topZ(b) + 1, color: lum(b.bg || "#fff") > 0.5 ? "#20151a" : "#ffffff", size: 6.4, font: "slab", weight: 700, align: "center", ls: 0 };
  b.items.push(it); BRD.sel = it.id; mbCommit(); startTextEdit(it.id, true);
}
function mbAddPalColor(c) {
  const b = mbBoard(); if (!b) return;
  const pal = palItems(b);
  const it = { id: uid("mb_"), type: "color", color: c, pal: true, pi: pal.length ? Math.max(...pal.map((p) => p.pi || 0)) + 1 : 0, x: 0, y: 0, w: 10, z: topZ(b) + 1 };
  b.items.push(it); layoutPalette(b); BRD.sel = it.id; mbFit(); mbCommit({ anim: true });
  toast(`Cor ${c.toUpperCase()} adicionada à paleta`);
}
function mbPickFile(target) { BRD.fill = target || null; const f = $("#mbFile"); if (f) f.click(); }
function canvasPct(cx, cy) { const r = $("#mbCanvas").getBoundingClientRect(); return { x: ((cx - r.left) / r.width) * 100, y: ((cy - r.top) / r.height) * 100 }; }
function viewCenterPct() { const st = $("#mbStage"); if (!st) return { x: 50, y: 50 }; const r = st.getBoundingClientRect(); const p = canvasPct(r.left + r.width / 2, r.top + r.height / 2); return { x: clamp(p.x, 18, 82), y: clamp(p.y, 14, 86) }; }
async function mbAddFiles(files, o = {}) {
  const n = mbNote(); if (!n || n.trashed) return;
  const id0 = n.id;
  files = [...files].filter((f) => /^image\//.test(f.type));
  if (!files.length) { toast("Escolha arquivos de imagem (JPG, PNG, WEBP…)"); return; }
  if (files.length > 2) toast(`Adicionando ${plural(files.length, "foto", "fotos")}…`);
  const loaded = [];
  for (const f of files) { try { loaded.push(await boardImageFile(f)); } catch (e) {} }
  if (!BRD || BRD.id !== id0 || !mbActive()) return;
  if (!loaded.length) { toast("Não consegui abrir essas imagens."); return; }
  const b = mbBoard(); if (!b) return;
  const R = b.ratio || 1.25, q = [...loaded];
  const put = (it, d) => { it.src = d.src; it.ia = r3(d.ratio); delete it.fx; delete it.fy; delete it.zoom; };
  let last = null;
  const tgt = o.target && mbItem(o.target);
  if (tgt && tgt.type === "image") { put(tgt, q.shift()); last = tgt.id; }
  b.items.filter((i) => i.type === "image" && !i.src).sort((a, c) => (a.cell ?? 999) - (c.cell ?? 999) || a.y - c.y || a.x - c.x).forEach((it) => { if (q.length) { put(it, q.shift()); last = last || it.id; } });
  const c = o.at || viewCenterPct();
  q.forEach((d, i) => {
    const w = q.length > 1 ? 34 : 46, h = clamp(w / ((d.ratio || 1) * R), 8, 92);
    const it = { id: uid("mb_"), type: "image", src: d.src, ia: r3(d.ratio), x: r3(clamp(c.x - w / 2 + i * 4, -w / 2, 100 - w / 2)), y: r3(clamp(c.y - h / 2 + (i * 4) / R, -h / 2, 100 - h / 2)), w, h: r3(h), z: topZ(b) + 1, rad: b.grid ? b.grid.rad : 1.2 };
    b.items.push(it); last = it.id;
  });
  BRD.sel = last; mbCommit();
  if (loaded.length > 1) toast(`${plural(loaded.length, "foto adicionada", "fotos adicionadas")}`);
}

/* ---------- texto direto na folha ---------- */
function startTextEdit(id, selectAll) {
  const el = mbEl(id), it = mbItem(id); if (!el || !it || it.locked) return;
  if (BRD.crop) endCrop();
  BRD.sel = id; BRD.editing = id; BRD.editStart = it.text;
  const tc = el.querySelector(".mb-tc"); el.classList.add("editing");
  try { tc.contentEditable = "plaintext-only"; } catch (e) {}
  if (tc.contentEditable !== "plaintext-only") tc.contentEditable = "true";
  tc.spellcheck = true;
  tc.focus();
  const r = document.createRange(); r.selectNodeContents(tc); if (!selectAll) r.collapse(false);
  const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  tc.oninput = () => { const cur = mbItem(id); if (!cur) return; cur.text = tc.innerText.replace(/\n$/, ""); measureTexts(mbBoard()); placeSel(); mbSaveSoft(); };
  tc.onblur = () => setTimeout(() => { if (BRD && BRD.editing === id && document.activeElement !== tc) endTextEdit(); }, 0);
  tc.onkeydown = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); endTextEdit(); } };
  placeSel(); showCtx();
}
function endTextEdit() {
  const id = BRD && BRD.editing; if (!id) return;
  BRD.editing = null;
  const el = mbEl(id), it = mbItem(id);
  if (el) { const tc = el.querySelector(".mb-tc"); if (tc) { tc.contentEditable = "false"; tc.oninput = tc.onblur = tc.onkeydown = null; if (document.activeElement === tc) tc.blur(); } el.classList.remove("editing"); }
  try { getSelection().removeAllRanges(); } catch (e) {}
  if (!it) return;
  if (!(it.text || "").trim()) { const b = mbBoard(); b.items = b.items.filter((x) => x.id !== id); BRD.sel = null; mbCommit(); return; }
  if (it.text !== BRD.editStart) mbCommit(); else { placeSel(); showCtx(); }
}

/* ---------- enquadrar a foto dentro do quadro ---------- */
function startCrop(id) {
  const it = mbItem(id); if (!it || !it.src || it.locked) return;
  if (BRD.editing) endTextEdit();
  BRD.sel = id; BRD.crop = id; BRD.cropStart = JSON.stringify([it.fx, it.fy, it.zoom]);
  mbEl(id)?.classList.add("cropping"); $("#mbArea")?.classList.add("cropmode");
  const gh = $("#mbGhost"); if (gh) { gh.src = it.src; gh.hidden = false; }
  placeGhost(); placeSel(); showCtx();
}
function endCrop() {
  const id = BRD && BRD.crop; if (!id) return;
  BRD.crop = null;
  mbEl(id)?.classList.remove("cropping"); $("#mbArea")?.classList.remove("cropmode");
  const gh = $("#mbGhost"); if (gh) { gh.hidden = true; gh.removeAttribute("src"); }
  const it = mbItem(id);
  if (it && JSON.stringify([it.fx, it.fy, it.zoom]) !== BRD.cropStart) mbCommit(); else { placeSel(); showCtx(); }
}
function paintCropLive(it) { const el = mbEl(it.id), img = el && el.querySelector("img"); if (img) paintCrop(img, it, mbBoard()); placeGhost(); mbSaveSoft(); }
function startCropPan(e) {
  e.preventDefault();
  const it = mbItem(BRD.crop), el = mbEl(BRD.crop); if (!it || !el) return;
  const r = el.getBoundingClientRect(), c0 = cropBox(it, mbBoard());
  const ovx = (c0.w / 100 - 1) * r.width, ovy = (c0.h / 100 - 1) * r.height;
  const s = { x0: e.clientX, y0: e.clientY, fx: it.fx == null ? 50 : it.fx, fy: it.fy == null ? 50 : it.fy, pid: e.pointerId };
  el.classList.add("panning"); BRD.drag = s;
  const move = (ev) => {
    if (ev.pointerId !== s.pid || BRD.pinch) return;
    it.fx = ovx > 0.5 ? r3(clamp(s.fx - ((ev.clientX - s.x0) / ovx) * 100, 0, 100)) : 50;
    it.fy = ovy > 0.5 ? r3(clamp(s.fy - ((ev.clientY - s.y0) / ovy) * 100, 0, 100)) : 50;
    paintCropLive(it);
  };
  const up = (ev) => { if (ev.pointerId !== s.pid) return; removeEventListener("pointermove", move); removeEventListener("pointerup", up); removeEventListener("pointercancel", up); el.classList.remove("panning"); BRD.drag = null; };
  addEventListener("pointermove", move); addEventListener("pointerup", up); addEventListener("pointercancel", up);
}

/* ---------- guias inteligentes (ímã) ---------- */
function snapTargets(b, selfId) {
  const v = [0, 50, 100], h = [0, 50, 100], boxes = [];
  b.items.forEach((it) => { if (it.id === selfId) return; const r = itemBox(b, it); boxes.push(r); v.push(r.x, r.x + r.w / 2, r.x + r.w); h.push(r.y, r.y + r.h / 2, r.y + r.h); });
  return { v, h, boxes };
}
function near(val, arr, th) { let best = null, bd = th; for (const p of arr) { const d = Math.abs(p - val); if (d <= bd) { bd = d; best = p; } } return best; }
function gapSnap(boxes, bx, ax, th) {
  const [p, s, q, t] = ax === "x" ? ["x", "w", "y", "h"] : ["y", "h", "x", "w"];
  const row = boxes.filter((r) => r[q] < bx[q] + bx[t] - 0.2 && r[q] + r[t] > bx[q] + 0.2).sort((a, c) => a[p] - c[p]);
  const gaps = [];
  for (let i = 0; i + 1 < row.length; i++) { const a = row[i], c = row[i + 1], g = c[p] - (a[p] + a[s]); if (g > 0.4) gaps.push({ a, c, g }); }
  if (!gaps.length) return null;
  let best = null;
  for (const G of gaps) for (const r of row) {
    const d1 = r[p] + r[s] + G.g - bx[p]; if (Math.abs(d1) <= th && (!best || Math.abs(d1) < Math.abs(best.d))) best = { d: d1, G, n: r, side: 1 };
    const d2 = r[p] - G.g - bx[s] - bx[p]; if (Math.abs(d2) <= th && (!best || Math.abs(d2) < Math.abs(best.d))) best = { d: d2, G, n: r, side: -1 };
  }
  return best;
}
function gapMarks(ax, gs, bx) {
  const [p, s, q, t] = ax === "x" ? ["x", "w", "y", "h"] : ["y", "h", "x", "w"];
  const mid = (a, c) => (Math.max(a[q], c[q]) + Math.min(a[q] + a[t], c[q] + c[t])) / 2;
  const mk = (a, c) => ({ o: ax === "x" ? "gx" : "gy", a: a[p] + a[s], b: c[p], m: mid(a, c) });
  const out = [mk(gs.G.a, gs.G.c)];
  out.push(gs.side > 0 ? mk(gs.n, bx) : mk(bx, gs.n));
  return out;
}
function snapMove(T, bx, W, H) {
  const tx = (7 / W) * 100, ty = (7 / H) * 100, g = [];
  let dx = null, lx = null, dy = null, ly = null;
  for (const o of [0, bx.w / 2, bx.w]) for (const p of T.v) { const d = p - (bx.x + o); if (Math.abs(d) <= tx && (dx === null || Math.abs(d) < Math.abs(dx))) { dx = d; lx = p; } }
  for (const o of [0, bx.h / 2, bx.h]) for (const p of T.h) { const d = p - (bx.y + o); if (Math.abs(d) <= ty && (dy === null || Math.abs(d) < Math.abs(dy))) { dy = d; ly = p; } }
  const gx = gapSnap(T.boxes, bx, "x", tx), gy = gapSnap(T.boxes, bx, "y", ty);
  let useGx = false, useGy = false;
  if (gx && (dx === null || Math.abs(gx.d) < Math.abs(dx) - 0.01)) { dx = gx.d; lx = null; useGx = true; }
  if (gy && (dy === null || Math.abs(gy.d) < Math.abs(dy) - 0.01)) { dy = gy.d; ly = null; useGy = true; }
  const out = { x: bx.x + (dx || 0), y: bx.y + (dy || 0), g };
  const fb = { x: out.x, y: out.y, w: bx.w, h: bx.h };
  if (lx !== null) g.push({ o: "v", p: lx });
  if (ly !== null) g.push({ o: "h", p: ly });
  if (useGx) g.push(...gapMarks("x", gx, fb));
  if (useGy) g.push(...gapMarks("y", gy, fb));
  return out;
}
function drawGuides(list) {
  const gd = $("#mbGuides"); if (!gd) return;
  gd.innerHTML = (list || []).map((x) => x.o === "v" ? `<i class="gv" style="left:${x.p}%"></i>` : x.o === "h" ? `<i class="gh" style="top:${x.p}%"></i>`
    : x.o === "gx" ? `<i class="ggx" style="left:${x.a}%;width:${Math.max(0, x.b - x.a)}%;top:${x.m}%"></i>` : `<i class="ggy" style="top:${x.a}%;height:${Math.max(0, x.b - x.a)}%;left:${x.m}%"></i>`).join("");
}

/* ---------- ponteiro: arrastar, redimensionar, rolar, pinça ---------- */
function wireBoard(ro) {
  const area = $("#mbArea"), st = $("#mbStage");
  area.addEventListener("pointerdown", mbDown);
  st.addEventListener("wheel", mbWheel, { passive: false });
  $("#mbZoom").addEventListener("pointerdown", (e) => e.stopPropagation());
  $("#mbZoom").addEventListener("click", (e) => { const z = e.target.closest("[data-mz]"); if (!z) return; const k = z.dataset.mz; if (k === "in") setView(BRD.view * 1.25); else if (k === "out") setView(BRD.view / 1.25); else if (k === "fit") { BRD.view = 1; applyView(); st.scrollTo({ left: 0, top: 0, behavior: "smooth" }); } });
  BRD.ro = new ResizeObserver(() => { cancelAnimationFrame(BRD.roT); BRD.roT = requestAnimationFrame(() => mbFit()); });
  BRD.ro.observe(st);
  if (ro) return;
  area.addEventListener("dblclick", mbDbl);
  area.addEventListener("contextmenu", mbContext);
  area.addEventListener("dragenter", mbDragOver); area.addEventListener("dragover", mbDragOver);
  area.addEventListener("dragleave", mbDragLeave); area.addEventListener("drop", mbDrop);
  const ctx = $("#mbCtx");
  ctx.addEventListener("pointerdown", (e) => { e.stopPropagation(); if (!e.target.closest("input")) e.preventDefault(); });
  ctx.addEventListener("click", mbCtxClick);
  ctx.addEventListener("input", (e) => { const r = e.target.closest('[data-mr="zoom"]'); const it = r && mbItem(BRD.crop); if (it) { it.zoom = r3(+r.value); paintCropLive(it); } });
  $("#mbPick").addEventListener("pointerdown", (e) => e.stopPropagation());
  $("#mbPick").addEventListener("click", (e) => { if (e.target.closest('[data-mz="pickcancel"]')) mbPickEnd(); });
  $("#mbTools").addEventListener("click", (e) => { const b = e.target.closest("[data-mb]"); if (b) mbToolbar(b.dataset.mb, b); });
  $("#mbFile").addEventListener("change", (e) => { const fs = [...(e.target.files || [])]; e.target.value = ""; const t = BRD.fill; BRD.fill = null; if (fs.length) mbAddFiles(fs, { target: t }); });
}
function mbToolbar(k, btn) {
  if (BRD.editing) endTextEdit();
  if (BRD.crop) endCrop();
  if (k === "addimg") mbPickFile(null);
  else if (k === "addtext") mbAddText();
  else if (k === "addcolor") colorPop(btn, "#e9c7c0", (c) => mbAddPalColor(c), { title: "Adicionar cor" });
  else if (k === "palette") palettePop(btn);
  else if (k === "sheet") sheetPop(btn);
  else if (k === "undo") mbUndo();
  else if (k === "redo") mbRedo();
}
function mbDown(e) {
  if (e.target.closest(".mb-ctx,.mb-zoom,.mb-pickbar")) return;
  if (e.pointerType === "mouse" && e.button !== 0) return;
  const n = mbNote(); if (!n) return;
  closePop();
  BRD.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (e.pointerType === "touch" && BRD.ptrs.size === 2) { startPinch(); return; }
  if (BRD.ptrs.size > 1) return;
  if (n.trashed) { if (e.pointerType !== "mouse" && e.target.closest("#mbCanvas")) startPan(e); return; }
  const ae = document.activeElement;
  if (ae && ae !== document.body && !BRD.editing && !(ae.closest && ae.closest(".mb-canvas"))) ae.blur();
  if (BRD.pick) { e.preventDefault(); mbSampleAt(e.clientX, e.clientY); return; }
  const hd = e.target.closest(".mb-hd");
  if (hd && BRD.sel) { startResize(e, hd.dataset.hd); return; }
  const itEl = e.target.closest("#mbCanvas > .mb-item"), id = itEl && itEl.dataset.it;
  if (BRD.editing) { if (id === BRD.editing) return; endTextEdit(); }
  if (BRD.crop) { if (id === BRD.crop) { startCropPan(e); return; } endCrop(); }
  if (!id) { mbSelect(null); if (e.pointerType !== "mouse" && e.target.closest("#mbCanvas,#mbWrap")) startPan(e); return; }
  const it = mbItem(id); if (!it) return;
  const wasSel = BRD.sel === id;
  if (e.pointerType !== "mouse" && (!wasSel || it.locked)) {
    // no toque: o 1º toque só seleciona; arrastar sem selecionar rola a folha
    startPan(e, () => { if (!wasSel) { mbSelect(id); if (it.type === "image" && !it.src) mbPickFile(id); } });
    return;
  }
  mbSelect(id);
  if (it.locked) return;
  startMove(e, it, wasSel);
}
function startMove(e, it, wasSel) {
  e.preventDefault();
  const b = mbBoard(), cv = $("#mbCanvas"), el = mbEl(it.id), rc = cv.getBoundingClientRect(), box0 = itemBox(b, it);
  const s = { x0: e.clientX, y0: e.clientY, ix: it.x, iy: it.y, moved: false, W: rc.width, H: rc.height, pid: e.pointerId };
  const T = snapTargets(b, it.id);
  BRD.drag = s;
  const area = $("#mbArea");
  const move = (ev) => {
    if (ev.pointerId !== s.pid) return;
    if (BRD.pinch) { if (!s.cancel) { s.cancel = true; it.x = s.ix; it.y = s.iy; paintPos(el, it); drawGuides([]); setSwap(null); } return; }
    const dx = ev.clientX - s.x0, dy = ev.clientY - s.y0;
    if (!s.moved) { if (Math.hypot(dx, dy) < (ev.pointerType === "mouse" ? 3 : 7)) return; s.moved = true; el.classList.add("dragging"); area.classList.add("dragging"); hideCtx(); }
    let nx = s.ix + (dx / s.W) * 100, ny = s.iy + (dy / s.H) * 100, g = [];
    if (!ev.altKey) { const sn = snapMove(T, { x: nx, y: ny, w: box0.w, h: box0.h }, s.W, s.H); nx = sn.x; ny = sn.y; g = sn.g; }
    it.x = r3(nx); it.y = r3(ny); paintPos(el, it); placeSel();
    const sw = it.type === "image" && !ev.altKey ? findSwap(ev.clientX, ev.clientY, it.id) : null;
    setSwap(sw); drawGuides(sw ? [] : g);
  };
  const up = (ev) => {
    if (ev.pointerId !== s.pid) return;
    removeEventListener("pointermove", move); removeEventListener("pointerup", up); removeEventListener("pointercancel", up);
    BRD.drag = null; el.classList.remove("dragging"); area.classList.remove("dragging"); drawGuides([]);
    const tgt = BRD.swap; setSwap(null);
    if (s.cancel) { placeSel(); showCtx(); return; }
    if (!s.moved) { if (ev.type === "pointerup") mbItemClick(it, wasSel); placeSel(); if (!BRD.editing) showCtx(); return; }
    if (tgt && ev.type === "pointerup") { swapImages(it, tgt, s.ix, s.iy); return; }
    if (Math.abs(it.x - s.ix) < 0.05 && Math.abs(it.y - s.iy) < 0.05) { it.x = s.ix; it.y = s.iy; paintPos(el, it); placeSel(); showCtx(); return; }
    if (it.cell != null) delete it.cell;
    if (it.pal) { delete it.pal; delete it.pi; layoutPalette(mbBoard(), { noGrow: true }); mbCommit({ anim: true }); return; }
    mbCommit();
  };
  addEventListener("pointermove", move); addEventListener("pointerup", up); addEventListener("pointercancel", up);
}
function mbItemClick(it, wasSel) {
  if (it.type === "image" && !it.src) { mbPickFile(it.id); return; }
  if (it.type === "text" && wasSel && !it.locked) startTextEdit(it.id, false);
}
function mbDbl(e) {
  const el = e.target.closest("#mbCanvas > .mb-item"); if (!el) return;
  const it = mbItem(el.dataset.it); if (!it || it.locked || BRD.editing === it.id) return;
  if (it.type === "text") startTextEdit(it.id, true);
  else if (it.type === "image" && it.src) startCrop(it.id);
  else if (it.type === "color") { const b = $('#mbCtx [data-mc="recolor"]'); colorPop(b || el, it.color, (c) => { it.color = c; mbCommit(); }); }
}
function mbContext(e) {
  const el = e.target.closest("#mbCanvas > .mb-item"); if (!el) return;
  e.preventDefault();
  const id = el.dataset.it; mbSelect(id);
  const it = mbItem(id); if (!it) return;
  const act = (k) => () => mbCtxClick({ target: { closest: () => ({ dataset: { mc: k } }) } });
  const items = [];
  if (it.type === "image" && it.src && !it.locked) items.push({ icon: "crop", label: "Enquadrar", run: () => startCrop(id) }, { icon: "image", label: "Trocar foto…", run: () => mbPickFile(id) }, { icon: "pipette", label: "Pegar cor desta foto", run: act("eyedrop") }, "-");
  if (it.type === "image" && !it.src) items.push({ icon: "image", label: "Escolher foto…", run: () => mbPickFile(id) }, "-");
  if (it.type === "text" && !it.locked) items.push({ icon: "edit", label: "Editar texto", run: () => startTextEdit(id, true) }, "-");
  if (it.type === "color") items.push({ icon: "copy", label: `Copiar ${(it.color || "").toUpperCase()}`, run: act("copyhex") }, "-");
  if (!it.locked) items.push({ icon: "up", label: "Trazer para a frente", k: "Ctrl+]", run: act("front") }, { icon: "down", label: "Mandar para trás", k: "Ctrl+[", run: act("back") }, { icon: "dup", label: "Duplicar", k: "Ctrl+D", run: mbDuplicate }, { icon: "copy", label: "Copiar", k: "Ctrl+C", run: () => { MBCLIP = { ...it }; toast("Copiado — cole com Ctrl+V"); } });
  items.push({ icon: it.locked ? "unlock" : "lock", label: it.locked ? "Destravar" : "Travar no lugar", run: act("lock") });
  if (!it.locked) items.push("-", { icon: "trash", label: "Excluir", k: "Delete", danger: true, run: mbDelete });
  ctxMenu(e, items);
}
function findSwap(cx, cy, self) {
  for (const el of document.elementsFromPoint(cx, cy)) {
    if (!el.matches || !el.matches("#mbCanvas > .mb-image") || el.dataset.it === self) continue;
    const r = el.getBoundingClientRect(), ix = r.width * 0.2, iy = r.height * 0.2;
    return cx > r.left + ix && cx < r.right - ix && cy > r.top + iy && cy < r.bottom - iy ? el.dataset.it : null;
  }
  return null;
}
function setSwap(id) {
  if (BRD.swap === id) return;
  mbEl(BRD.swap)?.classList.remove("swap");
  BRD.swap = id || null;
  mbEl(BRD.swap)?.classList.add("swap");
}
function swapImages(a, tid, ix, iy) {
  const t = mbItem(tid); if (!t) return;
  const K = ["src", "ia", "fx", "fy", "zoom"], va = K.map((k) => a[k]), vt = K.map((k) => t[k]);
  K.forEach((k, i) => { if (vt[i] == null) delete a[k]; else a[k] = vt[i]; if (va[i] == null) delete t[k]; else t[k] = va[i]; });
  a.x = ix; a.y = iy;
  BRD.sel = t.id;
  mbCommit({ anim: true });
  [mbEl(a.id), mbEl(t.id)].forEach((x) => x && x.animate([{ filter: "brightness(1.25)" }, { filter: "none" }], { duration: 420, easing: "ease-out" }));
}
function startResize(e, hd) {
  e.preventDefault(); e.stopPropagation();
  const it = mbItem(BRD.sel); if (!it || it.locked) return;
  const b = mbBoard(), cv = $("#mbCanvas"), rc = cv.getBoundingClientRect(), el = mbEl(it.id), R = b.ratio || 1.25;
  const W = rc.width, H = rc.height, T = snapTargets(b, it.id), b0 = itemBox(b, it);
  const L0 = b0.x, T0 = b0.y, R0 = b0.x + b0.w, B0 = b0.y + b0.h;
  const hasW = hd.includes("w"), hasE = hd.includes("e"), hasN = hd.includes("n"), hasS = hd.includes("s"), corner = hd.length === 2;
  const s = { x0: e.clientX, y0: e.clientY, size: it.size || 5, pid: e.pointerId, moved: false };
  const area = $("#mbArea");
  BRD.drag = s; hideCtx(); area.classList.add("dragging"); placeSel();
  const move = (ev) => {
    if (ev.pointerId !== s.pid || BRD.pinch) return;
    s.moved = true;
    const dx = ((ev.clientX - s.x0) / W) * 100, dy = ((ev.clientY - s.y0) / H) * 100, g = [];
    let L = L0 + (hasW ? dx : 0), Rr = R0 + (hasE ? dx : 0), Tt = T0 + (hasN ? dy : 0), Bb = B0 + (hasS ? dy : 0);
    if (!ev.altKey) {
      const tx = (7 / W) * 100, ty = (7 / H) * 100;
      if (hasW) { const p = near(L, T.v, tx); if (p != null) { L = p; g.push({ o: "v", p }); } }
      if (hasE) { const p = near(Rr, T.v, tx); if (p != null) { Rr = p; g.push({ o: "v", p }); } }
      if (it.type === "image") {
        if (hasN) { const p = near(Tt, T.h, ty); if (p != null) { Tt = p; g.push({ o: "h", p }); } }
        if (hasS) { const p = near(Bb, T.h, ty); if (p != null) { Bb = p; g.push({ o: "h", p }); } }
      }
    }
    const keep = it.type === "color" || (it.type === "text" && corner) || (it.type === "image" && corner && !ev.shiftKey);
    if (keep) {
      const kx = (Rr - L) / Math.max(0.01, R0 - L0), ky = hasN || hasS ? (Bb - Tt) / Math.max(0.01, B0 - T0) : kx;
      let k = it.type === "text" ? kx : Math.abs(kx - 1) >= Math.abs(ky - 1) ? kx : ky;
      k = Math.max(k, 0.05);
      const nw = (R0 - L0) * k, nh = (B0 - T0) * k;
      if (hasW) L = R0 - nw; else Rr = L0 + nw;
      if (hasN) Tt = B0 - nh; else Bb = T0 + nh;
    }
    if (it.type === "image") {
      it.x = r3(Math.min(L, Rr - 3)); it.y = r3(Math.min(Tt, Bb - 2)); it.w = r3(Math.max(3, Rr - L)); it.h = r3(Math.max(2, Bb - Tt));
      paintPos(el, it); const img = el.querySelector("img"); if (img) paintCrop(img, it, b);
    } else if (it.type === "color") {
      const d = Math.max(2, Rr - L); it.w = r3(d); it.x = r3(hasW ? R0 - d : L0); it.y = r3(hasN ? B0 - d / R : T0); paintPos(el, it);
    } else {
      const nw = Math.max(4, Rr - L);
      if (corner) { it.size = r3(clamp(s.size * (nw / Math.max(0.01, R0 - L0)), 0.8, 40)); el.style.fontSize = it.size + "cqw"; }
      it.w = r3(nw); it.x = r3(hasW ? R0 - nw : L0); paintPos(el, it);
      measureTexts(b); if (hasN) { it.y = r3(B0 - it.h); paintPos(el, it); }
    }
    placeSel(); drawGuides(g);
  };
  const up = (ev) => {
    if (ev.pointerId !== s.pid) return;
    removeEventListener("pointermove", move); removeEventListener("pointerup", up); removeEventListener("pointercancel", up);
    BRD.drag = null; area.classList.remove("dragging"); drawGuides([]);
    if (!s.moved) { placeSel(); showCtx(); return; }
    if (it.cell != null) delete it.cell;
    if (it.pal) { delete it.pal; delete it.pi; layoutPalette(b, { noGrow: true }); }
    mbCommit();
  };
  addEventListener("pointermove", move); addEventListener("pointerup", up); addEventListener("pointercancel", up);
}
function startPan(e, onTap) {
  e.preventDefault();
  const st = $("#mbStage"); if (!st) return;
  const s = { x: e.clientX, y: e.clientY, l: st.scrollLeft, t: st.scrollTop, moved: false, pid: e.pointerId, hist: [] };
  cancelAnimationFrame(BRD.inertia);
  const move = (ev) => {
    if (ev.pointerId !== s.pid) return;
    if (BRD.pinch) { s.moved = true; return; }
    const dx = ev.clientX - s.x, dy = ev.clientY - s.y;
    if (!s.moved && Math.hypot(dx, dy) < 8) return;
    s.moved = true; st.scrollLeft = s.l - dx; st.scrollTop = s.t - dy;
    s.hist.push([performance.now(), ev.clientX, ev.clientY]); if (s.hist.length > 6) s.hist.shift();
  };
  const up = (ev) => {
    if (ev.pointerId !== s.pid) return;
    removeEventListener("pointermove", move); removeEventListener("pointerup", up); removeEventListener("pointercancel", up);
    if (!s.moved) { if (onTap && ev.type === "pointerup") onTap(); return; }
    const h = s.hist; if (h.length < 2 || BRD.pinch) return;
    const [t0, x0, y0] = h[0], [t1, x1, y1] = h[h.length - 1], dt = Math.max(1, t1 - t0);
    if (performance.now() - t1 > 80) return;
    let vx = ((x1 - x0) / dt) * 16, vy = ((y1 - y0) / dt) * 16;
    const step = () => { vx *= 0.94; vy *= 0.94; if (Math.abs(vx) < 0.4 && Math.abs(vy) < 0.4) return; st.scrollLeft -= vx; st.scrollTop -= vy; BRD.inertia = requestAnimationFrame(step); };
    BRD.inertia = requestAnimationFrame(step);
  };
  addEventListener("pointermove", move); addEventListener("pointerup", up); addEventListener("pointercancel", up);
}
function startPinch() {
  const [a, c] = [...BRD.ptrs.values()];
  const it = BRD.crop && mbItem(BRD.crop);
  BRD.pinch = { d0: Math.hypot(a.x - c.x, a.y - c.y) || 1, v0: BRD.view, z0: it ? it.zoom || 1 : 0 };
  hideCtx();
}
function pinchMove() {
  const ps = [...BRD.ptrs.values()]; if (ps.length < 2 || !BRD.pinch) return;
  const k = Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y) / BRD.pinch.d0;
  const it = BRD.crop && mbItem(BRD.crop);
  if (it) { it.zoom = r3(clamp(BRD.pinch.z0 * k, 1, 5)); paintCropLive(it); const r = $('#mbCtx [data-mr="zoom"]'); if (r) r.value = it.zoom; }
  else setView(BRD.pinch.v0 * k, (ps[0].x + ps[1].x) / 2, (ps[0].y + ps[1].y) / 2);
}
addEventListener("pointermove", (e) => { if (!BRD || !BRD.ptrs || !BRD.ptrs.has(e.pointerId)) return; BRD.ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (BRD.pinch) pinchMove(); }, true);
const mbPtrEnd = (e) => { if (!BRD || !BRD.ptrs || !BRD.ptrs.has(e.pointerId)) return; BRD.ptrs.delete(e.pointerId); if (BRD.ptrs.size < 2 && BRD.pinch) { BRD.pinch = null; if (mbActive()) showCtx(); } };
addEventListener("pointerup", mbPtrEnd, true); addEventListener("pointercancel", mbPtrEnd, true);

/* ---------- zoom da folha ---------- */
function mbFit(force) {
  const st = $("#mbStage"); if (!st || !BRD) return;
  const b = mbBoard(); if (!b) return;
  const R = b.ratio || 1.25, mob = mqMobile.matches;
  const aw = st.offsetWidth - (mob ? 28 : 80) - 16, ah = st.offsetHeight - (mob ? 110 : 154) - 16;
  if (aw <= 0) return;
  const base = Math.round(clamp(mob ? aw : Math.min(aw, Math.max(ah / R, 320)), 160, 1000));
  if (!force && Math.abs(base - BRD.base) < 2) return;
  // trava contra vai-e-volta (A→B→A em menos de 1 s): fica no menor e para
  const now = performance.now(), h = (BRD.fitH = (BRD.fitH || []).filter((x) => now - x.t < 1000));
  if (!force && h.length >= 2 && Math.abs(h[h.length - 2].b - base) < 2) { const m = Math.min(base, BRD.base); h.length = 0; if (Math.abs(m - BRD.base) >= 2) { BRD.base = m; applyView(); } return; }
  h.push({ t: now, b: base });
  BRD.base = base; applyView();
}
function applyView() {
  const wrap = $("#mbWrap"); if (!wrap) return;
  wrap.style.width = Math.round(BRD.base * BRD.view) + "px";
  const zl = $("#mbZoomL"); if (zl) zl.textContent = Math.round(BRD.view * 100) + "%";
  $("#mbArea")?.classList.toggle("zoomed", Math.abs(BRD.view - 1) > 0.01);
  measureTexts(mbBoard()); placeSel(); placeGhost();
}
function setView(v, cx, cy) {
  const st = $("#mbStage"), wrap = $("#mbWrap"); if (!st || !wrap) return;
  v = clamp(v, 0.4, 4);
  if (cx == null) { const sr = st.getBoundingClientRect(); cx = sr.left + sr.width / 2; cy = sr.top + sr.height / 2; }
  const r0 = wrap.getBoundingClientRect(), fx = (cx - r0.left) / r0.width, fy = (cy - r0.top) / r0.height;
  BRD.view = v; applyView();
  const r1 = wrap.getBoundingClientRect();
  st.scrollLeft += r1.left + fx * r1.width - cx; st.scrollTop += r1.top + fy * r1.height - cy;
}
function mbWheel(e) {
  if (BRD.crop) {
    const el = e.target.closest("#mbCanvas > .mb-item");
    if (el && el.dataset.it === BRD.crop) { e.preventDefault(); const it = mbItem(BRD.crop); it.zoom = r3(clamp((it.zoom || 1) * Math.exp(-e.deltaY * 0.0015), 1, 5)); paintCropLive(it); const r = $('#mbCtx [data-mr="zoom"]'); if (r) r.value = it.zoom; return; }
  }
  if (e.ctrlKey || e.metaKey) { e.preventDefault(); e.stopPropagation(); setView(BRD.view * Math.exp(-e.deltaY * 0.0022), e.clientX, e.clientY); }
}

/* ---------- soltar arquivos e colar ---------- */
const hasFiles = (e) => [...((e.dataTransfer && e.dataTransfer.types) || [])].includes("Files");
function markDrop(id) { $$("#mbCanvas > .droptgt").forEach((x) => x.dataset.it !== id && x.classList.remove("droptgt")); if (id) mbEl(id)?.classList.add("droptgt"); }
function dropTargetAt(cx, cy) { const el = document.elementsFromPoint(cx, cy).find((x) => x.matches && x.matches("#mbCanvas > .mb-image")); return el ? el.dataset.it : null; }
function mbDragOver(e) { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; $("#mbArea").classList.add("dropping"); markDrop(dropTargetAt(e.clientX, e.clientY)); }
function mbDragLeave(e) { const a = $("#mbArea"); if (!a || (e.relatedTarget && a.contains(e.relatedTarget))) return; a.classList.remove("dropping"); markDrop(null); }
function mbDrop(e) {
  if (!hasFiles(e)) return;
  e.preventDefault(); e.stopPropagation();
  $("#mbArea").classList.remove("dropping");
  const tid = dropTargetAt(e.clientX, e.clientY); markDrop(null);
  const files = [...e.dataTransfer.files];
  const tgt = tid && files.length === 1 ? tid : tid && !mbItem(tid)?.src ? tid : null;
  mbAddFiles(files, { target: tgt, at: canvasPct(e.clientX, e.clientY) });
}
document.addEventListener("paste", (e) => {
  if (!mbActive() || mbNote().trashed) return;
  const t = e.target;
  if (BRD.editing || (t && (t.isContentEditable || /^(INPUT|TEXTAREA)$/.test(t.tagName || "")))) return;
  const files = [...((e.clipboardData && e.clipboardData.files) || [])].filter((f) => /^image\//.test(f.type));
  if (files.length) { e.preventDefault(); e.stopImmediatePropagation(); const s = mbItem(BRD.sel); mbAddFiles(files, { target: s && s.type === "image" ? s.id : null }); return; }
  const cd = e.clipboardData, empty = !cd || (!cd.getData("text/plain") && !cd.getData("text/html"));
  if (empty && !WEB && api.clipboardImages) {
    e.preventDefault(); e.stopImmediatePropagation();
    const id0 = BRD.id, s = mbItem(BRD.sel), tgt = s && s.type === "image" ? s.id : null;
    clipboardFiles().then((fs) => { if (!mbActive() || BRD.id !== id0) return; if (fs.length) mbAddFiles(fs, { target: tgt }); else if (MBCLIP) mbPasteItem(); });
    return;
  }
  if (MBCLIP) { e.preventDefault(); e.stopImmediatePropagation(); mbPasteItem(); }
}, true);

async function clipboardFiles() {
  try {
    const list = (await api.clipboardImages()) || [];
    return list.map((x) => { const b = dataUrlToBlob(x.data); return b ? new File([b], x.name || "imagem", { type: x.type || b.type }) : null; }).filter(Boolean);
  } catch (e) { return []; }
}
/* ---------- teclado ---------- */
function nudge(key, big) {
  const it = mbItem(BRD.sel); if (!it || it.locked) return;
  const cv = $("#mbCanvas"), px = big ? 10 : 1;
  const dx = key === "ArrowLeft" ? -px : key === "ArrowRight" ? px : 0, dy = key === "ArrowUp" ? -px : key === "ArrowDown" ? px : 0;
  it.x = r3(it.x + (dx / cv.clientWidth) * 100); it.y = r3(it.y + (dy / cv.clientHeight) * 100);
  paintPos(mbEl(it.id), it); placeSel();
  clearTimeout(BRD.nudgeT);
  BRD.nudgeT = setTimeout(() => { const cur = mbItem(it.id); if (!cur) return; if (cur.cell != null) delete cur.cell; if (cur.pal) { delete cur.pal; delete cur.pi; layoutPalette(mbBoard(), { noGrow: true }); } mbCommit(); }, 350);
}
document.addEventListener("keydown", (e) => {
  if (!mbActive() || mbNote().trashed) return;
  if ($(".scrim:not(.closing)") || popEl) return;
  const t = e.target, mod = e.ctrlKey || e.metaKey, k = (e.key || "").toLowerCase();
  if (BRD.editing) { if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); endTextEdit(); } return; }
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ""))) return;
  let done = true;
  if (BRD.pick && e.key === "Escape") mbPickEnd();
  else if (BRD.crop && (e.key === "Escape" || e.key === "Enter")) endCrop();
  else if (mod && k === "z" && !e.shiftKey) mbUndo();
  else if (mod && (k === "y" || (k === "z" && e.shiftKey))) mbRedo();
  else if (e.key === "Escape" && BRD.bid && !BRD.sel) closeBoardSheet();
  else if (!BRD.sel) done = false;
  else if (e.key === "Delete" || e.key === "Backspace") { if (!mbItem(BRD.sel)?.locked) mbDelete(); }
  else if (e.key === "Escape") mbSelect(null);
  else if (mod && k === "d") mbDuplicate();
  else if (mod && k === "c") { MBCLIP = { ...mbItem(BRD.sel) }; toast("Copiado — cole com Ctrl+V"); }
  else if (mod && k === "x") { MBCLIP = { ...mbItem(BRD.sel) }; mbDelete(); }
  else if (mod && e.key === "]") mbCtxClick({ target: { closest: () => ({ dataset: { mc: "front" } }) } });
  else if (mod && e.key === "[") mbCtxClick({ target: { closest: () => ({ dataset: { mc: "back" } }) } });
  else if (e.key === "Enter") { const it = mbItem(BRD.sel); if (it.type === "text") startTextEdit(it.id, true); else if (it.type === "image" && it.src) startCrop(it.id); else if (it.type === "image") mbPickFile(it.id); }
  else if (/^Arrow/.test(e.key) && !mod) nudge(e.key, e.shiftKey);
  else done = false;
  if (done) { e.preventDefault(); e.stopImmediatePropagation(); }
}, true);

/* ---------- conta-gotas: pegar a cor de um ponto da foto ---------- */
function mbEyedrop(cb, only) {
  const b = mbBoard(); if (!b || !b.items.some((i) => i.type === "image" && i.src)) { toast("Coloque uma foto primeiro."); return; }
  if (BRD.crop) endCrop(); if (BRD.editing) endTextEdit();
  BRD.pick = { cb, only };
  $("#mbArea").classList.add("picking"); $("#mbPick").hidden = false; placeSel(); hideCtx();
}
function mbPickEnd() { if (!BRD) return; BRD.pick = null; $("#mbArea")?.classList.remove("picking"); const p = $("#mbPick"); if (p) p.hidden = true; placeSel(); showCtx(); }
async function mbSampleAt(cx, cy) {
  const P = BRD.pick; if (!P) return;
  const el = document.elementsFromPoint(cx, cy).find((x) => x.matches && x.matches("#mbCanvas > .mb-image:not(.empty)") && (!P.only || x.dataset.it === P.only));
  if (!el) { toast(P.only ? "Toque dentro da foto selecionada" : "Toque em cima de uma foto"); return; }
  const it = mbItem(el.dataset.it), b = mbBoard(); if (!it) return;
  const img = await mbLoadImg(it.src); if (!img || !BRD.pick) return;
  const r = el.getBoundingClientRect(), c = cropBox({ ...it, ia: it.ia || img.naturalWidth / img.naturalHeight }, b);
  const dl = r.left + (c.l / 100) * r.width, dt = r.top + (c.t / 100) * r.height, dw = (c.w / 100) * r.width, dh = (c.h / 100) * r.height;
  const hex = sampleImg(img, clamp((cx - dl) / dw, 0, 1), clamp((cy - dt) / dh, 0, 1));
  mbPickEnd();
  if (hex) P.cb(hex);
}

/* ---------- seletor de cor (popover) ---------- */
function colorPop(anchor, cur, cb, o = {}) {
  const b = mbBoard(), c0 = normHex(cur) || "#e9c7c0";
  const used = b ? [...new Set(b.items.filter((i) => i.type === "color").map((i) => (i.color || "").toLowerCase()))].slice(0, 16) : [];
  const photos = b && b.items.some((i) => i.type === "image" && i.src);
  const sw = (c) => `<button class="mb-sw${c.toLowerCase() === c0 ? " on" : ""}" data-c="${c}" style="background:${c}" title="${c.toUpperCase()}" aria-label="${c.toUpperCase()}"></button>`;
  const p = popover(anchor, `<div class="mb-cpop">
    <div class="mb-ptitle">${esc(o.title || "Cor")}</div>
    ${used.length ? `<div class="mb-plabel">Cores deste moodboard</div><div class="mb-swatches">${used.map(sw).join("")}</div>` : ""}
    <div class="mb-plabel">Sugestões</div><div class="mb-swatches">${MB_SWATCHES.map(sw).join("")}</div>
    <div class="mb-crow"><label class="mb-cnat" title="Escolher qualquer cor"><input type="color" value="${c0}"><span style="background:${c0}"></span></label>
      <input class="field mb-chex" value="${c0.toUpperCase()}" maxlength="7" spellcheck="false" autocomplete="off" aria-label="Código da cor">
      <button class="btn sm primary" data-cok>OK</button></div>
    ${photos ? `<button class="mi mb-cpick" data-cpick>${ic("pipette")}Pegar a cor de uma foto</button>` : ""}
  </div>`);
  const done = (c) => { closePop(); cb(c.toLowerCase()); };
  const hx = $(".mb-chex", p), nat = $("input[type=color]", p), dot = $(".mb-cnat span", p);
  p.addEventListener("click", (e) => {
    const s = e.target.closest("[data-c]"); if (s) return done(s.dataset.c);
    if (e.target.closest("[data-cok]")) { const v = normHex(hx.value); if (v) done(v); else { hx.classList.add("bad"); hx.focus(); } return; }
    if (e.target.closest("[data-cpick]")) { closePop(); mbEyedrop(cb); }
  });
  nat.addEventListener("input", () => { dot.style.background = nat.value; hx.value = nat.value.toUpperCase(); hx.classList.remove("bad"); });
  nat.addEventListener("change", () => done(nat.value));
  hx.addEventListener("input", () => { const v = normHex(hx.value); hx.classList.toggle("bad", !v && hx.value.replace("#", "").length >= 6); if (v) { dot.style.background = v; nat.value = v; } });
  hx.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); const v = normHex(hx.value); if (v) done(v); else hx.classList.add("bad"); } });
}

/* ---------- paleta automática ---------- */
async function extractPalette(srcs, N) {
  const P = [];
  for (const src of srcs) {
    const img = await mbLoadImg(src); if (!img) continue;
    const k = Math.min(1, 64 / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
    const c = document.createElement("canvas"); c.width = w; c.height = h;
    const x = c.getContext("2d", { willReadFrequently: true }); x.drawImage(img, 0, 0, w, h);
    let d; try { d = x.getImageData(0, 0, w, h).data; } catch (e) { continue; }
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 200) continue;
      const lab = rgb2lab(d[i], d[i + 1], d[i + 2]), C = Math.hypot(lab[1], lab[2]);
      let wt = 0.55 + Math.min(C, 70) / 70;
      if (lab[0] < 9) wt *= 0.08; else if (lab[0] < 18) wt *= 0.4;
      if (lab[0] > 96 && C < 6) wt *= 0.1; else if (C < 5) wt *= 0.5;
      P.push(lab[0], lab[1], lab[2], d[i], d[i + 1], d[i + 2], wt);
    }
  }
  const M = P.length / 7; if (!M) return [];
  const K = Math.min(M, Math.max(12, N * 3));
  let seed = 987654321; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const Wt = new Float32Array(M); let tw = 0; for (let i = 0; i < M; i++) { Wt[i] = P[i * 7 + 6]; tw += Wt[i]; }
  let r = rnd() * tw, j = 0; for (; j < M - 1; j++) { r -= Wt[j]; if (r <= 0) break; }
  const cen = [[P[j * 7], P[j * 7 + 1], P[j * 7 + 2]]], D = new Float32Array(M).fill(Infinity);
  while (cen.length < K) {
    const c = cen[cen.length - 1]; let tot = 0;
    for (let i = 0; i < M; i++) { const o = i * 7, a = P[o] - c[0], bb = P[o + 1] - c[1], cc = P[o + 2] - c[2], dd = a * a + bb * bb + cc * cc; if (dd < D[i]) D[i] = dd; tot += D[i] * Wt[i]; }
    if (tot <= 0) break;
    let rr = rnd() * tot, pick = M - 1; for (let i = 0; i < M; i++) { rr -= D[i] * Wt[i]; if (rr <= 0) { pick = i; break; } }
    cen.push([P[pick * 7], P[pick * 7 + 1], P[pick * 7 + 2]]);
  }
  for (let iter = 0; iter < 12; iter++) {
    const S7 = cen.map(() => [0, 0, 0, 0, 0, 0, 0]);
    for (let i = 0; i < M; i++) {
      const o = i * 7; let bi = 0, bd = Infinity;
      for (let q = 0; q < cen.length; q++) { const c = cen[q], a = P[o] - c[0], bb = P[o + 1] - c[1], cc = P[o + 2] - c[2], dd = a * a + bb * bb + cc * cc; if (dd < bd) { bd = dd; bi = q; } }
      const w = P[o + 6], s = S7[bi]; s[0] += P[o] * w; s[1] += P[o + 1] * w; s[2] += P[o + 2] * w; s[3] += P[o + 3] * w; s[4] += P[o + 4] * w; s[5] += P[o + 5] * w; s[6] += w;
    }
    cen.forEach((c, q) => { const s = S7[q]; if (s[6] > 0) { c[0] = s[0] / s[6]; c[1] = s[1] / s[6]; c[2] = s[2] / s[6]; c.rgb = [s[3] / s[6], s[4] / s[6], s[5] / s[6]]; } c.w = s[6]; });
  }
  const cl = cen.filter((c) => c.w > 0 && c.rgb).map((c) => ({ lab: c, rgb: c.rgb, score: c.w * (0.75 + Math.min(Math.hypot(c[1], c[2]), 60) / 80) })).sort((a, c) => c.score - a.score);
  const out = [];
  for (const th of [16, 10, 5, 0]) { for (const c of cl) { if (out.length >= N) break; if (!out.includes(c) && out.every((o) => dE(o.lab, c.lab) >= th)) out.push(c); } if (out.length >= N) break; }
  out.sort((a, c) => c.lab[0] - a.lab[0]);
  return out.map((c) => hexOf(c.rgb));
}
async function mbGeneratePalette(N) {
  const n = mbNote(); if (!n) return;
  const b = mbBoard(), srcs = [...new Set(b.items.filter((i) => i.type === "image" && i.src).map((i) => i.src))];
  if (!srcs.length) { toast("Coloque algumas fotos primeiro — as cores saem delas."); return; }
  const colors = await extractPalette(srcs, N);
  if (!mbActive() || mbBoard() !== b) return;
  if (!colors.length) { toast("Não consegui tirar as cores dessas fotos."); return; }
  b.items = b.items.filter((i) => !(i.type === "color" && i.pal));
  const z = topZ(b);
  colors.forEach((c, i) => b.items.push({ id: uid("mb_"), type: "color", color: c, pal: true, pi: i, x: 0, y: 0, w: 10, z: z + 1 + i }));
  b.palN = N; layoutPalette(b); BRD.sel = null; mbFit(); mbCommit({ anim: true });
  toast(`Paleta com ${colors.length} cores criada`);
}
function palettePop(btn) {
  const b = mbBoard(); let N = b.palN || 5;
  const has = palItems(b).length;
  const p = popover(btn, `<div class="mb-ppop">
    <div class="mb-ptitle">${ic("palette")}Paleta das fotos</div>
    <div class="mb-plabel">Quantas cores</div>
    <div class="mb-pseg">${[3, 4, 5, 6, 7, 8].map((k) => `<button data-pn="${k}" class="${k === N ? "on" : ""}">${k}</button>`).join("")}</div>
    <label class="mb-ptog"><input type="checkbox" id="pHex" ${b.hex ? "checked" : ""}><span class="tg"></span>Mostrar o código de cada cor</label>
    <button class="btn primary mb-pgo" data-pgo>${ic("palette")}${has ? "Gerar a paleta de novo" : "Gerar a paleta"}</button>
    <p class="mb-phint">As cores saem das suas fotos. Depois dá para trocar, apagar ou arrastar cada uma — e o botão Cor adiciona mais.</p>
  </div>`);
  p.addEventListener("click", (e) => {
    const k = e.target.closest("[data-pn]"); if (k) { N = +k.dataset.pn; $$("[data-pn]", p).forEach((x) => x.classList.toggle("on", x === k)); return; }
    if (e.target.closest("[data-pgo]")) { closePop(); mbGeneratePalette(N); }
  });
  $("#pHex", p).addEventListener("change", (e) => { const bb = mbBoard(); bb.hex = e.target.checked; if (!bb.hex) delete bb.hex; layoutPalette(bb); mbFit(); mbCommit({ anim: true }); });
}

/* ---------- Folha: formato, fundo, espaçamento, cantos ---------- */
function mbSetRatio(r) {
  const b = mbBoard(); if (Math.abs((b.ratio || 1.25) - r) < 0.001) return;
  b.ratio = r3(r); if (b.grid) layoutGrid(b); layoutPalette(b, { noGrow: true });
  mbFit(true); mbCommit({ anim: true });
  const cv = $("#mbCanvas"); if (cv) cv.animate([{ opacity: 0.55, transform: "scale(.985)" }, { opacity: 1, transform: "none" }], { duration: 300, easing: "cubic-bezier(.22,1,.36,1)" });
}
function sheetPop(btn) {
  const b = mbBoard(), imgs = b.items.filter((i) => i.type === "image");
  const rad = b.grid ? b.grid.rad : imgs.length ? imgs[0].rad || 0 : 1.4;
  const p = popover(btn, `<div class="mb-fpop">
    <div class="mb-ptitle">${ic("sliders")}Folha</div>
    <div class="mb-plabel">Formato</div>
    <div class="mb-fratios">${MB_RATIOS.map(([nm, lb, r]) => `<button class="${Math.abs((b.ratio || 1.25) - r) < 0.02 ? "on" : ""}" data-fr="${r}"><i style="aspect-ratio:${(1 / r).toFixed(3)}"></i><b>${nm}</b><span>${lb}</span></button>`).join("")}</div>
    <div class="mb-plabel">Fundo</div>
    <div class="mb-swatches mb-fbgs">${MB_BGS.map((c) => `<button class="mb-sw${c === (b.bg || "").toLowerCase() ? " on" : ""}" data-fbg="${c}" style="background:${c}" aria-label="Fundo ${c}"></button>`).join("")}<button class="mb-sw mb-swmore" data-fbgmore title="Outra cor" aria-label="Outra cor">${ic("plus")}</button></div>
    ${b.grid ? `<div class="mb-plabel">Espaço entre as fotos <span id="fGapV">${Math.round(b.grid.gap * 10)}</span></div><input type="range" class="mb-range" id="fGap" min="0" max="8" step="0.1" value="${b.grid.gap}">` : ""}
    ${imgs.length ? `<div class="mb-plabel">Cantos das fotos <span id="fRadV">${Math.round(rad * 10)}</span></div><input type="range" class="mb-range" id="fRad" min="0" max="8" step="0.1" value="${rad}">` : ""}
    <hr><button class="mi" data-fsave>${ic("template")}Salvar como modelo…</button>
  </div>`);
  p.addEventListener("click", (e) => {
    const fr = e.target.closest("[data-fr]"); if (fr) { $$("[data-fr]", p).forEach((x) => x.classList.toggle("on", x === fr)); mbSetRatio(+fr.dataset.fr); return; }
    const bg = e.target.closest("[data-fbg]"); if (bg) { $$("[data-fbg]", p).forEach((x) => x.classList.toggle("on", x === bg)); mbBoard().bg = bg.dataset.fbg; mbCommit(); return; }
    if (e.target.closest("[data-fbgmore]")) { colorPop(btn, mbBoard().bg, (c) => { mbBoard().bg = c; mbCommit(); }, { title: "Cor do fundo" }); return; }
    if (e.target.closest("[data-fsave]")) { closePop(); mbSaveTemplate(); }
  });
  const gap = $("#fGap", p);
  if (gap) { gap.addEventListener("input", () => { const bb = mbBoard(); bb.grid.gap = +gap.value; $("#fGapV", p).textContent = Math.round(bb.grid.gap * 10); layoutGrid(bb); layoutPalette(bb, { noGrow: true }); syncBoard({ quiet: true }); }); gap.addEventListener("change", () => mbCommit()); }
  const rr = $("#fRad", p);
  if (rr) { rr.addEventListener("input", () => { const bb = mbBoard(), v = +rr.value; $("#fRadV", p).textContent = Math.round(v * 10); bb.items.forEach((i) => { if (i.type === "image") i.rad = v; }); if (bb.grid) bb.grid.rad = v; syncBoard({ quiet: true }); }); rr.addEventListener("change", () => mbCommit()); }
}
async function mbSaveTemplate() {
  const n = mbNote(); if (!n) return;
  const r = await ask({ title: "Salvar como modelo", icon: "template", text: "O layout vai para “Meus modelos” na hora de criar um moodboard — no PC e no celular.", input: "Nome do modelo", value: ((BRD.bid ? mbBoard().title : n.title) || "").trim() || "Meu modelo", ok: "Salvar",
    extra: `<label class="mb-askopt">O que salvar<select class="field" data-extra><option value="0">Só o layout (sem as fotos)</option><option value="1">O layout com as fotos</option></select></label>` });
  if (!r || !r.v) return;
  const b = snap(mbBoard()), keep = r.extra === "1";
  b.items.forEach((it) => { delete it.locked; if (!keep && it.type === "image") { it.src = ""; delete it.ia; delete it.fx; delete it.fy; delete it.zoom; } });
  S.prefs.boardTpls = [{ id: uid("bt_"), name: r.v.slice(0, 60), board: b, created: Date.now() }, ...(S.prefs.boardTpls || [])].slice(0, 40);
  savePrefs(); sysPush();
  toast(`Modelo “${r.v.slice(0, 60)}” salvo`);
}

/* ---------- exportar / imagem ---------- */
function roundRect(ctx, x, y, w, h, r) { r = Math.max(0, Math.min(r, w / 2, h / 2)); ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
function wrapLines(ctx, text, maxW) {
  const out = [];
  String(text).split("\n").forEach((para) => {
    const words = para.split(/\s+/).filter(Boolean); let line = "";
    if (!words.length) { out.push(""); return; }
    for (const w of words) { const test = line ? line + " " + w : w; if (ctx.measureText(test).width > maxW && line) { out.push(line); line = w; } else line = test; }
    if (line) out.push(line);
  });
  return out;
}
async function mbRenderCanvas(board, W) {
  try { await document.fonts.ready; } catch (e) {}
  const b = mbMigrate(board), R = b.ratio || 1.25, H = Math.round(W * R);
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const x = c.getContext("2d");
  x.fillStyle = b.bg || "#faf6f4"; x.fillRect(0, 0, W, H);
  const its = [...b.items].sort((a, d) => (a.z || 0) - (d.z || 0));
  for (const it of its) {
    const X = (it.x / 100) * W, Y = (it.y / 100) * H, IW = (it.w / 100) * W;
    if (it.type === "image") {
      if (!it.src) continue;
      const img = await mbLoadImg(it.src); if (!img) continue;
      const IH = (it.h / 100) * H, cb = cropBox({ ...it, ia: it.ia || img.naturalWidth / img.naturalHeight }, b);
      x.save(); roundRect(x, X, Y, IW, IH, ((it.rad || 0) / 100) * W); x.clip();
      x.drawImage(img, X + (cb.l / 100) * IW, Y + (cb.t / 100) * IH, (cb.w / 100) * IW, (cb.h / 100) * IH);
      x.restore();
    } else if (it.type === "color") {
      x.beginPath(); x.arc(X + IW / 2, Y + IW / 2, IW / 2, 0, Math.PI * 2); x.fillStyle = it.color || "#ccc"; x.fill();
      if (b.hex) {
        const fs = 0.019 * W; x.font = `600 ${fs}px ${MB_UI}`; x.fillStyle = hexLabelColor(b.bg || "#fff"); x.textAlign = "center"; x.textBaseline = "top";
        if ("letterSpacing" in x) x.letterSpacing = 0.04 * fs + "px";
        x.fillText((it.color || "").toUpperCase(), X + IW / 2, Y + IW + 0.009 * W);
        if ("letterSpacing" in x) x.letterSpacing = "0px";
      }
    } else if (it.type === "text") {
      const fs = ((it.size || 5) / 100) * W, align = it.align || "left";
      x.fillStyle = it.color || "#20151a";
      x.font = `${it.italic ? "italic " : ""}${it.weight || 600} ${fs}px ${boardFontCss(it.font, true)}`;
      if ("letterSpacing" in x) x.letterSpacing = (it.ls || 0) * fs + "px";
      x.textAlign = align; x.textBaseline = "middle";
      const tx = align === "center" ? X + IW / 2 : align === "right" ? X + IW : X, lh = fs * 1.15;
      wrapLines(x, it.caps ? (it.text || "").toUpperCase() : it.text || "", IW).forEach((ln, i) => x.fillText(ln, tx, Y + lh * (i + 0.5)));
      if ("letterSpacing" in x) x.letterSpacing = "0px";
    }
  }
  return c;
}
const boardFileName = (n) => (titleOf(n).replace(/[\\/:*?"<>|]+/g, "").trim() || "moodboard").slice(0, 80);
async function boardBlob(n, type = "image/png", W = 1800, board) { const c = await mbRenderCanvas(board || n.board, W); return new Promise((res) => c.toBlob(res, type, 0.92)); }
const embedFileName = (n, b) => ((b && b.title) || titleOf(n) + " - moodboard").replace(/[\\/:*?"<>|]+/g, "").trim().slice(0, 80) || "moodboard";
async function exportBoardPNG(board, name) {
  toast("Gerando a imagem…");
  const c = await mbRenderCanvas(board, 1800), blob = await new Promise((res) => c.toBlob(res, "image/png", 0.92));
  if (!blob) { toast("Não consegui gerar a imagem."); return; }
  const url = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = url; a.download = name + ".png"; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  toast("Imagem salva ✨");
}
async function mbExport(id) {
  const n = S.notes.get(id || S.active); if (!n) return;
  if (mbActive() && BRD.editing) endTextEdit();
  if (BRD && BRD.bid && BRD.id === n.id && mbBoard()) return exportBoardPNG(mbBoard(), embedFileName(n, mbBoard()));
  if (n.kind !== "moodboard") return;
  return exportBoardPNG(n.board, boardFileName(n));
}
async function mbCopyImage(n) {
  try { const blob = await boardBlob(n, "image/png", 1600); await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]); toast("Imagem copiada — é só colar no WhatsApp, e-mail…"); }
  catch (e) { toast("Não deu para copiar a imagem aqui. Use “Baixar imagem”."); }
}
async function mbShareImage(n) {
  try {
    const blob = await boardBlob(n, "image/jpeg", 1600), file = new File([blob], boardFileName(n) + ".jpg", { type: "image/jpeg" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: titleOf(n) }); return; }
    toast("Este aparelho não envia imagens direto. Use “Baixar imagem”.");
  } catch (e) { if (e && e.name !== "AbortError") toast("Não consegui enviar a imagem."); }
}

/* ---------- miniatura/snippet pra lista ---------- */
function boardThumb(n) { const it = ((n.board && n.board.items) || []).filter((i) => i.type === "image" && i.src).sort((a, b) => (a.z || 0) - (b.z || 0))[0]; return it ? it.src : null; }
function boardCount(n) { return ((n.board && n.board.items) || []).filter((i) => i.type === "image" && i.src).length; }

/* =========================================================
   Compartilhar: link público, só leitura, sempre atualizado
   ========================================================= */
const SHARE_DEFAULT_BASE = "https://davigerhardt.github.io/ForeverNote/";
const SYS_ID = "__sys";
const SHARE_T = new Map(), SHARE_PUB = new Map();
function shareBase() {
  if (WEB && /^https:$/.test(location.protocol)) return new URL(".", location.href).href;
  return S.prefs.webBase || SHARE_DEFAULT_BASE;
}
const shareUrl = (tok) => shareBase() + "ver.html?n=" + encodeURIComponent(tok);
function newShareToken() { const A = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789", a = new Uint8Array(22); crypto.getRandomValues(a); return [...a].map((x) => A[x % A.length]).join(""); }
function shareBtnsHTML(n) {
  if (!n || n.tplEdit || n.trashed) return "";
  const on = !!(n.share && n.share.id);
  return `<div class="share-split${on ? " on" : ""}" id="shareSplit"><button class="share-main" data-act="share" title="Compartilhar">${ic("share")}<span>Compartilhar</span></button><button class="share-link" data-act="sharelink" title="${on ? "Copiar o link" : "Criar e copiar o link"}" aria-label="Copiar o link">${ic("link")}</button></div>`;
}
function refreshShareBtns(n) {
  const sp = $("#shareSplit"); if (!sp || S.active !== n.id) return;
  const on = !!(n.share && n.share.id);
  sp.classList.toggle("on", on); const l = sp.querySelector(".share-link"); if (l) l.title = on ? "Copiar o link" : "Criar e copiar o link";
}
const isMissing = (e) => !!e && (["42P01", "42883", "PGRST202", "PGRST205"].includes(e.code) || /does not exist|could not find/i.test(e.message || ""));
function shareErrMsg(e) {
  if (e && e.code === "login") return "Entre na sua conta para criar links.";
  if ((e && e.code === "offline") || navigator.onLine === false) return "Sem internet agora — tente de novo quando conectar.";
  if (isMissing(e)) return "O compartilhamento ainda não foi ligado no servidor (falta rodar o código no Supabase).";
  if (e && /payload|too large|413/i.test(e.message || "")) return "Esta nota ficou grande demais para o link (imagens pesadas).";
  return "Não consegui criar o link agora. Tente de novo.";
}
async function shareInlineImg(src) {
  try {
    let data = src;
    if (/^anexo:/i.test(src)) { const name = decodeURIComponent(src.replace(/^anexo:\/\/img\//i, "")); data = await imageDataFor(name); }
    else if (/^blob:/i.test(src)) { const bl = await (await fetch(src)).blob(); data = await new Promise((r) => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.onerror = () => r(null); fr.readAsDataURL(bl); }); }
    if (/^https:/i.test(src) && data === src) return src;
    if (!/^data:image\//i.test(data || "")) return null;
    if (data.length < 450000) return data;
    const img = await mbLoadImg(data); if (!img) return null;
    const k = Math.min(1, 1400 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.84);
  } catch (e) { return null; }
}
async function shareHTML(html, n) {
  const box = inertDiv(html || "");
  for (const el of [...box.querySelectorAll(".mb-embed")]) {
    const b = n && n.boards && n.boards[el.getAttribute("data-board")];
    if (!b) { el.remove(); continue; }
    try { const c = await mbRenderCanvas(mbMigrate(b), 1400); const p = document.createElement("p"); const im = document.createElement("img"); im.className = "sh-board"; im.alt = b.title || "Moodboard"; im.src = c.toDataURL("image/jpeg", 0.88); p.appendChild(im); el.replaceWith(p); } catch (e) { el.remove(); }
  }
  box.querySelectorAll(".audio-block").forEach((a) => { const p = document.createElement("p"); p.className = "sh-audio"; p.textContent = "Gravação de áudio (só no app)"; a.replaceWith(p); });
  box.querySelectorAll("a.note-link").forEach((a) => a.replaceWith(document.createTextNode(a.textContent)));
  box.querySelectorAll("a.file-link").forEach((a) => { const s = document.createElement("span"); s.className = "sh-file"; s.textContent = a.textContent; a.replaceWith(s); });
  box.querySelectorAll("[contenteditable],[data-state],[data-ph]").forEach((x) => { x.removeAttribute("contenteditable"); x.removeAttribute("data-state"); x.removeAttribute("data-ph"); });
  for (const img of [...box.querySelectorAll("img")]) { img.classList.remove("selected"); const d = await shareInlineImg(img.getAttribute("src") || ""); if (d) img.setAttribute("src", d); else img.remove(); }
  return box.innerHTML;
}
async function shareSnapshot(n) {
  if (n.kind === "moodboard") {
    const b = mbMigrate(n.board), c = await mbRenderCanvas(b, 1400);
    const cols = [...palItems(b).sort((a, d) => (a.pi || 0) - (d.pi || 0)), ...b.items.filter((i) => i.type === "color" && !i.pal)].map((i) => (i.color || "").toLowerCase());
    return { kind: "moodboard", title: (n.title || "").trim(), img: c.toDataURL("image/jpeg", 0.88), w: c.width, h: c.height, colors: [...new Set(cols)], updated: n.updated || Date.now() };
  }
  return { kind: "note", title: (n.title || "").trim(), html: await shareHTML(n.html, n), updated: n.updated || Date.now() };
}
async function sharePublish(n) {
  if (!SB || !CLOUD.user) throw Object.assign(new Error("login"), { code: "login" });
  if (navigator.onLine === false) throw Object.assign(new Error("offline"), { code: "offline" });
  const data = await shareSnapshot(n);
  const { error } = await SB.from("shares").upsert({ id: n.share.id, user_id: CLOUD.user.id, note_id: n.id, data, created: n.share.created || Date.now(), updated: Date.now() }, { onConflict: "id" });
  if (error) throw error;
  SHARE_PUB.set(n.id, n.updated);
}
async function shareEnable(n) {
  if (n.share && n.share.id) { await sharePublish(n); return; }
  n.share = { id: newShareToken(), created: Date.now() };
  n.updated = Date.now();
  try { await sharePublish(n); } catch (e) { delete n.share; throw e; }
  markNote(n.id); refreshShareBtns(n);
}
async function shareDisable(n) {
  if (!n.share) return;
  if (SB && CLOUD.user) { const { error } = await SB.from("shares").delete().eq("id", n.share.id); if (error && !isMissing(error)) throw error; }
  delete n.share; n.updated = Date.now(); markNote(n.id); refreshShareBtns(n);
}
function shareRefreshSoon(id) {
  clearTimeout(SHARE_T.get(id));
  SHARE_T.set(id, setTimeout(async () => {
    SHARE_T.delete(id);
    const n = S.notes.get(id); if (!n || !n.share || !n.share.id || n.trashed || SHARE_PUB.get(id) === n.updated) return;
    try { await sharePublish(n); } catch (e) {}
  }, 2500));
}
function openExt(url) { if (WEB && /^mailto:/i.test(url)) location.href = url; else api.openLink(url); }
async function shareCopy(n) {
  const url = shareUrl(n.share.id);
  try { await navigator.clipboard.writeText(url); toast("Link copiado — quem abrir vê sempre a versão mais recente"); }
  catch (e) { shareModal(n.id); }
}
async function shareQuickLink(id) {
  const n = S.notes.get(id); if (!n) return;
  if (!SB || !CLOUD.user) { shareModal(id); return; }
  if (n.share && n.share.id) { shareCopy(n); return; }
  const btn = $("#shareSplit .share-link"); if (btn) btn.classList.add("busy");
  try { await shareEnable(n); await shareCopy(n); } catch (e) { toast(shareErrMsg(e)); }
  finally { if (btn) btn.classList.remove("busy"); }
}
function shareBodyHTML(n) {
  const logged = !!(SB && CLOUD.user), on = !!(n.share && n.share.id), url = on ? shareUrl(n.share.id) : "", board = n.kind === "moodboard";
  return `
    <div class="sh-title"><span class="sh-kind">${ic(board ? "board" : "notes")}</span><b>${esc(titleOf(n))}</b></div>
    <section class="sh-sec">
      <div class="sh-row"><div class="sh-ic">${ic("globe")}</div>
        <div class="sh-txt"><b>Link para visualizar</b><span>${on ? `Quem tiver o link vê ${board ? "o moodboard" : "a nota"} no navegador — só leitura e sempre na versão mais recente.` : `Crie um link para alguém ver ${board ? "este moodboard" : "esta nota"} no navegador, sem precisar de conta.`}</span></div>
        ${logged ? `<label class="sh-switch" title="${on ? "Desligar o link" : "Ligar o link"}"><input type="checkbox" id="shOn" ${on ? "checked" : ""}><span></span></label>` : ""}</div>
      ${logged ? "" : `<div class="sh-need">${ic("lock")}<span>Para criar links, entre na sua conta de sincronização.</span><button class="btn primary sm" data-sh="login">Entrar</button></div>`}
      ${on ? `<div class="sh-link"><input class="field" id="shUrl" value="${esc(url)}" readonly aria-label="Link"><button class="btn primary" data-sh="copy">${ic("copy")}Copiar</button></div>
        <div class="sh-send"><button class="sh-chip" data-sh="whats">${ic("chat")}WhatsApp</button><button class="sh-chip" data-sh="mail">${ic("mail")}E-mail</button>${navigator.share ? `<button class="sh-chip" data-sh="more">${ic("share")}Mais opções</button>` : ""}<button class="sh-chip" data-sh="open">${ic("open")}Ver como fica</button></div>
        <form class="sh-mail" id="shMail"><input class="field" type="email" id="shEmail" placeholder="Mandar por e-mail para…" autocomplete="email" inputmode="email"><button class="btn">${ic("mail")}Enviar</button></form>` : ""}
    </section>
    ${board ? `<section class="sh-sec"><div class="sh-row"><div class="sh-ic">${ic("image")}</div><div class="sh-txt"><b>Imagem do moodboard</b><span>Em alta qualidade, para mandar ou postar.</span></div></div>
      <div class="sh-send">${navigator.canShare && WEB ? `<button class="sh-chip" data-sh="imgshare">${ic("share")}Enviar imagem</button>` : ""}<button class="sh-chip" data-sh="imgcopy">${ic("copy")}Copiar imagem</button><button class="sh-chip" data-sh="imgsave">${ic("download")}Baixar imagem</button></div></section>` : ""}`;
}
function shareModal(id) {
  const n = S.notes.get(id); if (!n) return;
  if (mbActive() && BRD.editing) endTextEdit();
  const m = modal(`<div class="m-head"><div class="m-ic">${ic("share")}</div><h2>Compartilhar</h2><button class="ib" id="shX" aria-label="Fechar">${ic("x")}</button></div><div class="m-body sh-body" id="shBody"></div>`);
  m.querySelector(".modal").classList.add("share-modal");
  const body = $("#shBody", m);
  const paint = () => { body.innerHTML = shareBodyHTML(n); };
  paint();
  const msg = () => `Oi! Te mandei ${n.kind === "moodboard" ? "o moodboard" : "a nota"} “${titleOf(n)}”:\n\n${shareUrl(n.share.id)}\n\nÉ só abrir o link — não precisa instalar nada.`;
  m.addEventListener("change", async (e) => {
    if (e.target.id !== "shOn") return;
    const sw = e.target; sw.disabled = true; body.classList.add("busy");
    try {
      if (sw.checked) { await shareEnable(n); paint(); toast("Link criado"); setTimeout(() => $("#shUrl", m)?.select(), 60); }
      else { await shareDisable(n); paint(); toast("Link desligado — quem tinha o link não consegue mais abrir"); }
    } catch (err) { sw.checked = !sw.checked; toast(shareErrMsg(err)); }
    finally { sw.disabled = false; body.classList.remove("busy"); }
  });
  m.addEventListener("submit", (e) => {
    if (e.target.id !== "shMail") return; e.preventDefault();
    const to = $("#shEmail", m).value.trim();
    if (to && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) { $("#shEmail", m).classList.add("bad"); $("#shEmail", m).focus(); return; }
    openExt(`mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(titleOf(n) + " · ForeverNote")}&body=${encodeURIComponent(msg())}`);
  });
  m.addEventListener("click", async (e) => {
    if (e.target.closest("#shX")) return m.close();
    const b = e.target.closest("[data-sh]"); if (!b) return;
    const k = b.dataset.sh;
    if (k === "login") { m.close(); loginModal(); return; }
    if (k === "copy") { const inp = $("#shUrl", m); inp.select(); copyText(inp.value, "Link copiado"); return; }
    if (k === "whats") { openExt("https://wa.me/?text=" + encodeURIComponent(msg())); return; }
    if (k === "mail") { openExt(`mailto:?subject=${encodeURIComponent(titleOf(n) + " · ForeverNote")}&body=${encodeURIComponent(msg())}`); return; }
    if (k === "more") { try { await navigator.share({ title: titleOf(n), text: `${titleOf(n)} · ForeverNote`, url: shareUrl(n.share.id) }); } catch (err) {} return; }
    if (k === "open") { openExt(shareUrl(n.share.id)); return; }
    if (k === "imgsave") { mbExport(n.id); return; }
    if (k === "imgcopy") { mbCopyImage(n); return; }
    if (k === "imgshare") { mbShareImage(n); return; }
  });
}

/* ---------- dados do sistema sincronizados (modelos de moodboard, endereço da versão web) ---------- */
function applySysRow(r) {
  if (!r || !r.data || r.data.kind !== "sys" || (r.updated || 0) <= (S.prefs.sysUpd || 0)) return false;
  const d = r.data;
  S.prefs.boardTpls = Array.isArray(d.boardTpls) ? d.boardTpls : [];
  if (d.webBase) S.prefs.webBase = d.webBase;
  S.prefs.sysUpd = r.updated; savePrefs();
  return true;
}
async function sysPush() {
  S.prefs.sysUpd = Date.now(); savePrefs();
  if (!SB || !CLOUD.user) return;
  // deleted:true faz versões antigas do app ignorarem esta linha
  try { await SB.from("notes").upsert({ id: SYS_ID, user_id: CLOUD.user.id, data: { kind: "sys", boardTpls: S.prefs.boardTpls || [], webBase: S.prefs.webBase || "" }, updated: S.prefs.sysUpd, deleted: true }, { onConflict: "user_id,id" }); } catch (e) {}
}

/* =========================================================
   Moodboard dentro da nota: bloco no texto + editor em tela cheia
   ========================================================= */
function boardStaticHTML(board) {
  const b = mbMigrate(board), R = b.ratio || 1.25;
  const its = [...b.items].sort((a, c) => (a.z || 0) - (c.z || 0));
  return `<div class="mbe-canvas${b.hex ? " hexon" : ""}" style="aspect-ratio:${(1 / R).toFixed(4)};--R:${R};background:${esc(b.bg || "#faf6f4")};--hexc:${hexLabelColor(b.bg || "#fff")};--emptyc:${lum(b.bg || "#fff") > 0.55 ? "rgba(40,30,35,.4)" : "rgba(255,255,255,.55)"}">${its.map((it) => {
    const pos = `left:${it.x}%;top:${it.y}%;width:${it.w}%;z-index:${it.z || 0};`;
    if (it.type === "image") {
      const box = `${pos}height:${it.h}%;border-radius:${it.rad || 0}cqw`;
      if (!it.src) return `<div class="mbe-i e" style="${box}">${ic("image")}</div>`;
      if (!it.ia) return `<div class="mbe-i" style="${box}"><img class="cover" src="${esc(it.src)}" alt="" loading="lazy" decoding="async"></div>`;
      const c = cropBox(it, b);
      return `<div class="mbe-i" style="${box}"><img src="${esc(it.src)}" alt="" loading="lazy" decoding="async" style="left:${c.l}%;top:${c.t}%;width:${c.w}%;height:${c.h}%"></div>`;
    }
    if (it.type === "color") return `<div class="mbe-c" style="${pos}background:${esc(it.color || "#ccc")}"><span>${esc((it.color || "").toUpperCase())}</span></div>`;
    if (it.type === "text") return `<div class="mbe-t" style="${pos}color:${esc(it.color || "#20151a")};font-family:${boardFontCss(it.font).replace(/"/g, "'")};font-size:${it.size || 5}cqw;font-weight:${it.weight || 600};font-style:${it.italic ? "italic" : "normal"};text-transform:${it.caps ? "uppercase" : "none"};letter-spacing:${it.ls || 0}em;text-align:${it.align || "left"}">${esc(it.text || "")}</div>`;
    return "";
  }).join("")}</div>`;
}
/* desenha os blocos de moodboard da nota aberta (e cuida de colados/duplicados) */
function hydrateEmbeds(root, only) {
  const n = ED && S.notes.get(ED.id); if (!n || !root) return;
  const seen = new Set(); let changed = false;
  root.querySelectorAll(".mb-embed").forEach((el) => {
    let bid = el.getAttribute("data-board") || "";
    if (only && bid !== only) { seen.add(bid); return; }
    el.setAttribute("contenteditable", "false");
    let b = bid && n.boards && n.boards[bid];
    if (!b && bid) {
      // colado de outra nota (ou de um modelo): vira uma cópia desta nota
      for (const o of S.notes.values()) if (o !== n && o.boards && o.boards[bid]) { b = snap(mbMigrate(o.boards[bid])); n.boards = n.boards || {}; n.boards[bid] = b; changed = true; break; }
    }
    if (b && seen.has(bid)) { const nb = uid("bd_"); n.boards[nb] = snap(mbMigrate(b)); b = n.boards[nb]; bid = nb; el.setAttribute("data-board", nb); changed = true; }
    seen.add(bid);
    if (b && el._sig && el._sig === boardSig(b) && el.querySelector(".mbe-canvas")) return;
    if (!b) { el.innerHTML = `<div class="mbe-miss">${ic("board")}<span>Este moodboard não está mais disponível.</span><button class="mbe-btn" data-mbe="remove">${ic("trash")}Remover</button></div>`; return; }
    const ro = ED.doc.contentEditable !== "true", cnt = b.items.filter((i) => i.type === "image" && i.src).length;
    el.innerHTML = `<div class="mbe-view" title="${ro ? "" : "Clique para editar"}">${boardStaticHTML(b)}</div>
      <div class="mbe-bar"><span class="mbe-tag">${ic("board")}<b>${esc((b.title || "").trim() || "Moodboard")}</b>${cnt ? `<i>${plural(cnt, "foto", "fotos")}</i>` : ""}</span><span class="grow"></span>
        ${ro ? "" : `<button class="mbe-btn" data-mbe="edit">${ic("edit")}<span>Editar</span></button>`}<button class="mbe-btn ic" data-mbe="more" title="Mais opções" aria-label="Mais opções">${ic("more")}</button></div>`;
    el._sig = boardSig(b);
  });
  if (changed) { n.updated = Date.now(); markNote(n.id); }
}
function embedClick(el, t) {
  const n = ED && S.notes.get(ED.id); if (!n) return;
  const bid = el.getAttribute("data-board"), b = n.boards && n.boards[bid], ro = ED.doc.contentEditable !== "true";
  const btn = t.closest("[data-mbe]"), k = btn && btn.dataset.mbe;
  if (k === "remove") { removeEmbed(el); return; }
  if (!b) return;
  if (k === "more") {
    menu(btn, [
      ...(ro ? [] : [{ icon: "edit", label: "Editar moodboard", run: () => openBoardSheet(n.id, bid) }]),
      { icon: "download", label: "Baixar como imagem", run: () => exportBoardPNG(b, embedFileName(n, b)) },
      { icon: "board", label: "Copiar para a lista como moodboard", run: () => embedToList(n, b) },
      ...(ro ? [] : ["-", { icon: "trash", label: "Remover da nota", danger: true, run: () => removeEmbed(el) }])
    ], { right: true });
    return;
  }
  if (ro) { exportBoardPNG(b, embedFileName(n, b)); return; }
  openBoardSheet(n.id, bid);
}
function removeEmbed(el) {
  if (!ED || ED.doc.contentEditable !== "true") return;
  ED.doc.focus({ preventScroll: true });
  const r = document.createRange(); r.selectNode(el); const sl = getSelection(); sl.removeAllRanges(); sl.addRange(r);
  document.execCommand("delete");
  if (ED.doc.contains(el)) el.remove();
  ensureTrail(ED.doc); onDocChange();
  toast("Moodboard removido da nota — Ctrl+Z traz de volta");
}
function embedToList(n, b) {
  const now = Date.now();
  const c = { id: uid("nt_"), nb: n.nb && S.nbs.has(n.nb) ? n.nb : defaultNb(), kind: "moodboard", title: (b.title || "").trim() || titleOf(n) + " · moodboard", board: cloneBoardFresh(b), html: "", text: "Moodboard", tags: [], prio: 0, stage: "", reminder: null, reminderDone: false, fav: false, trashed: false, created: now, updated: now };
  delete c.board.title;
  S.notes.set(c.id, c); markNote(c.id); renderSidebar(); renderList();
  toast("Cópia criada na lista de notas", { label: "Abrir", run: () => openNote(c.id, { newTab: true }) });
}
function boardPickerForNote() {
  if (!ED || ED.doc.contentEditable !== "true") return;
  const nid = ED.id;
  moodboardPicker({ onPick: (board, o) => { if (ED && ED.id === nid) insertBoardEmbed(board, !o.copy); } });
}
function insertBoardEmbed(board, open) {
  if (!ED || ED.doc.contentEditable !== "true") return;
  const n = S.notes.get(ED.id); if (!n) return;
  const bid = uid("bd_");
  n.boards = n.boards || {}; n.boards[bid] = mbMigrate(board);
  ED.doc.focus({ preventScroll: true }); restoreSel();
  const sl = getSelection();
  if (!sl.rangeCount || !ED.doc.contains(sl.anchorNode)) { const r = document.createRange(); r.selectNodeContents(ED.doc); r.collapse(false); sl.removeAllRanges(); sl.addRange(r); }
  const inBlock = selEl()?.closest("li,h1,h2,h3,blockquote,pre,td,th,.callout");
  if (inBlock) { let top = inBlock; while (top.parentNode && top.parentNode !== ED.doc) top = top.parentNode; const r = document.createRange(); r.setStartAfter(top); r.collapse(true); sl.removeAllRanges(); sl.addRange(r); }
  const cb = selEl()?.closest("p,div,h1,h2,h3,blockquote,li");
  document.execCommand("insertHTML", false, `<div class="mb-embed" contenteditable="false" data-board="${bid}"></div><p id="fnNew"><br></p>`);
  if (cb && cb.tagName === "P" && cb.parentNode === ED.doc && !cb.textContent.trim() && !cb.querySelector("img,.mb-embed")) cb.remove();
  let el = ED.doc.querySelector(`.mb-embed[data-board="${bid}"]`);
  if (!el) { // o navegador não aceitou o bloco onde estava o cursor: coloca no fim
    el = document.createElement("div"); el.className = "mb-embed"; el.setAttribute("contenteditable", "false"); el.setAttribute("data-board", bid);
    ED.doc.appendChild(el); const p = document.createElement("p"); p.id = "fnNew"; p.innerHTML = "<br>"; ED.doc.appendChild(p);
  }
  hydrateEmbeds(ED.doc, bid);
  el.classList.add("mbe-born"); setTimeout(() => el.classList.remove("mbe-born"), 700);
  const np = $("#fnNew"); if (np) { np.removeAttribute("id"); caretAt(np); }
  onDocChange();
  if (open) setTimeout(() => openBoardSheet(n.id, bid), 260);
  else toast("Moodboard copiado para a nota");
}

/* folha em tela cheia */
function openBoardSheet(nid, bid) {
  const n = S.notes.get(nid); if (!n || !getBoard(n, bid)) return;
  closePop();
  if (ED && ED.id === nid) saveSel();
  let sh = $("#mbSheet"); if (sh) sh.remove();
  sh = document.createElement("div"); sh.id = "mbSheet"; sh.className = "mb-sheet"; sh.setAttribute("role", "dialog"); sh.setAttribute("aria-label", "Editar moodboard");
  sh.innerHTML = `<div class="mb-sheet-in" id="mbSheetIn" tabindex="-1"></div>`;
  const ae = document.activeElement; if (ae && ae !== document.body && ae.blur) ae.blur();
  document.body.appendChild(sh);
  if (BRD && BRD.ro) BRD.ro.disconnect();
  BRD = null;
  renderBoard(n, { host: $("#mbSheetIn"), bid });
  sh.addEventListener("click", (e) => { const b = e.target.closest("[data-mbs]"); if (!b) return; if (b.dataset.mbs === "close") closeBoardSheet(); else if (b.dataset.mbs === "export") mbExport(nid); });
  $("#mbSheetIn").focus({ preventScroll: true });
  requestAnimationFrame(() => requestAnimationFrame(() => sh.classList.add("show")));
  try { history.pushState({ fn: "mbsheet" }, ""); } catch (e) {}
}
function closeBoardSheet(fromPop) {
  const sh = $("#mbSheet");
  if (!sh) return;
  let nid = null, bid = null;
  if (BRD && BRD.bid) {
    if (BRD.editing) endTextEdit(); if (BRD.crop) endCrop(); if (BRD.pick) mbPickEnd();
    nid = BRD.id; bid = BRD.bid;
    clearTimeout(mbSoftT);
    const n = mbNote(); if (n && BRD.soft) mbSave(n);
    if (BRD.ro) BRD.ro.disconnect();
    BRD = null;
  }
  closePop();
  sh.id = ""; sh.classList.remove("show"); sh.classList.add("closing");
  setTimeout(() => sh.remove(), 280);
  if (!fromPop && history.state && history.state.fn === "mbsheet") { SHEET_POP_SKIP = true; history.back(); }
  if (ED && ED.id === nid) {
    hydrateEmbeds(ED.doc, bid);
    const el = ED.doc.querySelector(`.mb-embed[data-board="${bid}"]`);
    if (el) { el.classList.add("mbe-fresh"); setTimeout(() => el.classList.remove("mbe-fresh"), 900); }
  }
}

/* evitar piscadas: reaproveita imagens e blocos já desenhados quando a mesma nota é redesenhada */
const imgKey = (im) => im.getAttribute("data-anexo") || anexoName(im.getAttribute("src")) || im.getAttribute("src") || "";
function boardSig(b) {
  const its = (b && b.items) || [];
  return (b.bg || "") + "|" + (b.ratio || "") + "|" + (b.hex ? 1 : 0) + "|" + (b.title || "") + "|" + its.map((i) => [i.id, i.type, i.x, i.y, i.w, i.h, i.z, i.rad, i.color, i.text, i.size, i.font, i.weight, i.italic, i.caps, i.ls, i.align, i.fx, i.fy, i.zoom, i.ia, i.src ? i.src.length + i.src.slice(-24) : ""].join(",")).join(";");
}
function harvestNodes(doc) {
  const imgs = new Map(), embeds = new Map();
  doc.querySelectorAll("img").forEach((im) => { if (im.closest(".mb-embed") || im.classList.contains("img-wait") || !im.complete || !im.naturalWidth) return; const k = imgKey(im); if (!k) return; if (!imgs.has(k)) imgs.set(k, []); imgs.get(k).push(im); });
  doc.querySelectorAll(".mb-embed").forEach((e) => { const bid = e.getAttribute("data-board"); if (bid && e._sig) embeds.set(bid, e); });
  return { imgs, embeds };
}
function reuseNodes(doc, keep, n) {
  doc.querySelectorAll("img").forEach((im) => {
    if (im.closest(".mb-embed")) return;
    const list = keep.imgs.get(imgKey(im)); const old = list && list.shift(); if (!old) return;
    [...old.attributes].forEach((a) => { if (a.name !== "src" && a.name !== "data-anexo" && !im.hasAttribute(a.name)) old.removeAttribute(a.name); });
    [...im.attributes].forEach((a) => { if (a.name !== "src" && a.name !== "data-anexo") old.setAttribute(a.name, a.value); });
    old.classList.remove("selected", "img-wait", "img-miss");
    im.replaceWith(old);
  });
  doc.querySelectorAll(".mb-embed").forEach((e) => {
    const bid = e.getAttribute("data-board"), old = keep.embeds.get(bid), b = n.boards && n.boards[bid];
    if (old && b && old._sig === boardSig(b)) { keep.embeds.delete(bid); e.replaceWith(old); }
  });
}
/* sempre existe uma linha para escrever depois de imagens, moodboards, divisores e áudios */
function isTextBlock(el) {
  if (!el || el.nodeType !== 1) return false;
  if (el.matches(".mb-embed,.audio-block,hr,img,table,figure")) return false;
  if (el.matches("p,div") && !el.textContent.trim() && el.querySelector("img,video,.mb-embed")) return false;
  return true;
}
function ensureTrail(doc) {
  if (!doc || doc.contentEditable !== "true") return;
  const last = doc.lastElementChild;
  if (!last || isTextBlock(last)) return;
  const p = document.createElement("p"); p.innerHTML = "<br>"; doc.appendChild(p);
}

function caretAt(el, end) { const r = document.createRange(); r.selectNodeContents(el); r.collapse(!end); const sl = getSelection(); sl.removeAllRanges(); sl.addRange(r); saveSel(); }

/* =========================================================
   Imagens das notas na nuvem (Supabase Storage, privadas)
   PC: o arquivo fica na pasta de anexos e sobe uma vez; se faltar, o app baixa sozinho.
   Celular: a imagem fica guardada no aparelho (funciona offline) e sobe quando der.
   ========================================================= */
const IMG_BUCKET = "imagens";
const IMG_BLANK = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
const IMGS = { url: new Map(), wait: new Map(), busy: false, warned: false };
const anexoName = (src) => { const m = /^anexo:\/\/img\/([\w.-]+)$/i.exec(src || ""); return m ? m[1] : null; };
/* celular: troca o endereço local pelo marcador antes de a nota ir para a tela (o navegador não conhece anexo://) */
const webImgHTML = (h) => (WEB && h && h.includes("anexo://img/") ? h.replace(/(<img\b[^>]*?)\ssrc="anexo:\/\/img\/([\w.-]+)"/gi, (m, a, nm) => `${a} src="${IMG_BLANK}" data-anexo="${nm}"`) : h);
function dataUrlToBlob(d) {
  const m = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(d || ""); if (!m) return null;
  const bin = m[2] ? atob(m[3]) : decodeURIComponent(m[3]), u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return new Blob([u], { type: m[1] });
}
const blobToDataUrl = (b) => new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => res(null); fr.readAsDataURL(b); });

/* banco local do navegador (celular) */
let IDBP = null;
function idb() {
  if (!IDBP) IDBP = new Promise((res, rej) => {
    try { const r = indexedDB.open("fn-imgs", 1); r.onupgradeneeded = () => { const d = r.result; if (!d.objectStoreNames.contains("blobs")) d.createObjectStore("blobs"); if (!d.objectStoreNames.contains("pending")) d.createObjectStore("pending"); }; r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }
    catch (e) { rej(e); }
  });
  return IDBP;
}
async function idbDo(store, mode, fn) {
  try { const d = await idb(); return await new Promise((res) => { const tx = d.transaction(store, mode), q = fn(tx.objectStore(store)); tx.oncomplete = () => res(q ? q.result : undefined); tx.onerror = () => res(undefined); tx.onabort = () => res(undefined); }); }
  catch (e) { return undefined; }
}
const idbGet = (st, k) => idbDo(st, "readonly", (o) => o.get(k));
const idbPut = (st, k, v) => idbDo(st, "readwrite", (o) => o.put(v, k));
const idbDel = (st, k) => idbDo(st, "readwrite", (o) => o.delete(k));
const idbKeys = (st) => idbDo(st, "readonly", (o) => o.getAllKeys());

/* celular: guarda a imagem no aparelho e devolve o nome (a nota guarda anexo://img/nome, igual ao PC) */
async function webSaveImage(dataUrl) {
  const m = /^data:image\/(png|jpeg|jpg|gif|webp);base64,/i.exec(dataUrl || ""); if (!m) return dataUrl;
  const ext = m[1].toLowerCase() === "jpeg" ? "jpg" : m[1].toLowerCase();
  const name = Date.now().toString(36) + Math.random().toString(36).slice(2, 8) + "." + ext;
  const blob = dataUrlToBlob(dataUrl); if (!blob) return dataUrl;
  const ok = await idbPut("blobs", name, blob);
  const chk = await idbGet("blobs", name);
  if (!chk) return dataUrl; // aparelho sem armazenamento disponível: a imagem continua embutida na nota
  await idbPut("pending", name, 1);
  IMGS.url.set(name, URL.createObjectURL(blob));
  imgSyncSoon(800);
  return name;
}

/* encontra a imagem: memória → aparelho → nuvem */
async function resolveImg(name) {
  if (IMGS.url.has(name)) return IMGS.url.get(name);
  if (IMGS.wait.has(name)) return IMGS.wait.get(name);
  const p = (async () => {
    let blob = await idbGet("blobs", name);
    if (!blob && SB && CLOUD.user && navigator.onLine !== false) {
      try { const { data, error } = await SB.storage.from(IMG_BUCKET).download(CLOUD.user.id + "/" + name); if (!error && data && data.size) { blob = data; idbPut("blobs", name, blob); } } catch (e) {}
    }
    if (!blob) return null;
    const u = URL.createObjectURL(blob); IMGS.url.set(name, u); return u;
  })();
  IMGS.wait.set(name, p);
  const r = await p; IMGS.wait.delete(name);
  return r;
}
/* as imagens da nota/lista aparecem (no celular troca o endereço local pelo arquivo guardado) */
function hydrateImgs(root) {
  if (!root) return;
  root.querySelectorAll('img[src^="anexo://img/"], img[data-anexo]').forEach((img) => {
    const name = img.getAttribute("data-anexo") || anexoName(img.getAttribute("src")); if (!name) return;
    if (!WEB) {
      if (!img._fnErr) {
        img._fnErr = true; img._fnTries = 0;
        img.addEventListener("error", () => {
          if (img.src === IMG_BLANK) return;
          img.classList.add("img-miss");
          if (++img._fnTries > 6) return;
          setTimeout(() => { if (img.isConnected) { img.setAttribute("data-anexo", name); img.src = "anexo://img/" + name + "?r=" + Date.now(); } }, 8000 * img._fnTries);
        });
        img.addEventListener("load", () => img.classList.remove("img-miss"));
      }
      return;
    }
    img.setAttribute("data-anexo", name);
    const u = IMGS.url.get(name);
    if (u) { if (img.getAttribute("src") !== u) img.src = u; img.classList.remove("img-wait", "img-miss"); return; }
    if (!img.classList.contains("img-wait")) { img.src = IMG_BLANK; img.classList.add("img-wait"); }
    resolveImg(name).then((url) => {
      if (!img.isConnected) return;
      if (url) { img.src = url; img.classList.remove("img-wait", "img-miss"); }
      else { img.classList.remove("img-wait"); img.classList.add("img-miss"); }
    });
  });
}
function retryMissingImgs() {
  if (!WEB) return;
  const list = [...$$("img.img-miss[data-anexo]")]; if (!list.length) return;
  list.forEach((i) => i.classList.remove("img-miss"));
  hydrateImgs(document.body);
}
/* dado da imagem (para o link compartilhado) */
async function imageDataFor(name) {
  if (!WEB) return api.imageData ? api.imageData(name) : null;
  const u = await resolveImg(name); if (!u) return null;
  try { return await blobToDataUrl(await (await fetch(u)).blob()); } catch (e) { return null; }
}

/* envio para a nuvem: PC manda as imagens das notas (inclusive as antigas); celular manda as pendentes */
const imgDoneKey = (u) => "fn-img-up:" + u;
function imgDoneSet(u) { try { return new Set(JSON.parse(localStorage.getItem(imgDoneKey(u)) || "[]")); } catch (e) { return new Set(); } }
function imgDoneSave(u, set) { try { localStorage.setItem(imgDoneKey(u), JSON.stringify([...set])); } catch (e) {} }
function allAnexoNames() {
  const out = new Set(), add = (h) => { for (const m of String(h || "").matchAll(/anexo:\/\/img\/([\w.-]+)/g)) out.add(m[1]); };
  S.notes.forEach((n) => add(n.html));
  myTemplates().forEach((t) => add(t.html));
  return [...out];
}
let imgSyncT = 0;
function imgSyncSoon(ms = 1500) { clearTimeout(imgSyncT); imgSyncT = setTimeout(imgSync, ms); }
function imgUploadErr(err) {
  const m = ((err && (err.message || err.error)) || "") + " " + ((err && (err.statusCode || err.status)) || "");
  if (IMGS.warned) return;
  if (/bucket not found|not found|row-level security|violates|403|404|unauthorized/i.test(m)) {
    IMGS.warned = true;
    toast("Para as imagens aparecerem no celular, falta ligar o armazenamento no Supabase (um código rápido — me peça)");
  }
}
async function imgSync() {
  if (IMGS.busy || !SB || !CLOUD.user || navigator.onLine === false) return;
  IMGS.busy = true;
  const uid = CLOUD.user.id;
  try {
    const done = WEB ? null : imgDoneSet(uid);
    const names = WEB ? ((await idbKeys("pending")) || []) : allAnexoNames().filter((x) => !done.has(x));
    let n = 0;
    for (const name of names) {
      if (!CLOUD.user || CLOUD.user.id !== uid || navigator.onLine === false) break;
      let blob = null;
      if (WEB) blob = await idbGet("blobs", name);
      else { const d = await api.imageData(name); blob = d ? dataUrlToBlob(d) : null; }
      if (!blob) { if (WEB) await idbDel("pending", name); else done.add(name); continue; }
      const { error } = await SB.storage.from(IMG_BUCKET).upload(uid + "/" + name, blob, { contentType: blob.type || "image/jpeg", cacheControl: "31536000", upsert: false });
      const exists = error && /exist|duplicate|409/i.test(((error.message || error.error || "") + " " + (error.statusCode || "")));
      if (error && !exists) { imgUploadErr(error); break; }
      if (WEB) await idbDel("pending", name); else { done.add(name); if (++n % 5 === 0) imgDoneSave(uid, done); }
    }
    if (!WEB) imgDoneSave(uid, done);
  } catch (e) {}
  finally { IMGS.busy = false; }
}
/* PC: passa a chave da sessão para o app conseguir baixar imagens que vieram do celular */
function sendCloudCreds(session) {
  if (WEB || !api.cloudCreds) return;
  try { api.cloudCreds(session && session.access_token && session.user ? { url: SUPA_URL, key: SUPA_KEY, token: session.access_token, uid: session.user.id } : null); } catch (e) {}
}
setInterval(() => { if (!document.hidden && CLOUD.user) { imgSyncSoon(200); retryMissingImgs(); } }, 60000);

async function init() {
  const d = await api.load();
  S.dataDir = d.dataDir; S.platform = d.platform;
  if (d.platform === "win32") $("#app").classList.add("win");
  (d.notebooks || []).forEach((nb) => S.nbs.set(nb.id, nb));
  (d.notes || []).forEach((n) => { n.tags = n.tags || []; S.notes.set(n.id, n); });
  Object.assign(S.prefs, d.prefs || {});
  document.documentElement.style.setProperty("--zoom", S.prefs.zoom || 1);
  document.documentElement.classList.toggle("no-anim", S.prefs.anim === false);
  $("#app").classList.toggle("wide", !!S.prefs.wide);
  const ss = d.session || {};
  if (ss.sel) S.sel = ss.sel;
  if (ss.sort) S.sort = ss.sort;
  if (ss.nbSort) S.nbSort = ss.nbSort;
  if (ss.filter) S.filter = Object.assign(blankFilter(), ss.filter);
  S.closed = ss.closed || {}; S.scroll = ss.scroll || {};
  S.tabs = (ss.tabs || []).filter((id) => S.notes.has(id));
  S.active = S.notes.has(ss.active) ? ss.active : S.tabs[0] || null;
  if ((S.sel.type === "nb" && !S.nbs.has(S.sel.id))) S.sel = { type: "all" };

  if (d.firstRun && !S.nbs.size) {
    const nb = { id: uid("nb_"), name: "Primeiro Caderno", stack: "", created: Date.now() };
    S.nbs.set(nb.id, nb); markNotebooks();
    const w = welcomeNote(nb.id); S.notes.set(w.id, w); markNote(w.id);
    S.tabs = [w.id]; S.active = w.id;
  }
  if (S.active) pushHist(S.active);
  if (ss.expanded) { S.expanded = true; $("#app").classList.add("expanded"); }
  $("#app").classList.add("booting");
  renderSidebar(); renderList(true); renderTabs(); renderPane();
  applyMobile();
  if (WEB && "serviceWorker" in navigator) { try { navigator.serviceWorker.register("sw.js"); } catch (e) {} }
  await cloudInit(); maybeWelcome();
  setTimeout(() => $("#app").classList.remove("booting"), 1100);
  setSave("ok");
  checkReminders(); setInterval(checkReminders, 20000);
  /* aviso ao abrir logo após uma atualização (só no app de PC, não no navegador) */
  if (!WEB) {
    const curVer = appVer();
    if (!d.firstRun && S.prefs.lastVer !== curVer) setTimeout(() => toast("✨ Atualizado para a versão " + curVer), 1400);
    if (S.prefs.lastVer !== curVer) { S.prefs.lastVer = curVer; savePrefs(); }
  }
  setTimeout(() => cleanAttachments(864e5), 8000);
  setInterval(() => { updateStamp(false); if (!ED || document.activeElement?.id === "tagIn" || $(".suggest")) return; renderFoot(); }, 60000);
  if ("Notification" in window && Notification.permission === "default") try { Notification.requestPermission(); } catch (e) {}
}
init().catch((e) => { console.error(e); document.body.insertAdjacentHTML("beforeend", `<div class="toast-w"><div class="toast">Não foi possível abrir as notas: ${esc(e.message)}</div></div>`); });
})();
