// ===== 牌阵定义 =====
const SPREADS = {
  single: { name: "单张指引", desc: "一个问题，一张答案", positions: ["指引"] },
  three: { name: "时间之流", desc: "过去 · 现在 · 未来", positions: ["过去 Past", "现在 Present", "未来 Future"] },
  choice: { name: "二择一", desc: "现状 · 选择A · 选择B", positions: ["现状", "选择 A", "选择 B"] },
  five: { name: "五芒星", desc: "现状 · 阻碍 · 根源 · 建议 · 结果", positions: ["现状", "阻碍", "根源", "建议", "结果"] }
};
const QUICK_QUESTIONS = ["今天的运势怎么样？", "我的感情会如何发展？", "近期工作有什么需要注意？", "我该如何做出这个选择？"];

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const store = (k, v) => localStorage.setItem(k, JSON.stringify(v));

function toast(text) {
  const t = $("toast");
  t.textContent = text;
  t.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove("show"), 2000);
}

function show(screen) {
  document.querySelectorAll(".screen").forEach(s => s.classList.remove("active"));
  $(screen).classList.add("active");
  $("userbar").classList.toggle("hidden", ["screen-auth", "screen-landing"].includes(screen));
  window.scrollTo(0, 0);
}

// ===== 加密随机数 =====
function randomInt(max) { // [0, max)
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / max) * max; // 拒绝采样，消除取模偏差
  do { crypto.getRandomValues(buf); } while (buf[0] >= limit);
  return buf[0] % max;
}

