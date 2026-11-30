import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const API_URL = 'https://apis.data.go.kr/B552845/perRegion/price';

// 조회 대상 (자료/코드표 기준): 배추 211, 무 231, 등급 04(상품), 구분 01(소매)·02(중도매)
const ITEMS = ['211', '231'];
const GRADE = '04';
const SE_OK = new Set(['01', '02']);
const MAX_PAGES = 20;

// .env 읽기 (의존성 없이)
async function loadEnv() {
  try {
    const t = await fs.readFile(path.join(ROOT, '.env'), 'utf8');
    for (const line of t.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  } catch { /* .env 없음 */ }
}
await loadEnv();

// .env 의 인증키는 요청마다 다시 읽는다 (파일을 고쳐도 서버 재시작 불필요)
async function envKey() {
  try {
    const t = await fs.readFile(path.join(ROOT, '.env'), 'utf8');
    const m = t.match(/^[ \t]*DATA_GO_KR_KEY[ \t]*=[ \t]*(.*?)[ \t]*\r?$/m);
    if (m) return m[1].replace(/^['"]|['"]$/g, '');
  } catch { /* .env 없음 */ }
  return process.env.DATA_GO_KR_KEY || '';
}
const PORT = Number(process.env.PORT) || 8787;

const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};

function normalizeKey(k) {
  k = String(k || '').trim();
  if (/%[0-9A-Fa-f]{2}/.test(k)) { try { k = decodeURIComponent(k); } catch { /* 그대로 */ } }
  return k;
}

function extractItems(body) {
  const it = body?.items;
  if (!it) return [];
  if (Array.isArray(it)) return it;
  if (it.item) return Array.isArray(it.item) ? it.item : [it.item];
  return [];
}

async function callApi(key, params, signal) {
  const q = new URLSearchParams({ serviceKey: key, returnType: 'JSON', ...params });
  let res;
  try {
    res = await fetch(`${API_URL}?${q}`, { signal, headers: { Accept: 'application/json' } });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new ApiError(502, '공공데이터포털에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.');
  }
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch {
    const msg = (text.match(/<returnAuthMsg>(.*?)<\/returnAuthMsg>/s) || text.match(/<errMsg>(.*?)<\/errMsg>/s) || [])[1];
    throw new ApiError(502, msg ? `API 오류: ${msg}` : `API 응답을 읽지 못했습니다 (HTTP ${res.status}). 인증키를 확인해 주세요.`);
  }
  const gw = json.OpenAPI_ServiceResponse?.cmmMsgHeader;
  if (gw) {
    const hint = String(gw.returnReasonCode) === '30' ? ' 인증키를 다시 확인해 주세요. (발급 직후에는 반영에 시간이 걸릴 수 있습니다.)' : '';
    throw new ApiError(502, `API 오류: ${gw.returnAuthMsg || gw.errMsg} (${gw.returnReasonCode ?? res.status})${hint}`);
  }
  const root = json.response ?? json;
  const header = root.header ?? {};
  const body = root.body ?? {};
  const items = extractItems(body);
  const code = header.resultCode;
  if (!items.length && code !== undefined && !['00', '0', '000'].includes(String(code))) {
    throw new ApiError(502, `API 오류 (${code}) ${header.resultMsg ?? ''}`.trim());
  }
  if (!res.ok && !items.length) throw new ApiError(502, `API 요청에 실패했습니다 (HTTP ${res.status}).`);
  return { items, totalCount: Number(body.totalCount) || items.length };
}

class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

async function fetchItem(key, itemCd, sgg, start, end, signal) {
  const rows = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const { items, totalCount } = await callApi(key, {
      pageNo: String(page),
      numOfRows: '1000',
      'cond[exmn_ymd::GTE]': start,
      'cond[exmn_ymd::LTE]': end,
      'cond[sgg_cd::EQ]': sgg,
      'cond[item_cd::EQ]': itemCd,
      'cond[grd_cd::EQ]': GRADE,
    }, signal);
    rows.push(...items);
    if (!items.length || rows.length >= totalCount) break;
  }
  return rows;
}

function toRow(r) {
  return {
    date: String(r.exmn_ymd ?? ''),
    itemCd: String(r.item_cd ?? ''),
    item: r.item_nm ?? '',
    seCd: String(r.se_cd ?? ''),
    se: r.se_nm ?? '',
    variety: r.vrty_nm ?? '',
    grade: r.grd_nm ?? '',
    unit: `${r.unit_sz ?? ''}${r.unit ?? ''}`.trim(),
    avg: num(r.exmn_dd_avg_prc),
    min: num(r.exmn_dd_min_prc),
    max: num(r.exmn_dd_max_prc),
  };
}

const json = (res, status, obj) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
};

async function handlePrice(req, res, url) {
  const key = normalizeKey(req.headers['x-api-key'] || await envKey());
  if (!key) return json(res, 400, { error: 'API 인증키를 입력해 주세요.' });
  const sgg = url.searchParams.get('sgg') || '';
  const start = url.searchParams.get('start') || '';
  const end = url.searchParams.get('end') || '';
  if (!/^\d{4}$/.test(sgg)) return json(res, 400, { error: '지역 코드가 올바르지 않습니다.' });
  if (!/^\d{8}$/.test(start) || !/^\d{8}$/.test(end)) return json(res, 400, { error: '날짜는 YYYYMMDD 형식이어야 합니다.' });
  if (start > end) return json(res, 400, { error: '종료일은 시작일 이후여야 합니다.' });

  const ac = new AbortController();
  res.on('close', () => { if (!res.writableEnded) ac.abort(); });
  try {
    const all = await Promise.all(ITEMS.map((i) => fetchItem(key, i, sgg, start, end, ac.signal)));
    const rows = all.flat().map(toRow).filter((r) => SE_OK.has(r.seCd) && r.date);
    json(res, 200, { rows });
  } catch (e) {
    if (e.name === 'AbortError') return;
    json(res, e.status || 500, { error: e.message || '알 수 없는 오류가 발생했습니다.' });
  }
}

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

async function serveStatic(req, res, url) {
  let p = decodeURIComponent(url.pathname);
  if (p === '/') p = '/index.html';
  const file = path.normalize(path.join(PUBLIC, p));
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
  try {
    const data = await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (req.method === 'GET' && url.pathname === '/api/config') return json(res, 200, { hasServerKey: Boolean(await envKey()) });
    if (req.method === 'GET' && url.pathname === '/api/price') return await handlePrice(req, res, url);
    if (req.method === 'GET') return await serveStatic(req, res, url);
    res.writeHead(405); res.end();
  } catch (e) {
    json(res, 500, { error: '서버 오류가 발생했습니다.' });
  }
}).listen(PORT, '127.0.0.1', () => {
  console.log(`대시보드: http://localhost:${PORT}`);
});
