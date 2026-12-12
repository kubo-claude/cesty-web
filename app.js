// Cesty: appka. Bez knihoven a bez serveru. Plán je zašifrovaný (data.bin), klíč
// zabalený heslem (key.json). Texty z dat jen přes textContent (C6), žádné innerHTML.
import { unlockKeyFile, decryptData } from "./crypto.js";
import { makeIcs } from "./ics.js";

// Proti vložení do cizí stránky (GitHub Pages neumí frame-ancestors)
if (window.top !== window.self) {
  document.documentElement.replaceChildren();
  throw new Error("framed");
}

const VERSION = "2.0.0";
const KEY_DAYS = 30;
const LS = "cesty:";
const AIRPORTS = { BER: "Berlín", LIS: "Lisabon", FAO: "Faro", BGY: "Bergamo", PRG: "Praha", VIE: "Vídeň", MUC: "Mnichov" };
const DOW = ["Ne", "Po", "Út", "St", "Čt", "Pá", "So"];
const DOW_LONG = ["neděle", "pondělí", "úterý", "středa", "čtvrtek", "pátek", "sobota"];
const MONTHS = ["ledna", "února", "března", "dubna", "května", "června", "července", "srpna", "září", "října", "listopadu", "prosince"];

const state = {
  trip: null,
  checked: {},
  built: null,
  key: null,
  until: 0,
  day: null,
  tab: "plan",
};

