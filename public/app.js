/* 海外留学费用管家 - PWA 前端逻辑 (零依赖, 原生JS) */
'use strict';

// ============ 常量 ============
const CURRENCIES = ['CNY', 'USD', 'EUR', 'GBP', 'AUD', 'CAD', 'JPY'];
const CUR_LABEL = { CNY: '人民币', USD: '美元', EUR: '欧元', GBP: '英镑', AUD: '澳元', CAD: '加元', JPY: '日元' };
const SYM = { CNY: '¥', USD: '$', EUR: '€', GBP: '£', AUD: 'A$', CAD: 'C$', JPY: '¥' };
const CAT_ICON = { '学费相关': '🎓', '住宿相关': '🏠', '生活消费': '🛒', '学习支出': '📚', '社交娱乐': '🎉', '其他费用': '📦' };
const PIE_COLORS = ['#2f6df6', '#27ae60', '#f4b400', '#e53935', '#9b59b6', '#16a3a3', '#ff8a65', '#607d8b', '#7e57c2', '#26c6da'];

// ============ 状态 ============
const S = {
  family: null, memberId: null,
  display: localStorage.getItem('se_display') || 'CNY',
  pin: localStorage.getItem('se_pin') || null,
  biometric: localStorage.getItem('se_biometric') || null,
  backendUrl: (localStorage.getItem('se_backend') || '').replace(/\/+$/, ''), // 同步服务(后端)地址，留空=同源
  rates: null
};

// ============ 工具 ============
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n, cur) => (SYM[cur] || '') + Number(n || 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function convert(amount, from, to) {
  const r = S.rates || {};
  const f = r[from], t = r[to];
  if (!f || !t) return amount;
  const cny = Number(amount) * f;
  return cny / t;
}
// 以展示币种显示金额，并返回双币副文本
function money(amount, cur) {
  const main = convert(amount, cur, S.display);
  let alt = '';
  if (cur !== S.display) alt = convert(amount, cur, cur); // 原币
  return { main: fmt(main, S.display), alt: cur === S.display ? '' : `${SYM[cur] || ''}${Number(amount).toLocaleString('zh-CN', { maximumFractionDigits: 2 })}` };
}

async function api(path, opts = {}) {
  const base = S.backendUrl || '';
  const url = base + path;
  let res;
  try {
    res = await fetch(url, {
      method: opts.method || 'GET',
      headers: opts.body ? { 'Content-Type': 'application/json' } : undefined,
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });
  } catch (e) {
    throw new Error('同步服务不可达，请在「我的 → 同步服务地址」中填写正确的后端地址');
  }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || '请求失败');
  return j;
}
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add('hidden'), 1800);
}
function showSyncBanner(msg) {
  const b = $('#sync-banner'); if (!b) return;
  b.textContent = msg; b.classList.remove('hidden');
}
function hideSyncBanner() { const b = $('#sync-banner'); if (b) b.classList.add('hidden'); }
function openModal(html, center) {
  const m = $('#modal'); $('#modal-box').innerHTML = html;
  m.classList.toggle('center', !!center); m.classList.remove('hidden');
}
function closeModal() { $('#modal').classList.add('hidden'); $('#modal-box').innerHTML = ''; }
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });

