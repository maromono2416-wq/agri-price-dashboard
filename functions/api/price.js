// Cloudflare Pages Function: GET /api/price
// 인증키는 Cloudflare 환경 변수(시크릿) DATA_GO_KR_KEY 를 쓴다. 화면에서 입력한 키(x-api-key)가 있으면 그것이 우선.
import { getPrices, ApiError } from '../../public/lib/price.js';

const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
const reply = (status, obj) => new Response(JSON.stringify(obj), { status, headers });

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  try {
    const rows = await getPrices({
      key: request.headers.get('x-api-key') || env.DATA_GO_KR_KEY,
      sgg: url.searchParams.get('sgg'),
      start: url.searchParams.get('start'),
      end: url.searchParams.get('end'),
      signal: request.signal,
    });
    return reply(200, { rows });
  } catch (e) {
    if (e.name === 'AbortError') return reply(499, { error: '요청이 취소되었습니다.' });
    return reply(e instanceof ApiError ? e.status : 500, { error: e.message || '알 수 없는 오류가 발생했습니다.' });
  }
}
