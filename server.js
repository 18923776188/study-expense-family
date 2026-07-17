// 海外留学费用管家 - 零依赖后端 (Node 自带模块实现)
// 提供家庭共享数据同步 API + 静态 PWA 托管。无任何第三方依赖。
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const url = require('url');

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

// ---------- 基础配置 ----------
const CURRENCIES = ['CNY', 'USD', 'EUR', 'GBP', 'AUD', 'CAD', 'JPY'];
const CURRENCY_LABEL = { CNY: '人民币', USD: '美元', EUR: '欧元', GBP: '英镑', AUD: '澳元', CAD: '加元', JPY: '日元' };
// 汇率以「1 单位外币 = 多少人民币」存储 (CNY 基准为 1)
const DEFAULT_RATES = { CNY: 1, USD: 7.2, EUR: 7.8, GBP: 9.1, AUD: 4.7, CAD: 5.3, JPY: 0.048 };
const FIXED_CATEGORIES = ['学费相关', '住宿相关', '生活消费', '学习支出', '社交娱乐', '其他费用'];

// ---------- 数据持久化 ----------
function loadDB() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_FILE)) return { families: {} };
  try { return JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); }
  catch (e) { console.error('db 解析失败，使用空库', e); return { families: {} }; }
}
function saveDB() {
  try { fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2)); }
  catch (e) { console.error('保存 db 失败', e); }
}
let db = loadDB();
if (!db.families) db.families = {};

// ---------- 工具 ----------
const uid = () => crypto.randomBytes(8).toString('hex');
const genCode = () => Array.from(crypto.randomBytes(3)).map(b => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 30]).join('');

function sendJSON(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 5e6) req.destroy(); });
    req.on('end', () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}
function getFamily(id) { return db.families[id]; }
function publicFamily(f) {
  if (!f) return null;
  return {
    id: f.id, code: f.code, name: f.name, createdAt: f.createdAt,
    members: f.members, records: f.records, categories: f.categories,
    budgets: f.budgets, rates: f.rates, rateUpdatedAt: f.rateUpdatedAt
  };
}
function touchRate(f) { f.rateUpdatedAt = Date.now(); }
// 记录合法性校验：保证入库数据干净，统计/换算结果准确
function validateRecord(b, fam) {
  const amt = Number(b.amount);
  if (!isFinite(amt) || amt <= 0) return '金额必须为大于0的数字';
  if (!CURRENCIES.includes(b.currency)) return '币种不合法';
  if (!b.category || !fam.categories.some(c => c.name === b.category)) return '消费分类不存在';
  if (b.datetime && isNaN(new Date(b.datetime).getTime())) return '时间格式错误';
  if (b.note && String(b.note).length > 200) return '备注过长（≤200字）';
  return null;
}