// ============ 时间窗口 ============
function startOfDay(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
function inWindow(rec, type) {
  const t = new Date(rec.datetime).getTime();
  const now = new Date();
  if (type === 'today') return startOfDay(now).getTime() <= t;
  if (type === 'week') { const w = new Date(now); w.setDate(w.getDate() - 6); w.setHours(0, 0, 0, 0); return w.getTime() <= t; }
  if (type === 'month') return now.getFullYear() === new Date(rec.datetime).getFullYear() && now.getMonth() === new Date(rec.datetime).getMonth();
  if (type === 'year') return now.getFullYear() === new Date(rec.datetime).getFullYear();
  return true;
}
function monthKey(d) { const x = new Date(d); return x.getFullYear() + '-' + (x.getMonth() + 1); }

// ============ 启动流程 ============
function boot() {
  // PWA 注册
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  buildPinPad();
  const session = JSON.parse(localStorage.getItem('se_session') || 'null');
  if (!session || !session.familyId) { showSetup(); return; }
  if (!S.pin) { showSetPin(session); return; }
  showLock(session);
}
function showSetup() {
  $('#setup-screen').classList.remove('hidden');
  // 同步服务地址（部署到第三方静态托管时必须填）
  const sb = $('#setup-backend');
  if (sb) {
    sb.value = S.backendUrl || '';
    const save = () => { S.backendUrl = sb.value.trim().replace(/\/+$/, ''); localStorage.setItem('se_backend', S.backendUrl); };
    sb.oninput = save; sb.onblur = save;
  }
  $('#setup-seg').addEventListener('click', e => {
    const b = e.target.closest('.seg-btn'); if (!b) return;
    $$('#setup-seg .seg-btn').forEach(x => x.classList.toggle('active', x === b));
    $('#setup-create').classList.toggle('hidden', b.dataset.mode !== 'create');
    $('#setup-join').classList.toggle('hidden', b.dataset.mode !== 'join');
  });
  $('#btn-create').onclick = async () => {
    const name = $('#create-family-name').value.trim();
    if (!name) return toast('请填写家庭名称');
    try {
      const r = await api('/api/family', { method: 'POST', body: { name, memberName: $('#create-member-name').value.trim() || '我', role: $('#create-role').value } });
      finishSession(r.familyId, r.memberId, r.code, r.family);
    } catch (e) { toast(e.message); }
  };
  $('#btn-join').onclick = async () => {
    const code = $('#join-code').value.trim().toUpperCase();
    if (!code) return toast('请填写邀请码');
    try {
      const r = await api('/api/family/join', { method: 'POST', body: { code, memberName: $('#join-member-name').value.trim() || '家庭成员', role: $('#join-role').value } });
      finishSession(r.familyId, r.memberId, r.code, r.family);
    } catch (e) { toast(e.message); }
  };
}
function finishSession(familyId, memberId, code, family) {
  localStorage.setItem('se_session', JSON.stringify({ familyId, memberId, code }));
  S.family = family; S.memberId = memberId; S.rates = family.rates;
  if (!S.pin) { showSetPin({ familyId, memberId, code }); return; }
  enterApp();
}
async function reloadFamily() {
  const session = JSON.parse(localStorage.getItem('se_session') || 'null');
  if (!session) return;
  const r = await api('/api/family/' + session.familyId);
  S.family = r.family; S.rates = r.family.rates;
}

// ============ PIN 锁 ============
function buildPinPad() {
  const pad = $('#pin-pad');
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'];
  pad.innerHTML = '';
  keys.forEach(k => {
    const b = document.createElement('button');
    b.className = 'pin-key' + (k === '⌫' ? ' del' : '');
    b.textContent = k;
    b.onclick = () => onPinKey(k);
    pad.appendChild(b);
  });
}
let pinBuf = '';
function onPinKey(k) {
  if (k === '⌫') { pinBuf = pinBuf.slice(0, -1); }
  else if (k !== '') { if (pinBuf.length < 4) pinBuf += k; }
  renderPinDots();
  if (pinBuf.length === 4) setTimeout(checkPin, 120);
}
function renderPinDots() {
  $$('#pin-dots span').forEach((s, i) => s.classList.toggle('on', i < pinBuf.length));
}
function hashPin(p) { return btoa(unescape(encodeURIComponent('se:' + p))); }
function showSetPin(session) {
  $('#setup-screen').classList.add('hidden');
  $('#lock-screen').classList.remove('hidden');
  $('#lock-tip').textContent = '设置4位密码（用于本机解锁）';
  let stage = 1, first = '';
  window.__pinStage = (val) => {
    if (stage === 1) { first = val; stage = 2; pinBuf = ''; renderPinDots(); $('#lock-tip').textContent = '再次输入确认'; }
    else { if (val === first) { S.pin = hashPin(val); localStorage.setItem('se_pin', S.pin); pinBuf = ''; renderPinDots(); afterUnlock(); }
      else { toast('两次不一致'); stage = 1; first = ''; pinBuf = ''; renderPinDots(); $('#lock-tip').textContent = '设置4位密码（用于本机解锁）'; } }
  };
}
function showLock(session) {
  $('#setup-screen').classList.add('hidden');
  $('#lock-screen').classList.remove('hidden');
  $('#lock-tip').textContent = '请输入密码进入';
  // 生物识别入口
  if (S.biometric && navigator.credentials && window.PublicKeyCredential) {
    const bi = document.createElement('button');
    bi.className = 'link-btn'; bi.textContent = '使用面容/指纹解锁';
    bi.style.marginTop = '6px';
    bi.onclick = biometricUnlock;
    $('#lock-screen .lock-card').appendChild(bi);
  }
  window.__pinStage = (val) => {
    if (hashPin(val) === S.pin) { pinBuf = ''; renderPinDots(); afterUnlock(); }
    else { toast('密码错误'); pinBuf = ''; renderPinDots(); }
  };
}
function checkPin() { if (window.__pinStage) window.__pinStage(pinBuf); }
function afterUnlock() {
  $('#lock-screen').classList.add('hidden');
  enterApp();
}
async function biometricUnlock() {
  try {
    const raw = Uint8Array.from(atob(S.biometric), c => c.charCodeAt(0));
    const chal = new Uint8Array(32); crypto.getRandomValues(chal);
    await navigator.credentials.get({ publicKey: { challenge: chal, allowCredentials: [{ type: 'public-key', id: raw }], userVerification: 'required', timeout: 60000 } });
    afterUnlock();
  } catch (e) { toast('生物识别失败，请用密码'); }
}
async function registerBiometric() {
  if (!navigator.credentials || !window.PublicKeyCredential) { toast('当前设备不支持生物识别'); return false; }
  try {
    const ok = await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    if (!ok) { toast('当前设备无平台生物识别'); return false; }
    const chal = new Uint8Array(32); crypto.getRandomValues(chal);
    const uid = new Uint8Array(16); crypto.getRandomValues(uid);
    const cred = await navigator.credentials.create({ publicKey: { challenge: chal, rp: { name: '留学费用管家' }, user: { id: uid, name: 'owner', displayName: 'owner' }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }], authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required' }, timeout: 60000, attestation: 'none' } });
    S.biometric = btoa(String.fromCharCode(...new Uint8Array(cred.rawId)));
    localStorage.setItem('se_biometric', S.biometric);
    return true;
  } catch (e) { toast('生物识别注册失败'); return false; }
}

// ============ 进入应用 ============
async function enterApp() {
  $('#app-shell').classList.remove('hidden');
  try { await reloadFamily(); } catch (e) {}
  $$('.tab').forEach(t => t.onclick = () => switchView(t.dataset.view));
  $('#btn-share').onclick = shareFamily;
  switchView('home');
}
function switchView(v) {
  $$('.tab').forEach(t => t.classList.toggle('active', t.dataset.view === v));
  const titles = { home: '首页', add: '记一笔', records: '消费明细', budget: '预算管控', mine: '我的' };
  $('#topbar-title').textContent = titles[v] || '留学费用管家';
  const view = $('#view');
  if (v === 'home') renderHome(view);
  else if (v === 'add') renderAdd(view);
  else if (v === 'records') renderRecords(view);
  else if (v === 'budget') renderBudget(view);
  else if (v === 'mine') renderMine(view);
}

// ============ 首页 ============
function renderHome(view) {
  const recs = S.family.records;
  const sum = (type) => recs.filter(r => inWindow(r, type)).reduce((a, r) => a + convert(r.amount, r.currency, S.display), 0);
  const today = sum('today'), week = sum('week'), month = sum('month'), year = sum('year');
  const monthRecs = recs.filter(r => inWindow(r, 'month'));
  const avg = monthRecs.length ? month / new Date().getDate() : 0;
  const alerts = computeAlerts();

  let html = `
  <div class="card">
    <h3>本月消费 <span class="muted-s">展示币种：${SYM[S.display]}${CUR_LABEL[S.display]}</span></h3>
    <div style="font-size:30px;font-weight:800">${fmt(month, S.display)}</div>
    <div class="muted-s">今日 ${fmt(today, S.display)} · 本周 ${fmt(week, S.display)} · 本年 ${fmt(year, S.display)}</div>
    <div class="stat-grid" style="margin-top:12px">
      <div class="stat-box"><div class="lab">本月日均</div><div class="val">${fmt(avg, S.display)}</div><div class="sub">按当月已过的天数</div></div>
      <div class="stat-box"><div class="lab">记录笔数</div><div class="val">${monthRecs.length}</div><div class="sub">本月共 ${recs.length} 条</div></div>
    </div>
    <div style="margin-top:12px">${currencySwitch()}</div>
  </div>`;

  if (alerts.length) {
    html += `<div class="card"><h3>⚠️ 超支预警</h3>${alerts.map(a => `
      <div class="alert ${a.level === 'y' ? 'y' : a.level === 'o' ? 'o' : 'r'}">
        <div class="ico">${a.level === 'y' ? '🟡' : a.level === 'o' ? '🟠' : '🔴'}</div>
        <div class="txt"><b>${a.title}</b>${a.detail}</div>
      </div>`).join('')}</div>`;
  }

  // 分类占比饼图
  const pie = categoryPie(monthRecs);
  if (pie) html += pie;

  // 月度趋势折线
  html += monthTrend();

  html += `<div class="card"><h3>本月分类支出</h3>${categoryBars(monthRecs)}</div>`;

  view.innerHTML = html;
  bindCurrencySwitch(view);
}

function currencySwitch() {
  return `<div class="chips">${CURRENCIES.map(c => `<span class="chip ${c === S.display ? 'on' : ''}" data-cur="${c}">${SYM[c]}${c}</span>`).join('')}</div>`;
}
function bindCurrencySwitch(view) {
  $$('.chip[data-cur]', view).forEach(ch => ch.onclick = () => {
    S.display = ch.dataset.cur; localStorage.setItem('se_display', S.display);
    const cur = $('.tab.active').dataset.view; switchView(cur);
  });
}

// ============ 分类统计 ============
function categoryTotals(recs) {
  const map = {};
  recs.forEach(r => { map[r.category] = (map[r.category] || 0) + convert(r.amount, r.currency, S.display); });
  return Object.entries(map).sort((a, b) => b[1] - a[1]);
}
function categoryBars(recs) {
  const tot = categoryTotals(recs);
  if (!tot.length) return `<div class="empty">本月暂无消费</div>`;
  const max = tot[0][1];
  return tot.map(([cat, v]) => `
    <div class="row" style="display:block;border:none;padding:8px 0">
      <div style="display:flex;justify-content:space-between"><span>${CAT_ICON[cat] || '•'} ${esc(cat)}</span><b>${fmt(v, S.display)}</b></div>
      <div class="bar"><i style="width:${max ? (v / max * 100) : 0}%"></i></div>
    </div>`).join('');
}
function categoryPie(recs) {
  const tot = categoryTotals(recs);
  if (!tot.length) return '';
  const total = tot.reduce((a, x) => a + x[1], 0);
  let angle = 0; const cx = 70, cy = 70, r = 62;
  let paths = '';
  tot.slice(0, 8).forEach(([cat, v], i) => {
    const frac = v / total; const a0 = angle * 2 * Math.PI, a1 = (angle + frac) * 2 * Math.PI;
    angle += frac;
    const x0 = cx + r * Math.sin(a0), y0 = cy - r * Math.cos(a0);
    const x1 = cx + r * Math.sin(a1), y1 = cy - r * Math.cos(a1);
    const large = frac > 0.5 ? 1 : 0;
    paths += `<path d="M${cx},${cy} L${x0.toFixed(2)},${y0.toFixed(2)} A${r},${r} 0 ${large} 1 ${x1.toFixed(2)},${y1.toFixed(2)} Z" fill="${PIE_COLORS[i % PIE_COLORS.length]}"/>`;
  });
  const legend = tot.slice(0, 8).map(([cat, v], i) => `<span><i style="background:${PIE_COLORS[i % PIE_COLORS.length]}"></i>${esc(cat)} ${((v / total) * 100).toFixed(0)}%</span>`).join('');
  return `<div class="chart-card"><h3 style="margin:0 0 8px">本月消费占比</h3>
    <div style="display:flex;justify-content:center"><svg width="140" height="140" viewBox="0 0 140 140">${paths}<circle cx="70" cy="70" r="30" fill="#fff"/></svg></div>
    <div class="legend">${legend}</div></div>`;
}
function monthTrend() {
  const now = new Date(); const labels = [], vals = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const mk = d.getFullYear() + '-' + (d.getMonth() + 1);
    const v = S.family.records.filter(r => monthKey(r.datetime) === mk).reduce((a, r) => a + convert(r.amount, r.currency, S.display), 0);
    labels.push((d.getMonth() + 1) + '月'); vals.push(v);
  }
  const max = Math.max(1, ...vals); const W = 300, H = 110, n = vals.length;
  const step = W / (n - 1 || 1);
  const pts = vals.map((v, i) => [i * step, H - (v / max) * (H - 16) - 8]);
  const line = pts.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
  const area = `0,${H} ` + line + ` ${W},${H}`;
  const dots = pts.map((p, i) => `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="3" fill="#2f6df6"/><text x="${p[0].toFixed(1)}" y="${H - 0}" font-size="9" fill="#8a93a6" text-anchor="middle">${labels[i]}</text>`).join('');
  return `<div class="chart-card"><h3 style="margin:0 0 8px">近6个月趋势（${SYM[S.display]}）</h3>
    <svg width="100%" viewBox="0 0 ${W} ${H + 12}" preserveAspectRatio="none">
      <polygon points="${area}" fill="rgba(47,109,246,.12)"/>
      <polyline points="${line}" fill="none" stroke="#2f6df6" stroke-width="2"/>
      ${dots}
    </svg></div>`;
}

// ============ 预警计算 ============
function budgetCNY() {
  const b = S.family.budgets || {};
  const mk = monthKey(new Date());
  const monthBudgetCNY = (b.perMonth && b.perMonth[mk] != null ? Number(b.perMonth[mk]) : Number(b.monthlyFixed || 0));
  return { annual: Number(b.annual || 0), month: monthBudgetCNY, perCategory: b.perCategory || {} };
}
function spentCNY(recs) { return recs.reduce((a, r) => a + (r.amount * (S.rates[r.currency] || 0)), 0); }
function computeAlerts() {
  const out = [];
  const b = budgetCNY();
  const monthRecs = S.family.records.filter(r => inWindow(r, 'month'));
  const monthSpendCNY = spentCNY(monthRecs);
  if (b.month > 0) {
    const u = monthSpendCNY / b.month;
    if (u >= 1.1) out.push({ level: 'r', title: '本月严重超支！', detail: `已用 ${(u * 100).toFixed(0)}%，超支 ${fmt(convert(monthSpendCNY - b.month, 'CNY', S.display), S.display)}，请立即管控。` });
    else if (u > 1) out.push({ level: 'o', title: '本月已超支', detail: `已用 ${(u * 100).toFixed(0)}%，超出预算 ${fmt(convert(monthSpendCNY - b.month, 'CNY', S.display), S.display)}。` });
    else if (u >= 0.8) out.push({ level: 'y', title: '本月预算已达80%', detail: `已用 ${(u * 100).toFixed(0)}%，剩余 ${fmt(convert(b.month - monthSpendCNY, 'CNY', S.display), S.display)}。` });
  }
  if (b.annual > 0) {
    const yRecs = S.family.records.filter(r => inWindow(r, 'year'));
    const ySpend = spentCNY(yRecs); const u = ySpend / b.annual;
    if (u >= 1.1) out.push({ level: 'r', title: '年度严重超支！', detail: `年度已用 ${(u * 100).toFixed(0)}%。` });
    else if (u > 1) out.push({ level: 'o', title: '年度已超支', detail: `年度已用 ${(u * 100).toFixed(0)}%。` });
    else if (u >= 0.8) out.push({ level: 'y', title: '年度预算达80%', detail: `年度已用 ${(u * 100).toFixed(0)}%。` });
  }
  // 分类预算
  Object.entries(b.perCategory).forEach(([cat, lim]) => {
    if (!lim) return;
    const cRecs = monthRecs.filter(r => r.category === cat);
    const cSpend = spentCNY(cRecs); const u = cSpend / Number(lim);
    if (u >= 1.1) out.push({ level: 'r', title: `「${esc(cat)}」严重超支`, detail: `分类已用 ${(u * 100).toFixed(0)}%。` });
    else if (u > 1) out.push({ level: 'o', title: `「${esc(cat)}」已超支`, detail: `分类已用 ${(u * 100).toFixed(0)}%。` });
    else if (u >= 0.8) out.push({ level: 'y', title: `「${esc(cat)}」达80%`, detail: `分类已用 ${(u * 100).toFixed(0)}%。` });
  });
  return out;
}

// ============ 记账 ============
function renderAdd(view, rec) {
  rec = rec || {};
  const cats = S.family.categories;
  view.innerHTML = `
  <div class="card">
    <div class="amount-wrap">
      <span class="cur" id="cur-sym">${SYM[rec.currency || 'CNY']}</span>
      <input class="amount-input" id="amt" type="number" inputmode="decimal" placeholder="0.00" value="${rec.amount || ''}" />
      <select class="inp" id="cur" style="width:auto;border:none;background:transparent;font-size:16px;padding:0">
        ${CURRENCIES.map(c => `<option value="${c}" ${c === (rec.currency || 'CNY') ? 'selected' : ''}>${c}</option>`).join('')}
      </select>
    </div>
    <div class="voice-btns">
      <button class="btn ghost" id="voice-btn">🎤 语音录入</button>
    </div>
    <div class="voice-status" id="voice-status"></div>
  </div>
  <div class="card">
    <div class="field"><label>消费分类</label><div class="chips" id="cat-chips">
      ${cats.map(c => `<span class="chip ${c.name === (rec.category) ? 'on' : ''}" data-cat="${esc(c.name)}">${CAT_ICON[c.name] || '•'} ${esc(c.name)}</span>`).join('')}
    </div></div>
    <div class="field"><label>消费时间</label><input class="inp" id="dt" type="datetime-local" value="${(rec.datetime ? rec.datetime.slice(0, 16) : new Date().toISOString().slice(0, 16))}" /></div>
    <div class="field"><label>备注</label><input class="inp" id="note" placeholder="如：超市采购 / 房租" value="${esc(rec.note || '')}" /></div>
    <button class="btn" id="save">${rec.id ? '保存修改' : '保存记账'}</button>
    ${rec.id ? '<button class="btn danger" id="del" style="margin-top:10px">删除此记录</button>' : ''}
  </div>`;

  $('#cur').onchange = () => { $('#cur-sym').textContent = SYM[$('#cur').value]; };
  $$('#cat-chips .chip').forEach(ch => ch.onclick = () => {
    $$('#cat-chips .chip').forEach(x => x.classList.remove('on')); ch.classList.add('on');
  });
  $('#voice-btn').onclick = () => startVoice(rec);
  $('#save').onclick = () => saveRecord(rec);
  if (rec.id) $('#del').onclick = () => deleteRecord(rec.id);
}
async function saveRecord(rec) {
  const amount = parseFloat($('#amt').value);
  const currency = $('#cur').value;
  const catEl = $('#cat-chips .chip.on');
  const category = catEl ? catEl.dataset.cat : null;
  if (!amount || amount <= 0) return toast('请输入有效金额');
  if (!category) return toast('请选择分类');
  const body = {
    familyId: S.family.id, memberId: S.memberId,
    amount, currency, category,
    datetime: new Date($('#dt').value || Date.now()).toISOString(),
    note: $('#note').value.trim()
  };
  try {
    if (rec.id) { await api('/api/records/' + rec.id, { method: 'PUT', body: { ...body, familyId: S.family.id } }); toast('已保存'); }
    else { await api('/api/records', { method: 'POST', body }); toast('已记账'); }
    await reloadFamily(); switchView('home');
  } catch (e) { toast(e.message); }
}
async function deleteRecord(id) {
  try { await api('/api/records/' + id + '?familyId=' + S.family.id, { method: 'DELETE' }); await reloadFamily(); switchView('records'); toast('已删除'); }
  catch (e) { toast(e.message); }
}
function startVoice(rec) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const st = $('#voice-status');
  if (!SR) { st.textContent = '当前环境不支持语音，请手动输入（可在手机自带浏览器体验）'; return; }
  const recog = new SR(); recog.lang = 'zh-CN'; recog.interimResults = false; recog.maxAlternatives = 1;
  st.innerHTML = '<span class="rec-dot"></span>正在聆听，请说出：如「美元 200 学费 备注课本」';
  recog.onresult = (e) => {
    const text = e.results[0][0].transcript; st.textContent = '识别到：' + text;
    applyVoice(text, rec);
  };
  recog.onerror = (e) => { st.textContent = '语音识别失败：' + e.error; };
  recog.onend = () => { if (st.textContent.startsWith('<')) st.textContent = '聆听结束'; };
  try { recog.start(); } catch (e) { st.textContent = '无法启动语音'; }
}
function applyVoice(text, rec) {
  text = text.replace(/\s/g, '');
  const curMap = { '美元': 'USD', '美金': 'USD', '欧元': 'EUR', '英镑': 'GBP', '澳元': 'AUD', '加元': 'CAD', '日元': 'JPY', '人民币': 'CNY', '元': 'CNY' };
  let cur = 'CNY';
  for (const k in curMap) if (text.includes(k)) { cur = curMap[k]; text = text.replace(k, ''); break; }
  const num = (text.match(/[0-9]+(\.[0-9]+)?/) || [])[0];
  if (num) { $('#amt').value = num; text = text.replace(num, ''); }
  $('#cur').value = cur; $('#cur-sym').textContent = SYM[cur];
  const cats = S.family.categories;
  const hit = cats.find(c => text.includes(c.name.slice(0, 2)));
  if (hit) { $$('#cat-chips .chip').forEach(x => x.classList.toggle('on', x.dataset.cat === hit.name)); text = text.replace(hit.name.slice(0, 2), ''); }
  $('#note').value = text.slice(0, 30);
  toast('已自动填充，请核对后保存');
}

