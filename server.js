import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPrices, ApiError } from './public/lib/price.js';

// 로컬 실행용 서버. 배포(Cloudflare Pages)에서는 functions/api/* 가 같은 일을 한다.
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');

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
const PORT = Number(process.env.PORT) || 8787;

// .env 의 인증키는 요청마다 다시 읽는다 (파일을 고쳐도 서버 재시작 불필요)
async function envKey() {
  try {
    const t = await fs.readFile(path.join(ROOT, '.env'), 'utf8');
    const m = t.match(/^[ \t]*DATA_GO_KR_KEY[ \t]*=[ \t]*(.*?)[ \t]*\r?$/m);
    if (m) return m[1].replace(/^['"]|['"]$/g, '');
  } catch { /* .env 없음 */ }
  return process.env.DATA_GO_KR_KEY || '';
}

const json = (res, status, obj) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
};

async function handlePrice(req, res, url) {
  const key = req.headers['x-api-key'] || await envKey();
  const ac = new AbortController();
  res.on('close', () => { if (!res.writableEnded) ac.abort(); });
  try {
    const rows = await getPrices({
      key,
      sgg: url.searchParams.get('sgg'),
      start: url.searchParams.get('start'),
      end: url.searchParams.get('end'),
      signal: ac.signal,
    });
    json(res, 200, { rows });
  } catch (e) {
    if (e.name === 'AbortError') return;
    json(res, e instanceof ApiError ? e.status : 500, { error: e.message || '알 수 없는 오류가 발생했습니다.' });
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
  } catch {
    json(res, 500, { error: '서버 오류가 발생했습니다.' });
  }
}).listen(PORT, '127.0.0.1', () => {
  console.log(`대시보드: http://localhost:${PORT}`);
});