// ---------- pomocníci DOM (jen createElement + textContent) ----------
const $ = (id) => document.getElementById(id);
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined && text !== null) e.textContent = String(text);
  return e;
}
const SVG_NS = "http://www.w3.org/2000/svg";
const ICONS = {
  flight: ["M10.5 13.5 3 11l1.5-1.5 7.5 1L16.5 6a1.8 1.8 0 0 1 2.5 2.5L14.5 13l1 7.5L14 22l-2.5-7.5", "M7 17l-3 1 1-3"],
  hotel: ["M3 20V5", "M3 14h18v6", "M21 14v-2a3 3 0 0 0-3-3h-7v5", "M7 11.5a1.5 1.5 0 1 0 0-.01"],
  car: ["M5 16h14", "M5 16v2.5M19 16v2.5", "M4 16l1.6-5.2A2 2 0 0 1 7.5 9.4h9a2 2 0 0 1 1.9 1.4L20 16", "M7.5 13h.01M16.5 13h.01"],
  event: ["M12 7v5l3 2", "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z"],
  race: ["M5 21V4", "M5 4h13l-2 4 2 4H5"],
  food: ["M7 3v8a2 2 0 0 0 2 2v8", "M11 3v8a2 2 0 0 1-2 2", "M17 21V3c-2 1-3 4-3 7h3"],
  note: ["M6 4h12v16H6z", "M9 9h6M9 13h6"],
  pin: ["M12 21s-6-5.5-6-11a6 6 0 0 1 12 0c0 5.5-6 11-6 11z", "M12 10h.01"],
  plane: null,
  check: ["m5 12.5 4.2 4.2L19 7"],
};
function icon(name) {
  const s = document.createElementNS(SVG_NS, "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("aria-hidden", "true");
  for (const d of ICONS[name] || []) {
    const p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("d", d);
    s.appendChild(p);
  }
  return s;
}
function planeSolid() {
  const s = document.createElementNS(SVG_NS, "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(SVG_NS, "path");
  p.setAttribute("d", "M21 15.5v-2l-8-5V3.8a1.5 1.5 0 0 0-3 0V8.5l-8 5v2l8-2.5v5.2l-2 1.5V21l3.5-1 3.5 1v-1.3l-2-1.5V13z");
  p.setAttribute("transform", "rotate(90 12 12)");
  s.appendChild(p);
  return s;
}

// C6: odkaz do Map jen takhle, nikdy odkaz převzatý z dat.
function mapsUrl(q) {
  return "https://maps.apple.com/?q=" + encodeURIComponent(q);
}

function parseDate(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
}
function todayIso() {
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
}
function fmtRange(a, b) {
  const A = parseDate(a), B = parseDate(b);
  if (A.getMonth() === B.getMonth()) return `${A.getDate()}.–${B.getDate()}. ${MONTHS[B.getMonth()]} ${B.getFullYear()}`;
  return `${A.getDate()}. ${MONTHS[A.getMonth()]} – ${B.getDate()}. ${MONTHS[B.getMonth()]} ${B.getFullYear()}`;
}
function fmtDayLong(iso) {
  const d = parseDate(iso);
  return `${DOW_LONG[d.getDay()]} ${d.getDate()}. ${MONTHS[d.getMonth()]}`;
}


// ---------- úložiště v telefonu ----------
// localStorage: jen odškrtnutí checklistu (id položek), žádná data cest.
const store = {
  get(k, def = null) {
    try {
      const v = localStorage.getItem(LS + k);
      return v === null ? def : JSON.parse(v);
    } catch {
      return def;
    }
  },
  set(k, v) {
    try { localStorage.setItem(LS + k, JSON.stringify(v)); } catch {}
  },
};

// IndexedDB: neexportovatelný datový klíč (CryptoKey) + do kdy platí.
const DB = "cesty";
function idb(mode, fn) {
  return new Promise((res, rej) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore("kv");
    open.onerror = () => rej(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction("kv", mode);
      const req = fn(tx.objectStore("kv"));
      tx.oncomplete = () => { db.close(); res(req && req.result); };
      tx.onerror = tx.onabort = () => { db.close(); rej(tx.error); };
    };
  });
}
const keyStore = {
  async get() {
    try {
      const v = await idb("readonly", (s) => s.get("key"));
      if (!v || !(v.key instanceof CryptoKey) || !(v.until > Date.now())) {
        if (v) await keyStore.clear();
        return null;
      }
      return v;
    } catch {
      return null;
    }
  },
  put(key) {
    return idb("readwrite", (s) => s.put({ key, at: Date.now(), until: Date.now() + KEY_DAYS * 864e5 }, "key"));
  },
  clear() {
    return idb("readwrite", (s) => s.delete("key")).catch(() => {});
  },
};

// ---------- odemknutí ----------
function showLock(msg = "") {
  state.key = null;
  state.trip = null;
  state.built = null;
  // Po zamčení nesmí v appce zůstat nic z plánu (ani titulek v přepínači aplikací)
  state.until = 0;
  document.title = "Cesty";
  $("navbar-title").textContent = "Cesty";
  for (const id of ["day", "days", "checklist", "trip-title", "trip-dates", "trip-sub"]) $(id).replaceChildren();
  document.body.classList.add("locked");
  $("lock").hidden = false;
  $("main").hidden = true;
  $("tabbar").hidden = true;
  $("navbar").hidden = true;
  hideBanner();
  $("lock-msg").textContent = msg;
  $("lock-pass").value = "";
  $("lock-btn").disabled = false;
  $("lock-btn").textContent = "Odemknout";
}
function showApp() {
  document.body.classList.remove("locked");
  $("lock").hidden = true;
  $("main").hidden = false;
  $("tabbar").hidden = false;
  $("navbar").hidden = false;
}

async function fetchBytes(name) {
  const r = await fetch("./" + name, { cache: "no-cache" });
  if (!r.ok) throw new Error(name + " " + r.status);
  return r;
}

async function unlock(ev) {
  ev.preventDefault();
  const pass = $("lock-pass").value;
  if (!pass) return;
  $("lock-btn").disabled = true;
  $("lock-btn").textContent = "Odemykám…";
  $("lock-msg").textContent = "";
  try {
    const kf = await (await fetchBytes("key.json")).json();
    const key = await unlockKeyFile(pass, kf);
    if (!key) {
      $("lock-msg").textContent = "Špatné heslo.";
      $("lock-pass").select();
      return;
    }
    await keyStore.put(key);
    state.key = key;
    state.until = Date.now() + KEY_DAYS * 864e5;
    $("lock-pass").value = "";
    showApp();
    await load();
  } catch {
    $("lock-msg").textContent = "Nepodařilo se načíst. Zkus to znovu s internetem.";
  } finally {
    $("lock-btn").disabled = false;
    $("lock-btn").textContent = "Odemknout";
  }
}

async function lockNow() {
  await keyStore.clear();
  showLock();
  toast("Zamčeno");
}

// ---------- načtení dat (síť, offline z mezipaměti service workeru) ----------
function pickTrip(list) {
  if (!list || list.length === 0) return null;
  const t = todayIso();
  return list.find((x) => x.start <= t && t <= x.end) || list.find((x) => x.start >= t) || list[list.length - 1];
}

let loading = false;
async function load() {
  if (loading) return;
  loading = true;
  try {
    // 30 dní platí i pro appku, která běží pořád (iPhone ji drží v paměti)
    if (state.key && !(state.until > Date.now())) {
      await keyStore.clear();
      return showLock();
    }
    if (!state.key) {
      const k = await keyStore.get();
      if (!k) return showLock();
      state.key = k.key;
      state.until = k.until;
    }
    showApp();
    // Offline mezipaměť až s klíčem (po „Smazat z telefonu“ nic znovu neuloží)
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch(() => {});
    let bytes;
    try {
      bytes = new Uint8Array(await (await fetchBytes("data.bin")).arrayBuffer());
    } catch {
      if (!state.trip) showEmpty("Plán se nepodařilo načíst. Zkus to znovu s internetem.");
      else showBanner("Offline. Ukazuju poslední plán.");
      return;
    }
    const data = await decryptData(bytes, state.key);
    if (!data) {
      // Klíč se vyměnil (nové heslo) → znovu odemknout
      await keyStore.clear();
      return showLock("Heslo se změnilo. Zadej nové heslo.");
    }
    state.built = data.built || null;
    const trip = pickTrip(data.trips);
    if (!trip) {
      state.trip = null;
      showEmpty("Zatím tu není žádná cesta.");
      return;
    }
    const changed = JSON.stringify(trip) !== JSON.stringify(state.trip);
    state.trip = trip;
    state.checked = store.get("state:" + trip.id, {});
    if (changed) render();
    else renderChecklist();
    hideBanner();
  } finally {
    loading = false;
    renderSettings();
  }
}

// ---------- checklist: jen v telefonu ----------
function toggleCheck(id) {
  const t = state.trip;
  if (state.checked[id]) delete state.checked[id];
  else state.checked[id] = true;
  store.set("state:" + t.id, state.checked);
  updateProgress();
  if (navigator.vibrate) navigator.vibrate(8);
}

// ---------- vykreslení ----------
function render() {
  const t = state.trip;
  if (!t) return;
  $("trip-title").textContent = t.title;
  $("trip-dates").textContent = fmtRange(t.start, t.end);
  $("trip-sub").textContent = t.subtitle || "";
  document.title = t.title + " · Cesty";
  if (!state.day || !t.days.some((d) => d.date === state.day)) {
    const today = todayIso();
    state.day = (t.days.find((d) => d.date === today) || t.days.find((d) => d.date > today) || t.days[0]).date;
  }
  renderDays();
  renderDay();
  renderChecklist();
  updateNavTitle();
}

function renderDays() {
  const nav = $("days");
  nav.replaceChildren();
  const today = todayIso();
  for (const d of state.trip.days) {
    const b = el("button", "day-chip");
    b.type = "button";
    b.dataset.date = d.date;
    const dt = parseDate(d.date);
    b.append(el("span", "dow", DOW[dt.getDay()]), el("span", "num", dt.getDate()), el("span", "dot"));
    if (d.date === today) b.classList.add("today");
    if (d.date === state.day) b.setAttribute("aria-current", "date");
    b.setAttribute("aria-label", fmtDayLong(d.date) + ", " + d.title);
    b.addEventListener("click", () => selectDay(d.date));
    nav.appendChild(b);
  }
  const cur = nav.querySelector('[aria-current="date"]');
  if (cur) requestAnimationFrame(() => cur.scrollIntoView({ inline: "center", block: "nearest", behavior: "instant" }));
}

function selectDay(date) {
  if (date === state.day) return;
  const go = () => {
    state.day = date;
    for (const c of $("days").children) {
      if (c.dataset.date === date) c.setAttribute("aria-current", "date");
      else c.removeAttribute("aria-current");
    }
    renderDay();
  };
  if (document.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches) document.startViewTransition(go);
  else go();
  $("days").querySelector(`[data-date="${date}"]`)?.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
}

function renderDay() {
  const box = $("day");
  box.replaceChildren();
  const d = state.trip.days.find((x) => x.date === state.day);
  if (!d) return;
  const head = el("div", "day-head");
  head.append(el("div", "day-date", fmtDayLong(d.date)), el("h2", "day-title", d.title));
  if (d.place) head.append(el("p", "day-place", d.place));
  box.appendChild(head);
  const tl = el("div", "timeline");
  d.items.forEach((it, i) => tl.appendChild(renderItem(it, i)));
  box.appendChild(tl);
  if (d.date === state.trip.days[state.trip.days.length - 1].date && state.trip.notes?.length) {
    const g = el("div", "trip-notes");
    g.append(el("h2", "group-title", "Poznámky"));
    const grp = el("div", "group");
    for (const n of state.trip.notes) {
      const r = el("div", "row");
      r.append(el("span", "row-title", n)); // odkazy z dat se nekliknou (C6)
      grp.appendChild(r);
    }
    g.appendChild(grp);
    box.appendChild(g);
  }
}

function renderItem(it, i) {
  const c = el("article", "card");
  c.style.setProperty("--i", i);
  if (it.important) c.classList.add("important");

  const time = el("div", "card-time");
  if (it.time) {
    const isWord = !/^\d/.test(it.time);
    time.appendChild(el("span", "t" + (isWord ? " word" : ""), it.time));
    if (it.end) time.appendChild(el("span", "t2", it.end));
  }
  c.appendChild(time);

  const body = el("div", "card-body");
  const top = el("div", "card-top");
  const k = el("span", "kind kind-" + it.kind);
  k.appendChild(icon(it.kind));
  top.append(k, el("span", "card-title", it.title));
  body.appendChild(top);
  if (it.detail) body.appendChild(el("div", "card-detail", it.detail));

  if (it.kind === "flight" && it.route) {
    const r = el("div", "route");
    const a = el("div", "ap", it.route[0]);
    a.appendChild(el("small", null, (AIRPORTS[it.route[0]] || "") + (it.time ? " · " + it.time : "")));
    const line = el("div", "line");
    line.appendChild(planeSolid());
    const b = el("div", "ap", it.route[1]);
    b.appendChild(el("small", null, (AIRPORTS[it.route[1]] || "") + (it.end ? " · " + it.end : "")));
    r.append(a, line, b);
    body.appendChild(r);
  }
  if (it.address) body.appendChild(el("div", "address", it.address));

  if (it.notes?.length) {
    const ul = el("ul", "card-notes");
    for (const n of it.notes) ul.appendChild(el("li", null, n));
    body.appendChild(ul);
  }

  const chips = el("div", "chips");
  if (it.code) chips.appendChild(copyChip("Rezervace", it.code));
  if (it.seat) chips.appendChild(copyChip("Sedadlo", it.seat));
  if (it.map) {
    const a = el("a", "chip map");
    a.href = mapsUrl(it.map);
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.append(icon("pin"), el("span", null, "Mapy"));
    chips.appendChild(a);
  }
  if (chips.childElementCount) body.appendChild(chips);
  if (it.warn) body.appendChild(el("div", "warn", it.warn));

  c.appendChild(body);
  return c;
}

function copyChip(label, value) {
  const b = el("button", "chip");
  b.type = "button";
  b.append(el("span", "lbl", label), el("span", "val", value));
  b.setAttribute("aria-label", `${label} ${value}, zkopírovat`);
  b.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(value);
      b.classList.add("copied");
      toast("Zkopírováno");
      setTimeout(() => b.classList.remove("copied"), 1200);
    } catch {
      toast(value);
    }
  });
  return b;
}