// 模块 2：Fisher-Yates 洗牌（每轮只洗一次）
function shuffle(deck) {
  const cards = [...deck];
  for (let i = cards.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}

// 模块 4：正逆位（1 = 正位，0 = 逆位），选中后独立生成
const getOrientation = () => randomInt(2);

// ================= 账号系统（本地存储） =================
// tarot_users: { 昵称: { salt, hash, createdAt } }
let currentUser = null;

async function hashPassword(password, salt) {
  const data = new TextEncoder().encode(salt + ":" + password);
  if (crypto.subtle) {
    const buf = await crypto.subtle.digest("SHA-256", data);
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
  }
  // 兜底：非安全上下文下的简单哈希
  let h = 5381;
  for (const b of data) h = ((h << 5) + h + b) | 0;
  return "f" + (h >>> 0).toString(16);
}
const newSalt = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join("");

let authMode = "login";
function setAuthMode(mode) {
  authMode = mode;
  $("tab-login").classList.toggle("on", mode === "login");
  $("tab-register").classList.toggle("on", mode === "register");
  $("auth-pass2").classList.toggle("hidden", mode === "login");
  $("btn-auth").textContent = mode === "login" ? "登录" : "注册并登录";
  $("auth-msg").textContent = "";
}

async function submitAuth(e) {
  e.preventDefault();
  const nick = $("auth-nick").value.trim();
  const pass = $("auth-pass").value;
  const msg = t => ($("auth-msg").textContent = t);
  const users = load("tarot_users", {});

  if (!nick) return msg("请输入昵称");
  if (pass.length < 6) return msg("密码至少 6 位");

  if (authMode === "register") {
    if (users[nick]) return msg("该昵称已被注册");
    if (pass !== $("auth-pass2").value) return msg("两次输入的密码不一致");
    const salt = newSalt();
    users[nick] = { salt, hash: await hashPassword(pass, salt), createdAt: Date.now() };
    store("tarot_users", users);
    toast("注册成功，欢迎你 " + nick);
  } else {
    const u = users[nick];
    if (!u || (await hashPassword(pass, u.salt)) !== u.hash) return msg("昵称或密码错误");
  }
  localStorage.setItem("tarot_current_user", nick);
  $("auth-form").reset();
  enterApp(nick);
}

function enterApp(nick) {
  currentUser = nick;
  $("user-name").textContent = nick;
  session = load(sessionKey(), null);
  if (session?.stage === "reveal") renderReveal();
  else if (session?.stage === "select") { show("screen-select"); renderTable(false); }
  else goMenu();
}

function goMenu() {
  $("menu-greet").textContent = `欢迎回来，${currentUser}`;
  show("screen-menu");
}

function logout() {
  localStorage.removeItem("tarot_current_user");
  currentUser = null;
  session = null;
  setAuthMode("login");
  show("screen-landing");
}

// ================= 占卜会话（按账号固定） =================
let session = null; // { question, spread, shuffledDeck, selected, stage, savedId }
const sessionKey = () => "tarot_session_" + currentUser;
const historyKey = () => "tarot_history_" + currentUser;
const save = () => store(sessionKey(), session);
const clearSession = () => { localStorage.removeItem(sessionKey()); session = null; };

// ===== 页面 1：新建问题 =====
let chosenSpread = "three";
function goHome() {
  $("question").value = "";
  $("home-msg").textContent = "";
  show("screen-home");
}

function renderSpreads() {
  $("spread-list").innerHTML = Object.entries(SPREADS).map(([k, s]) => `
    <button class="spread ${k === chosenSpread ? "on" : ""}" data-k="${k}" id="spread-${k}">
      <span class="spread-count">${s.positions.length}</span>
      <strong>${s.name}</strong><small>${s.desc}</small>
    </button>`).join("");
  $("spread-list").querySelectorAll(".spread").forEach(b =>
    b.onclick = () => { chosenSpread = b.dataset.k; renderSpreads(); });
}

function renderQuick() {
  $("quick-q").innerHTML = QUICK_QUESTIONS.map(q => `<button class="chip">${q}</button>`).join("");
  $("quick-q").querySelectorAll(".chip").forEach(c => c.onclick = () => ($("question").value = c.textContent));
}

function startReading() {
  const question = $("question").value.trim();
  if (!question) { $("home-msg").textContent = "请先写下你想问的问题"; $("question").focus(); return; }
  session = {
    question,
    spread: chosenSpread,
    shuffledDeck: shuffle(TAROT_DECK.map(c => c.id)),
    selected: [],
    stage: "select",
    savedId: null
  };
  save();
  show("screen-select");
  renderTable(true);
}

// ===== 页面 2：78 张铺开选牌 =====
function renderTable(animate) {
  const need = SPREADS[session.spread].positions.length;
  const table = $("table");
  $("select-question").textContent = "「" + session.question + "」";
  table.innerHTML = "";
  table.classList.toggle("shuffling", !!animate);
  session.shuffledDeck.forEach((_, idx) => {
    const el = document.createElement("button");
    el.className = "back";
    el.id = `slot-card-${idx + 1}`;
    el.setAttribute("aria-label", `第 ${idx + 1} 张牌`);
    el.style.setProperty("--i", idx);
    if (session.selected.some(s => s.position === idx + 1)) el.classList.add("picked");
    el.onclick = () => pick(idx + 1, el);
    table.appendChild(el);
  });
  if (animate) setTimeout(() => table.classList.remove("shuffling"), 1400);
  updateSelectUI(need);
}

function pick(position, el) {
  const need = SPREADS[session.spread].positions.length;
  const existing = session.selected.findIndex(s => s.position === position);
  if (existing >= 0) {          // 再次点击取消选择
    session.selected.splice(existing, 1);
    el.classList.remove("picked");
  } else if (session.selected.length < need) {
    session.selected.push({ position, cardId: null, orientation: null, flipped: false });
    el.classList.add("picked");
  }
  save();
  updateSelectUI(need);
}

function updateSelectUI(need) {
  const names = SPREADS[session.spread].positions;
  const n = session.selected.length;
  $("select-hint").textContent = n < need ? `请凭直觉选择 ${need} 张牌（已选 ${n}）` : "选择完成，准备翻牌";
  $("slots").innerHTML = names.map((p, i) =>
    `<span class="slot ${session.selected[i] ? "filled" : ""}">${p.split(" ")[0]}</span>`).join("");
  $("btn-reveal").disabled = n !== need;
}

// 确认选牌：根据位置取牌 + 独立决定正逆位，结果固定保存
function confirmSelection() {
  session.selected = session.selected.map(s => ({
    ...s,
    cardId: session.shuffledDeck[s.position - 1],
    orientation: getOrientation()
  }));
  session.stage = "reveal";
  save();
  renderReveal();
}

// ===== 页面 3：翻牌展示 =====
function cardFace(card) {
  const big = card.arcana === "major";
  return `
    <div class="face-inner" style="--c:${card.color}">
      <div class="corner tl">${card.numeral}</div>
      <div class="corner br">${card.numeral}</div>
      <div class="emblem ${big ? "major" : ""}">${card.glyph}</div>
      <div class="face-name">${card.chineseName}</div>
      <div class="face-en">${card.name}</div>
    </div>`;
}

function cardsHTML(spread, selected, idPrefix) {
  const names = SPREADS[spread].positions;
  return selected.map((s, i) => {
    const card = TAROT_DECK[s.cardId];
    const up = s.orientation === 1;
    return `
      <div class="reveal-item" style="--d:${i}">
        <div class="pos-label">${names[i]}</div>
        <div class="flip ${s.flipped ? "flipped" : ""}" data-i="${i}" id="${idPrefix}-${i + 1}">
          <div class="flip-inner">
            <div class="side back-side"></div>
            <div class="side front-side ${up ? "" : "reversed"}">${cardFace(card)}</div>
          </div>
        </div>
        <div class="info ${s.flipped ? "show" : ""}">
          <div class="info-name">${card.chineseName}</div>
          <div class="info-en">${card.name}</div>
          <span class="badge ${up ? "up" : "rev"}">${up ? "正位 Upright" : "逆位 Reversed"}</span>
          <div class="info-pos">来自第 ${s.position} 张</div>
        </div>
      </div>`;
  }).join("");
}

function renderReveal() {
  show("screen-reveal");
  $("reveal-question").textContent = "「" + session.question + "」";
  $("result").innerHTML = cardsHTML(session.spread, session.selected, "reveal-card");
  $("result").querySelectorAll(".flip").forEach(f => f.onclick = () => {
    const i = +f.dataset.i;
    if (session.selected[i].flipped) return;
    session.selected[i].flipped = true;
    save();
    f.classList.add("flipped");
    f.parentElement.querySelector(".info").classList.add("show");
    updateRevealState();
  });
  updateRevealState();
}

function updateRevealState() {
  const all = session.selected.every(s => s.flipped);
  $("reveal-title").textContent = all ? "牌已揭示" : "点击牌面，依次翻开";
  $("btn-save").disabled = !all;
}

// ================= 历史记录 =================
function saveToHistory() {
  if (session.savedId) return;
  const list = load(historyKey(), []);
  const record = {
    id: Date.now().toString(36) + randomInt(1e6).toString(36),
    question: session.question,
    spread: session.spread,
    cards: session.selected.map(({ position, cardId, orientation }) => ({ position, cardId, orientation })),
    createdAt: Date.now()
  };
  list.unshift(record);
  store(historyKey(), list);
  clearSession();
  toast("已保存到历史记录");
  goMenu();
}

const fmtTime = t => new Date(t).toLocaleString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

let historyReturn = "screen-menu";
function openHistory() {
  const active = document.querySelector(".screen.active")?.id;
  if (active && !["screen-history", "screen-detail"].includes(active)) historyReturn = active;
  renderHistory();
  show("screen-history");
}

function renderHistory() {
  const list = load(historyKey(), []);
  $("history-count").textContent = list.length ? `共 ${list.length} 次占卜` : "";
  if (!list.length) {
    $("history-list").innerHTML = `<div class="empty">还没有任何记录<br><small>完成一次占卜并点击「保存到历史」吧</small></div>`;
    return;
  }
  $("history-list").innerHTML = list.map(r => `
    <button class="history-item glass" data-id="${r.id}" id="history-${r.id}">
      <div class="h-top"><span class="h-spread">${SPREADS[r.spread].name}</span><span class="h-time">${fmtTime(r.createdAt)}</span></div>
      <div class="h-q">${esc(r.question)}</div>
      <div class="h-cards">${r.cards.map(c => {
        const card = TAROT_DECK[c.cardId];
        return `<span class="mini ${c.orientation ? "" : "rev"}" style="--c:${card.color}"><i>${card.glyph}</i>${card.chineseName}${c.orientation ? "" : "·逆"}</span>`;
      }).join("")}</div>
    </button>`).join("");
  $("history-list").querySelectorAll(".history-item").forEach(b => b.onclick = () => openDetail(b.dataset.id));
}

let detailId = null;
function openDetail(id) {
  const r = load(historyKey(), []).find(x => x.id === id);
  if (!r) return;
  detailId = id;
  $("detail-question").textContent = "「" + r.question + "」";
  $("detail-meta").textContent = `${SPREADS[r.spread].name} · ${fmtTime(r.createdAt)}`;
  $("detail-result").innerHTML = cardsHTML(r.spread, r.cards.map(c => ({ ...c, flipped: true })), "detail-card");
  show("screen-detail");
}

function deleteDetail() {
  if (!confirm("确定删除这条占卜记录吗？")) return;
  store(historyKey(), load(historyKey(), []).filter(x => x.id !== detailId));
  if (session?.savedId === detailId) { session.savedId = null; save(); }
  toast("已删除");
  openHistory();
}

// ===== 事件绑定 =====
$("tab-login").onclick = () => setAuthMode("login");
$("tab-register").onclick = () => setAuthMode("register");
$("auth-form").onsubmit = submitAuth;
$("btn-logout").onclick = logout;
$("btn-history").onclick = openHistory;
$("btn-history-back").onclick = goHome;
$("btn-history-top-back").onclick = goHome;
$("btn-settings-back").onclick = goHome;
$("btn-user").onclick = openSettings;

// ================= 设置 =================
function openSettings() {
  const u = load("tarot_users", {})[currentUser];
  $("set-nick").textContent = currentUser;
  $("set-created").textContent = u?.createdAt ? fmtTime(u.createdAt) : "—";
  $("set-count").textContent = load(historyKey(), []).length + " 次";
  $("pwd-form").reset();
  $("pwd-msg").textContent = "";
  show("screen-settings");
}

$("pwd-form").onsubmit = async e => {
  e.preventDefault();
  const msg = t => ($("pwd-msg").textContent = t);
  const users = load("tarot_users", {});
  const u = users[currentUser];
  if ((await hashPassword($("pwd-old").value, u.salt)) !== u.hash) return msg("当前密码错误");
  const p = $("pwd-new").value;
  if (p.length < 6) return msg("新密码至少 6 位");
  if (p !== $("pwd-new2").value) return msg("两次输入的新密码不一致");
  u.salt = newSalt();
  u.hash = await hashPassword(p, u.salt);
  store("tarot_users", users);
  $("pwd-form").reset();
  msg("");
  toast("密码已修改");
};

$("btn-clear-history").onclick = () => {
  if (!confirm("确定清空全部历史记录吗？此操作无法恢复。")) return;
  localStorage.removeItem(historyKey());
  $("set-count").textContent = "0 次";
  toast("历史记录已清空");
};

$("btn-delete-account").onclick = () => {
  if (!confirm(`确定注销账号「${currentUser}」吗？所有历史记录将被删除且无法恢复。`)) return;
  const users = load("tarot_users", {});
  delete users[currentUser];
  store("tarot_users", users);
  localStorage.removeItem(historyKey());
  localStorage.removeItem(sessionKey());
  toast("账号已注销");
  logout();
};
$("btn-detail-back").onclick = openHistory;
$("btn-detail-del").onclick = deleteDetail;

$("btn-start").onclick = startReading;
$("btn-reveal").onclick = confirmSelection;
$("btn-save").onclick = saveToHistory;
$("btn-back").onclick = () => { clearSession(); goMenu(); };

$("btn-enter").onclick = () => {
  const remembered = localStorage.getItem("tarot_current_user");
  if (remembered && load("tarot_users", {})[remembered]) enterApp(remembered);
  else show("screen-auth");
};
$("menu-new").onclick = goHome;
$("menu-history").onclick = openHistory;

// ===== 启动 =====
renderSpreads();
renderQuick();
show("screen-landing");