// ============ 明细 ============
function renderRecords(view) {
  let catFilter = view._cat || 'all';
  let q = view._q || '';
  const cats = ['all', ...S.family.categories.map(c => c.name)];
  let list = S.family.records.slice().sort((a, b) => new Date(b.datetime) - new Date(a.datetime));
  if (catFilter !== 'all') list = list.filter(r => r.category === catFilter);
  if (q) list = list.filter(r => (r.note || '').includes(q) || (r.category || '').includes(q));
  const total = list.reduce((a, r) => a + convert(r.amount, r.currency, S.display), 0);

  view.innerHTML = `
  <div class="card">
    <input class="inp" id="search" placeholder="搜索备注/分类" value="${esc(q)}" />
    <div class="chips" style="margin-top:10px" id="filt">${cats.map(c => `<span class="chip ${c === catFilter ? 'on' : ''}" data-cat="${esc(c)}">${c === 'all' ? '全部' : (CAT_ICON[c] || '•') + c}</span>`).join('')}</div>
  </div>
  <div class="card"><h3>共 ${list.length} 笔 · 合计 <b>${fmt(total, S.display)}</b></h3>
    <div id="list">${list.length ? list.map(recRow).join('') : '<div class="empty">暂无记录</div>'}</div>
  </div>`;
  $('#search').oninput = (e) => { view._q = e.target.value; renderRecords(view); };
  $$('#filt .chip').forEach(ch => ch.onclick = () => { view._cat = ch.dataset.cat; renderRecords(view); });
}
function recRow(r) {
  const m = money(r.amount, r.currency);
  const mem = S.family.members.find(x => x.id === r.memberId);
  return `<div class="rec">
    <div class="cat-ico">${CAT_ICON[r.category] || '•'}</div>
    <div class="info" data-id="${r.id}">
      <div class="t">${esc(r.category)} ${mem ? `<span class="tag ${mem.role}">${mem.role === 'parent' ? '父母' : '孩子'}</span>` : ''}</div>
      <div class="s">${new Date(r.datetime).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}${r.note ? ' · ' + esc(r.note) : ''}</div>
    </div>
    <div style="text-align:right">
      <div class="amt">${m.main}</div>
      ${m.alt ? `<div class="amt alt">${m.alt}</div>` : ''}
    </div>
    <button class="del" data-id="${r.id}">🗑</button>
  </div>`;
}
// 事件委托
$('#view').addEventListener('click', async (e) => {
  const del = e.target.closest('.del');
  if (del) { if (confirm('确定删除该记录？')) { await deleteRecord(del.dataset.id); } return; }
  const info = e.target.closest('.info');
  if (info) { const r = S.family.records.find(x => x.id === info.dataset.id); if (r) { switchView('add'); renderAdd($('#view'), r); $('#topbar-title').textContent = '编辑记录'; } }
});