// ---------- 静态文件 ----------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon'
};
function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); return res.end('forbidden'); }
  fs.readFile(filePath, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

// ---------- API 路由 ----------
async function handleApi(req, res, parsed) {
  const { pathname, query } = parsed;
  const parts = pathname.split('/').filter(Boolean); // ['api', ...]
  const method = req.method;

  // 健康检查（前端用于测试同步服务地址）
  if (method === 'GET' && pathname === '/api/health') {
    return sendJSON(res, 200, { service: 'study-expense-api', ok: true });
  }

  // 创建家庭 + 创建者作为首个成员
  if (method === 'POST' && pathname === '/api/family') {
    const b = await readBody(req);
    if (!b.name) return sendJSON(res, 400, { error: '家庭名称必填' });
    const code = genCode();
    const famId = uid();
    const memberId = uid();
    const family = {
      id: famId, code, name: b.name, createdAt: Date.now(),
      members: [{ id: memberId, name: b.memberName || '我', role: b.role || 'parent' }],
      records: [], categories: FIXED_CATEGORIES.map(n => ({ id: uid(), name: n, fixed: true })),
      budgets: { annual: 0, monthlyFixed: 0, perMonth: {}, perCategory: {} },
      rates: { ...DEFAULT_RATES }, rateUpdatedAt: Date.now()
    };
    db.families[famId] = family; saveDB();
    return sendJSON(res, 200, { familyId: famId, code, memberId, family: publicFamily(family) });
  }

  // 加入家庭
  if (method === 'POST' && pathname === '/api/family/join') {
    const b = await readBody(req);
    if (!b.code) return sendJSON(res, 400, { error: '邀请码必填' });
    const fam = Object.values(db.families).find(f => f.code === String(b.code).toUpperCase());
    if (!fam) return sendJSON(res, 404, { error: '邀请码无效' });
    const memberId = uid();
    fam.members.push({ id: memberId, name: b.memberName || '家庭成员', role: b.role || 'child' });
    saveDB();
    return sendJSON(res, 200, { familyId: fam.id, code: fam.code, memberId, family: publicFamily(fam) });
  }

  // 获取家庭数据
  if (method === 'GET' && parts[1] === 'family' && parts[2]) {
    const fam = getFamily(parts[2]);
    if (!fam) return sendJSON(res, 404, { error: '家庭不存在' });
    return sendJSON(res, 200, { family: publicFamily(fam) });
  }

  // 记录 CRUD
  if (parts[1] === 'records') {
    // 新增
    if (method === 'POST' && parts.length === 2) {
      const b = await readBody(req);
      const fam = getFamily(b.familyId);
      if (!fam) return sendJSON(res, 404, { error: '家庭不存在' });
      const verr = validateRecord(b, fam);
      if (verr) return sendJSON(res, 400, { error: verr });
      const rec = {
        id: uid(), familyId: fam.id, memberId: b.memberId || null,
        amount: Number(b.amount), currency: b.currency, category: b.category,
        datetime: b.datetime || new Date().toISOString(), note: b.note || '',
        createdAt: Date.now()
      };
      fam.records.push(rec); saveDB();
      return sendJSON(res, 200, { record: rec });
    }
    // 修改
    if (method === 'PUT' && parts[2]) {
      const b = await readBody(req);
      const fam = getFamily(b.familyId);
      if (!fam) return sendJSON(res, 404, { error: '家庭不存在' });
      const rec = fam.records.find(r => r.id === parts[2]);
      if (!rec) return sendJSON(res, 404, { error: '记录不存在' });
      if (b.amount !== undefined) { const a = Number(b.amount); if (!isFinite(a) || a <= 0) return sendJSON(res, 400, { error: '金额必须为大于0的数字' }); }
      if (b.currency !== undefined && !CURRENCIES.includes(b.currency)) return sendJSON(res, 400, { error: '币种不合法' });
      if (b.category !== undefined && !fam.categories.some(c => c.name === b.category)) return sendJSON(res, 400, { error: '消费分类不存在' });
      ['amount', 'currency', 'category', 'datetime', 'note', 'memberId'].forEach(k => {
        if (b[k] !== undefined) rec[k] = k === 'amount' ? Number(b[k]) : b[k];
      });
      saveDB();
      return sendJSON(res, 200, { record: rec });
    }
    // 删除
    if (method === 'DELETE' && parts[2]) {
      const famId = query.familyId;
      const fam = getFamily(famId);
      if (!fam) return sendJSON(res, 404, { error: '家庭不存在' });
      const before = fam.records.length;
      fam.records = fam.records.filter(r => r.id !== parts[2]);
      saveDB();
      return sendJSON(res, 200, { ok: fam.records.length < before });
    }
  }

  // 分类 CRUD (自定义)
  if (parts[1] === 'categories') {
    if (method === 'POST' && parts.length === 2) {
      const b = await readBody(req);
      const fam = getFamily(b.familyId);
      if (!fam) return sendJSON(res, 404, { error: '家庭不存在' });
      if (!b.name) return sendJSON(res, 400, { error: '分类名必填' });
      const cat = { id: uid(), name: b.name, fixed: false };
      fam.categories.push(cat); saveDB();
      return sendJSON(res, 200, { category: cat });
    }
    if (method === 'DELETE' && parts[2]) {
      const famId = query.familyId;
      const fam = getFamily(famId);
      if (!fam) return sendJSON(res, 404, { error: '家庭不存在' });
      const cat = fam.categories.find(c => c.id === parts[2]);
      if (cat && cat.fixed) return sendJSON(res, 400, { error: '系统固定分类不可删除' });
      fam.categories = fam.categories.filter(c => c.id !== parts[2]);
      saveDB();
      return sendJSON(res, 200, { ok: true });
    }
  }

  // 预算 upsert
  if (parts[1] === 'budgets' && parts[2] && method === 'POST') {
    const b = await readBody(req);
    const fam = getFamily(parts[2]);
    if (!fam) return sendJSON(res, 404, { error: '家庭不存在' });
    const bd = b.budgets || {};
    fam.budgets = {
      annual: Number(bd.annual) || 0,
      monthlyFixed: Number(bd.monthlyFixed) || 0,
      perMonth: bd.perMonth || {},
      perCategory: bd.perCategory || {}
    };
    saveDB();
    return sendJSON(res, 200, { budgets: fam.budgets });
  }

  // 汇率手动设置
  if (parts[1] === 'rates' && parts[2] && method === 'POST') {
    const b = await readBody(req);
    const fam = getFamily(parts[2]);
    if (!fam) return sendJSON(res, 404, { error: '家庭不存在' });
    if (b.rates) {
      CURRENCIES.forEach(c => { if (b.rates[c] !== undefined) fam.rates[c] = Number(b.rates[c]); });
      touchRate(fam); saveDB();
    }
    return sendJSON(res, 200, { rates: fam.rates, rateUpdatedAt: fam.rateUpdatedAt });
  }

  return sendJSON(res, 404, { error: '未知接口: ' + pathname });
}

// ---------- 主服务 ----------
const server = http.createServer(async (req, res) => {
  const parsed = url.parse(req.url, true);
  const pathname = parsed.pathname;
  try {
    if (pathname.startsWith('/api/')) {
      await handleApi(req, res, parsed);
    } else {
      serveStatic(req, res, pathname);
    }
  } catch (e) {
    console.error(e);
    sendJSON(res, 500, { error: '服务器错误', detail: String(e && e.message || e) });
  }
});

server.listen(PORT, () => {
  console.log(`留学费用管家已启动: http://localhost:${PORT}`);
});

// 暴露配置供前端拉取
server.on && server.on('request', () => {});
