// 로컬 서버(server.js)와 Cloudflare Pages Functions(functions/api/*)가 함께 쓰는 공용 로직.
// Node와 Workers 런타임 모두에서 동작하도록 표준 fetch/URLSearchParams만 사용한다.

const API_URL = 'https://apis.data.go.kr/B552845/perRegion/price';

// 조회 대상 (코드표 기준): 배추 211, 무 231, 등급 04(상품), 구분 01(소매)·02(중도매)
const ITEMS = ['211', '231'];
const GRADE = '04';
const SE_OK = new Set(['01', '02']);
const MAX_PAGES = 20;

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const num = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};

// Encoding 키(%2B 등)와 Decoding 키 모두 받는다.
export function normalizeKey(k) {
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
    throw new ApiError(502, '공공데이터포털에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.');
  }
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch {
    const msg = (text.match(/<returnAuthMsg>([\s\S]*?)<\/returnAuthMsg>/) || text.match(/<errMsg>([\s\S]*?)<\/errMsg>/) || [])[1];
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

// 요청 값 검증 + 조회. 문제가 있으면 ApiError 를 던진다.
export async function getPrices({ key, sgg, start, end, signal }) {
  key = normalizeKey(key);
  if (!key) throw new ApiError(400, 'API 인증키를 입력해 주세요.');
  if (!/^\d{4}$/.test(sgg || '')) throw new ApiError(400, '지역 코드가 올바르지 않습니다.');
  if (!/^\d{8}$/.test(start || '') || !/^\d{8}$/.test(end || '')) throw new ApiError(400, '날짜는 YYYYMMDD 형식이어야 합니다.');
  if (start > end) throw new ApiError(400, '종료일은 시작일 이후여야 합니다.');
  const all = await Promise.all(ITEMS.map((i) => fetchItem(key, i, sgg, start, end, signal)));
  return all.flat().map(toRow).filter((r) => SE_OK.has(r.seCd) && r.date);
}