// ============ 预算 ============
function renderBudget(view) {
  const b = budgetCNY();
  const monthRecs = S.family.records.filter(r => inWindow(r, 'month'));
  const monthSpendCNY = spentCNY(monthRecs);
  const mk = monthKey(new Date());
  const monthBudgetDisp = convert(b.month, 'CNY', S.display);
  const usedPct = b.month > 0 ? Math.min(100, monthSpendCNY / b.month * 100) : 0;
  const level = b.month > 0 ? (monthSpendCNY / b.month >= 1.1 ? 'over2' : monthSpendCNY / b.month > 1 ? 'over1' : monthSpendCNY / b.month >= 0.8 ? 'warn' : '') : '';

  let html = `<div class="card">
    <h3>本月预算进度</h3>
    <div style="font-size:26px;font-weight:800">${fmt(convert(monthSpendCNY, 'CNY', S.display), S.display)} <span class="muted-s" style="font-size:14px">/ ${fmt(monthBudgetDisp, S.display)}</span></div>
    <div class="bar ${level}"><i style="width:${usedPct}%"></i></div>
    <div class="muted-s" style="margin-top:6px">已用 ${usedPct.toFixed(0)}% · 剩余 ${fmt(convert(Math.max(0, b.month - monthSpendCNY), 'CNY', S.display), S.display)}</div>
  </div>`;

  // 分类预算
  const perCat = S.family.budgets.perCategory || {};
  const catRows = S.family.categories.map(c => {
    const lim = perCat[c.name];
    const cs = monthRecs.filter(r => r.category === c.name);
    const csCNY = spentCNY(cs);
    const pct = lim ? Math.min(100, csCNY / Number(lim) * 100) : 0;
    const lv = lim ? (csCNY / Number(lim) >= 1.1 ? 'over2' : csCNY / Number(lim) > 1 ? 'over1' : csCNY / Number(lim) >= 0.8 ? 'warn' : '') : '';
    return `<div style="padding:6px 0">
      <div style="display:flex;justify-content:space-between"><span>${CAT_ICON[c.name] || '•'} ${esc(c.name)}</span><span class="muted-s">${lim ? fmt(convert(csCNY, 'CNY', S.display), S.display) + ' / ' + fmt(convert(Number(lim), 'CNY', S.display), S.display) : '未设限额'}</span></div>
      <div class="bar ${lv}"><i style="width:${pct}%"></i></div>
    </div>`;
  }).join('');
  html += `<div class="card"><h3>分类预算占用</h3>${catRows}</div>`;

  html += `<div class="card"><h3>预算设置</h3>
    <button class="btn ghost" id="edit-budget">修改年度/月度预算</button>
    <button class="btn ghost" id="edit-catbudget" style="margin-top:10px">设置分类限额</button>
  </div>`;

  view.innerHTML = html;
  $('#edit-budget').onclick = () => editBudget();
  $('#edit-catbudget').onclick = () => editCatBudget();
}
function editBudget() {
  const b = S.family.budgets || {};
  const mk = monthKey(new Date());
  openModal(`
    <h3>预算设置（输入金额，币种自定）</h3>
    <div class="field"><label>年度总预算</label>
      <div style="display:flex;gap:8px"><input class="inp" id="b-annual" type="number" value="${b.annual || ''}" placeholder="0"/><select class="inp" id="b-annual-cur" style="width:90px">${CURRENCIES.map(c => `<option ${c === 'CNY' ? 'selected' : ''}>${c}</option>`).join('')}</select></div></div>
    <div class="field"><label>通用月度固定预算</label>
      <div style="display:flex;gap:8px"><input class="inp" id="b-month" type="number" value="${b.monthlyFixed || ''}" placeholder="0"/><select class="inp" id="b-month-cur" style="width:90px">${CURRENCIES.map(c => `<option ${c === 'CNY' ? 'selected' : ''}>${c}</option>`).join('')}</select></div></div>
    <div class="field"><label>本月差异化预算（${mk}）</label>
      <div style="display:flex;gap:8px"><input class="inp" id="b-permonth" type="number" value="${(b.perMonth && b.perMonth[mk] != null) ? b.perMonth[mk] : ''}" placeholder="留空则用固定预算"/><select class="inp" id="b-permonth-cur" style="width:90px">${CURRENCIES.map(c => `<option ${c === 'CNY' ? 'selected' : ''}>${c}</option>`).join('')}</select></div></div>
    <div class="voice-btns">
      <button class="btn" id="b-save">保存</button>
      <button class="btn ghost" id="b-reset">重置清空</button>
    </div>`, true);
  $('#b-save').onclick = async () => {
    const toCNY = (v, cur) => { const n = parseFloat(v) || 0; return n * (S.rates[cur] || 1); };
    const perMonth = { ...(b.perMonth || {}) };
    const pv = parseFloat($('#b-permonth').value);
    if ($('#b-permonth').value !== '') perMonth[mk] = toCNY(pv, $('#b-permonth-cur').value); else delete perMonth[mk];
    const budgets = {
      annual: toCNY($('#b-annual').value, $('#b-annual-cur').value),
      monthlyFixed: toCNY($('#b-month').value, $('#b-month-cur').value),
      perMonth, perCategory: b.perCategory || {}
    };
    try { await api('/api/budgets/' + S.family.id, { method: 'POST', body: { budgets } }); await reloadFamily(); closeModal(); switchView('budget'); toast('预算已保存'); }
    catch (e) { toast(e.message); }
  };
  $('#b-reset').onclick = async () => {
    if (!confirm('确认清空全部预算？')) return;
    try { await api('/api/budgets/' + S.family.id, { method: 'POST', body: { budgets: { annual: 0, monthlyFixed: 0, perMonth: {}, perCategory: {} } } }); await reloadFamily(); closeModal(); switchView('budget'); toast('已清空'); }
    catch (e) { toast(e.message); }
  };
}
function editCatBudget() {
  const perCat = S.family.budgets.perCategory || {};
  const rows = S.family.categories.map(c => `
    <div class="field"><label>${CAT_ICON[c.name] || '•'} ${esc(c.name)} 限额</label>
      <div style="display:flex;gap:8px"><input class="inp" data-cat="${esc(c.name)}" type="number" value="${perCat[c.name] || ''}" placeholder="留空=不限"/><select class="inp" data-cur="${esc(c.name)}" style="width:90px">${CURRENCIES.map(x => `<option ${x === 'CNY' ? 'selected' : ''}>${x}</option>`).join('')}</select></div></div>`).join('');
  openModal(`<h3>分类限额（按月，币种自定）</h3>${rows}<button class="btn" id="cb-save">保存</button>`, true);
  $('#cb-save').onclick = async () => {
    const perCategory = {};
    $$('#modal-box input[data-cat]').forEach(inp => {
      const v = parseFloat(inp.value); const cur = $(`#modal-box select[data-cur="${CSS.escape(inp.dataset.cat)}"]`).value;
      if (inp.value !== '') perCategory[inp.dataset.cat] = (v || 0) * (S.rates[cur] || 1);
    });
    const b = S.family.budgets || {};
    try { await api('/api/budgets/' + S.family.id, { method: 'POST', body: { budgets: { annual: b.annual || 0, monthlyFixed: b.monthlyFixed || 0, perMonth: b.perMonth || {}, perCategory } } }); await reloadFamily(); closeModal(); switchView('budget'); toast('分类限额已保存'); }
    catch (e) { toast(e.message); }
  };
}