function renderChecklist() {
  const box = $("checklist");
  box.replaceChildren();
  const t = state.trip;
  if (!t || !t.checklist?.length) {
    box.appendChild(el("p", "empty", "Žádný checklist."));
    updateProgress();
    return;
  }
  for (const g of t.checklist) {
    box.appendChild(el("h2", "group-title", g.group));
    const grp = el("div", "group");
    for (const it of g.items) {
      const r = el("button", "row check-row");
      r.type = "button";
      r.setAttribute("role", "checkbox");
      r.setAttribute("aria-checked", state.checked[it.id] ? "true" : "false");
      r.dataset.id = it.id;
      const circle = el("span", "check");
      circle.appendChild(icon("check"));
      r.append(circle, el("span", "row-title", it.text));
      r.addEventListener("click", () => {
        toggleCheck(it.id);
        r.setAttribute("aria-checked", state.checked[it.id] ? "true" : "false");
      });
      grp.appendChild(r);
    }
    box.appendChild(grp);
  }
  updateProgress();
}

function updateProgress() {
  const t = state.trip;
  const all = t?.checklist ? t.checklist.flatMap((g) => g.items.map((i) => i.id)) : [];
  const done = all.filter((id) => state.checked[id]).length;
  $("check-progress-text").textContent = all.length ? `Hotovo ${done} z ${all.length}` : "";
  $("check-bar").style.width = all.length ? (100 * done) / all.length + "%" : "0";
}

