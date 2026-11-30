// Cloudflare Pages Function: GET /api/config  (서버에 인증키가 설정되어 있는지만 알려준다)
export function onRequestGet({ env }) {
  return new Response(JSON.stringify({ hasServerKey: Boolean(env.DATA_GO_KR_KEY) }), {
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