// ============ 我的 ============
function renderMine(view) {
  const session = JSON.parse(localStorage.getItem('se_session') || '{}');
  const me = S.family.members.find(m => m.id === S.memberId);
  const cats = S.family.categories;
  let html = `
  <div class="card">
    <div class="fam-member"><div class="avatar">${esc((me ? me.name : '我')[0] || '我')}</div>
      <div style="flex:1"><div style="font-weight:700">${esc(me ? me.name : '我')} <span class="tag ${me ? me.role : 'parent'}">${me && me.role === 'child' ? '孩子' : '父母'}</span></div>
      <div class="muted-s">家庭：${esc(S.family.name)}</div></div></div>
  </div>
  <div class="card">
    <h3>家庭共享</h3>
    <div class="kv"><span>邀请码</span><b style="letter-spacing:2px;color:var(--blue)">${esc(S.family.code)}</b></div>
    <div class="kv"><span>成员（${S.family.members.length}）</span><span>${S.family.members.map(m => esc(m.name)).join('、')}</span></div>
    <button class="btn ghost" id="share2" style="margin-top:10px">🔗 分享邀请给家人</button>
  </div>
  <div class="card">
    <h3>消费分类</h3>
    <div class="chips" style="margin-bottom:10px">${cats.map(c => `<span class="chip">${CAT_ICON[c.name] || '•'} ${esc(c.name)}${c.fixed ? '' : ` <a data-delcat="${c.id}" style="color:var(--red);margin-left:4px">✕</a>`}</span>`).join('')}</div>
    <div style="display:flex;gap:8px"><input class="inp" id="new-cat" placeholder="新增自定义分类"/><button class="btn" style="width:auto;padding:0 16px" id="add-cat">添加</button></div>
  </div>
  <div class="card">
    <h3>汇率（每日自动更新，可手动改）</h3>
    <div id="rate-list">${CURRENCIES.filter(c => c !== 'CNY').map(c => `<div class="kv"><span>1 ${c} =</span><span><input class="inp" data-rate="${c}" type="number" step="0.0001" value="${S.rates[c]}" style="width:110px;text-align:right;display:inline-block"> ${SYM.CNY}</span></div>`).join('')}</div>
    <div class="muted-s" style="margin:6px 0">更新于 ${new Date(S.family.rateUpdatedAt || Date.now()).toLocaleString('zh-CN')}</div>
    <button class="btn ghost" id="rate-save">保存汇率</button>
  </div>
  <div class="card">
    <h3>安全与设置</h3>
    <button class="btn ghost" id="biometric">${S.biometric ? '✅ 已开启面容/指纹' : '🔐 开启面容/指纹解锁'}</button>
    <button class="btn ghost" id="reset-pin" style="margin-top:10px">重设本机密码</button>
    <button class="btn danger" id="logout" style="margin-top:10px">退出当前家庭（保留本地账本缓存）</button>
  </div>
  <div class="card">
    <h3>同步服务地址</h3>
    <p class="muted small">家庭账本由家长部署的同步服务(后端)统一保存。把后端 HTTPS 地址填到下面，父母与孩子即可实时共享同一本账。留空表示与当前网址同源。</p>
    <div style="display:flex;gap:8px"><input class="inp" id="backend-url" placeholder="如 https://your-host.com" value="${esc(S.backendUrl)}" /><button class="btn" style="width:auto;padding:0 16px" id="save-backend">保存</button></div>
    <div class="muted-s" id="backend-status" style="margin-top:6px"></div>
  </div>`;
  view.innerHTML = html;
  $('#share2').onclick = shareFamily;
  $$('#view a[data-delcat]').forEach(a => a.onclick = async () => {
    if (!confirm('删除该自定义分类？')) return;
    try { await api('/api/categories/' + a.dataset.delcat + '?familyId=' + S.family.id, { method: 'DELETE' }); await reloadFamily(); switchView('mine'); toast('已删除'); }
    catch (e) { toast(e.message); }
  });
  $('#add-cat').onclick = async () => {
    const n = $('#new-cat').value.trim(); if (!n) return toast('请输入分类名');
    try { await api('/api/categories', { method: 'POST', body: { familyId: S.family.id, name: n } }); await reloadFamily(); switchView('mine'); toast('已添加'); }
    catch (e) { toast(e.message); }
  };
  $('#rate-save').onclick = async () => {
    const rates = {}; $$('#view input[data-rate]').forEach(i => rates[i.dataset.rate] = parseFloat(i.value));
    try { await api('/api/rates/' + S.family.id, { method: 'POST', body: { rates } }); await reloadFamily(); toast('汇率已更新'); }
    catch (e) { toast(e.message); }
  };
  $('#biometric').onclick = async () => {
    if (S.biometric) { toast('已开启，可在锁屏使用'); return; }
    const ok = await registerBiometric(); if (ok) { toast('生物识别已开启'); switchView('mine'); }
  };
  $('#reset-pin').onclick = () => { localStorage.removeItem('se_pin'); S.pin = null; showSetPin(JSON.parse(localStorage.getItem('se_session') || '{}')); $('#lock-screen').classList.remove('hidden'); $('#app-shell').classList.add('hidden'); };
  $('#logout').onclick = () => { if (confirm('退出后需用邀请码重新加入，确认？')) { localStorage.removeItem('se_session'); location.reload(); } };
  $('#save-backend').onclick = async () => {
    const v = $('#backend-url').value.trim().replace(/\/+$/, '');
    S.backendUrl = v; localStorage.setItem('se_backend', v);
    const st = $('#backend-status');
    if (!v) { st.textContent = '已设为同源（即与当前网址同一个服务）'; toast('已保存'); return; }
    st.textContent = '正在连接测试…';
    try {
      const r = await api('/api/health');
      st.textContent = '✅ 连接成功（' + (r.service || 'ok') + '）'; toast('同步服务已连接');
      // 若已登录，重新拉取家庭
      if (localStorage.getItem('se_session')) { try { await reloadFamily(); switchView($('.tab.active').dataset.view); } catch (e) {} }
    } catch (e) { st.textContent = '❌ ' + e.message; toast('连接失败，请检查地址'); }
  };
  // 进入时若已配置地址，自动测一次并显示状态
  if (S.backendUrl) {
    api('/api/health').then(r => { const st = $('#backend-status'); if (st) st.textContent = '✅ 已连接同步服务'; })
      .catch(e => { const st = $('#backend-status'); if (st) st.textContent = '❌ 同步服务不可达：' + e.message; showSyncBanner('同步服务不可达，请在「我的 → 同步服务地址」中填写正确地址'); });
  }
}