function showEmpty(msg) {
  $("day").replaceChildren(el("p", "empty", msg));
}

// ---------- záložky ----------
function selectTab(tab) {
  if (tab === state.tab) return;
  const go = () => {
    state.tab = tab;
    for (const v of document.querySelectorAll(".view")) v.hidden = v.dataset.view !== tab;
    for (const b of document.querySelectorAll(".tab")) {
      if (b.dataset.tab === tab) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    }
    window.scrollTo(0, 0);
    if (tab === "settings") renderSettings();
    updateNavTitle();
  };
  if (document.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches) document.startViewTransition(go);
  else go();
}

function updateNavTitle() {
  const titles = { plan: state.trip?.title || "Cesty", check: "Checklist", settings: "Nastavení" };
  $("navbar-title").textContent = titles[state.tab];
}


// ---------- banner, toast ----------
function showBanner(text) {
  $("banner-text").textContent = text;
  $("banner").hidden = false;
}
function hideBanner() {
  $("banner").hidden = true;
}
let toastTimer;
function toast(text) {
  const t = $("toast");
  t.textContent = text;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 1800);
}

// ---------- nastavení: kalendář, offline, zamknout, smazat ----------
function fmtStamp(iso) {
  return new Date(iso).toLocaleString("cs-CZ", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
}

async function renderSettings() {
  $("version").textContent = "Cesty " + VERSION;
  $("sync-status").textContent = state.built ? "Verze z " + fmtStamp(state.built) + " · funguje i offline" : "–";
  const n = state.trip?.reminders?.length || 0;
  $("ics-status").textContent = n ? `${n} ${n === 1 ? "připomínka" : n < 5 ? "připomínky" : "připomínek"}` : "Žádné připomínky";
  $("ics-btn").disabled = !n;
  const k = await keyStore.get();
  $("lock-foot").textContent = (k ? `Odemčeno do ${fmtStamp(new Date(k.until).toISOString())}, pak bude potřeba heslo. ` : "") +
    "Smazat odstraní klíč, uložený plán a odškrtnutí z tohoto telefonu.";
}

function addToCalendar() {
  const t = state.trip;
  if (!t?.reminders?.length) return;
  const blob = new Blob([makeIcs(t)], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = el("a");
  a.href = url;
  a.download = "cesty-" + t.id + ".ics";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  toast("Otevři soubor a dej Přidat vše");
}

async function wipePhone() {
  if (!confirm("Smazat klíč, uložený plán a odškrtnutí z tohoto telefonu? Příště bude potřeba heslo.")) return;
  await keyStore.clear();
  try { indexedDB.deleteDatabase(DB); } catch {}
  try { localStorage.clear(); } catch {}
  try { sessionStorage.clear(); } catch {}
  if (window.caches) for (const k of await caches.keys()) await caches.delete(k);
  if ("serviceWorker" in navigator) for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
  state.trip = null;
  location.replace("./");
}

// ---------- start ----------
function init() {
  for (const b of document.querySelectorAll(".tab")) b.addEventListener("click", () => selectTab(b.dataset.tab));
  $("lock-form").addEventListener("submit", unlock);
  $("ics-btn").addEventListener("click", addToCalendar);
  $("lock-now-btn").addEventListener("click", lockNow);
  $("wipe-btn").addEventListener("click", wipePhone);
  const nav = $("navbar");
  const onScroll = () => nav.classList.toggle("show", window.scrollY > 70);
  addEventListener("scroll", onScroll, { passive: true });
  onScroll();
  addEventListener("online", () => load());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && state.key) load();
  });
  load();
}
init();