// ============ 分享 ============
function shareFamily() {
  const code = S.family.code;
  const backendParam = S.backendUrl ? '&backend=' + encodeURIComponent(S.backendUrl) : '';
  const url = location.origin + location.pathname + '?join=' + code + backendParam;
  const text = `邀请你加入「${S.family.name}」留学费用账本，邀请码：${code}\n点击或复制链接加入：${url}`;
  if (navigator.share) {
    navigator.share({ title: '留学费用管家', text, url }).catch(() => {});
  } else {
    openModal(`<h3>分享给家人</h3>
      <p class="muted small">把下面的邀请码或链接发到微信/短信，家人打开后选「加入家庭」即可实时共享账本。</p>
      <div class="kv"><span>邀请码</span><b style="letter-spacing:3px;color:var(--blue)">${code}</b></div>
      <div class="field" style="margin-top:10px"><label>邀请链接</label><input class="inp" id="share-url" value="${esc(url)}" readonly/></div>
      <button class="btn" id="copy-url">复制链接</button>
      <button class="btn ghost" id="copy-code" style="margin-top:10px">复制邀请码</button>`, true);
    $('#copy-url').onclick = () => { copyText(url); };
    $('#copy-code').onclick = () => { copyText(code); };
  }
}
function copyText(t) {
  if (navigator.clipboard) navigator.clipboard.writeText(t).then(() => toast('已复制')).catch(() => fallbackCopy(t));
  else fallbackCopy(t);
}
function fallbackCopy(t) { const ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); toast('已复制'); } catch (e) {} document.body.removeChild(ta); }

// 处理通过链接带邀请码进入
(function handleDeepLink() {
  const u = new URL(location.href); const jc = u.searchParams.get('join');
  if (jc && !localStorage.getItem('se_session')) {
    // 稍后在 setup 的 join 框预填
    window.__prefillJoin = jc.toUpperCase();
    const be = u.searchParams.get('backend');
    if (be) { S.backendUrl = be.replace(/\/+$/, ''); localStorage.setItem('se_backend', S.backendUrl); }
  }
})();

$('#pin-reset').onclick = () => { if (confirm('将清除本机全部登录与账本缓存，需重新加入家庭。确认？')) { localStorage.clear(); location.reload(); } };

// ============ 启动 ============
document.addEventListener('DOMContentLoaded', () => {
  if (window.__prefillJoin) { /* setup 显示后预填 */ const iv = setInterval(() => { const el = $('#join-code'); if (el) { el.value = window.__prefillJoin; clearInterval(iv); } }, 200); }
  boot();
});
