'use strict';

const $ = (id) => document.getElementById(id);
const PALETTE = ['#378ADD', '#D85A30', '#1D9E75', '#7F77DD', '#BA7517', '#D4537E', '#639922', '#888780'];

const state = { mode: 'server', rows: [], item: 'all', status: 'idle', ctl: null, charts: [], tableLimit: 50, query: null };

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const won = (n) => (n == null ? '-' : n.toLocaleString('ko-KR') + '원');
const fmtDate = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
const ymd = (iso) => iso.replaceAll('-', '');
const isoOf = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;

/* ---------- 초기값 ---------- */
function init() {
  const today = new Date();
  const from = new Date(today); from.setDate(today.getDate() - 14);
  $('end').value = isoOf(today);
  $('start').value = isoOf(from);
  try { $('key').value = sessionStorage.getItem('apiKey') || ''; } catch { /* 저장소 사용 불가 */ }
  // 서버(로컬 server.js / Cloudflare)가 있으면 서버 경유, 없으면(GitHub Pages) 브라우저에서 직접 호출
  fetch('api/config').then((r) => (r.ok ? r.json() : Promise.reject())).then((c) => {
    state.mode = 'server';
    if (c.hasServerKey) $('keyhint').textContent = '서버(.env)에 인증키가 설정되어 있어 비워 두어도 됩니다.';
  }).catch(() => {
    state.mode = 'static';
    $('keyhint').textContent = window.APP_CONFIG?.key
      ? '배포 설정의 인증키를 사용하므로 비워 두어도 됩니다. 직접 입력하면 입력한 키가 우선합니다.'
      : '인증키는 이 브라우저에서 공공데이터포털로 직접 전송되며, 이 탭을 닫으면 삭제됩니다.';
  });
  render();
}

/* ---------- 데이터 가공 ---------- */
const seriesKey = (r) => [r.item, r.se, r.variety, r.grade, r.unit].join('|');

function buildSeries(rows) {
  const map = new Map();
  for (const r of rows) {
    const k = seriesKey(r);
    if (!map.has(k)) map.set(k, { key: k, item: r.item, se: r.se, variety: r.variety, grade: r.grade, unit: r.unit, points: new Map() });
    if (r.avg != null) map.get(k).points.set(r.date, r);
  }
  const list = [...map.values()].filter((s) => s.points.size);
  list.sort((a, b) => a.item.localeCompare(b.item, 'ko') || a.se.localeCompare(b.se, 'ko') || a.variety.localeCompare(b.variety, 'ko'));
  list.forEach((s, i) => { s.color = PALETTE[i % PALETTE.length]; s.label = `${s.item} ${s.se} ${s.variety}`.trim(); });
  return list;
}
const visibleSeries = () => buildSeries(state.rows).filter((s) => state.item === 'all' || s.item === state.item);

function latest(s) {
  const dates = [...s.points.keys()].sort();
  const last = s.points.get(dates[dates.length - 1]);
  const prev = dates.length > 1 ? s.points.get(dates[dates.length - 2]) : null;
  return { last, diff: prev ? last.avg - prev.avg : null };
}

/* ---------- 화면 그리기 ---------- */
function render() {
  destroyCharts();
  const m = $('main');
  if (state.status === 'idle') {
    m.innerHTML = box('조회 조건을 선택해 주세요', 'API 인증키를 입력하고 지역과 기간을 고른 뒤 조회를 누르세요.');
  } else if (state.status === 'loading') {
    m.innerHTML = `<p class="hint">시세를 조회하는 중…</p><div class="cards">${'<div class="skel" style="height:120px"></div>'.repeat(4)}</div><div class="skel" style="height:230px;margin-bottom:12px"></div><div class="skel" style="height:140px"></div>`;
  } else if (state.status === 'error') {
    m.innerHTML = box('가격 정보를 불러오지 못했습니다', esc(state.error), '<button id="retry" type="button">다시 시도</button>');
    $('retry').onclick = () => query();
  } else {
    const series = visibleSeries();
    if (!series.length) {
      m.innerHTML = box('선택한 기간에 조회된 가격이 없습니다', '조사일이 없는 기간일 수 있어요. 기간을 넓히거나 다른 지역·품목을 선택해 보세요.');
    } else {
      m.innerHTML = cardsHtml(series) + chartsHtml(series) + tableHtml(series);
      drawCharts(series);
      const more = $('more');
      if (more) more.onclick = () => { state.tableLimit += 100; render(); };
    }
  }
}
const box = (t, p, extra = '') => `<div class="state"><h2>${t}</h2><p>${p}</p>${extra}</div>`;

function cardsHtml(series) {
  return '<div class="cards">' + series.map((s) => {
    const { last, diff } = latest(s);
    const d = diff == null ? '' : `<div class="diff" style="color:${diff >= 0 ? 'var(--up)' : 'var(--down)'}">전 조사일 대비 ${diff >= 0 ? '+' : ''}${diff.toLocaleString('ko-KR')}원</div>`;
    return `<div class="card"><div class="name"><span class="dot" style="background:${s.color}"></span>${esc(s.item)} · ${esc(s.se)}</div>
      <div class="date">최신 조사일 ${fmtDate(last.date)}</div><div class="price">${won(last.avg)}</div>${d}
      <div><span class="tag">${esc(s.variety)}</span><span class="tag">${esc(s.grade)}</span><span class="tag">${esc(s.unit)}</span></div></div>`;
  }).join('') + '</div>';
}

function groupByUnit(series) {
  const g = new Map();
  for (const s of series) { if (!g.has(s.unit)) g.set(s.unit, []); g.get(s.unit).push(s); }
  return [...g.entries()];
}

function chartsHtml(series) {
  const groups = groupByUnit(series);
  const note = groups.length > 1 ? '<p class="note">단위가 다른 품목은 차트를 나눠 표시합니다.</p>' : '';
  return '<div class="charts">' + groups.map(([unit, ss], i) => {
    const items = [...new Set(ss.map((s) => s.item))].join('·');
    return `<div class="chartbox"><h2>${esc(items)} 일별 평균가격</h2><div class="sub">단위: ${esc(unit || '미표기')}</div><div class="cv"><canvas id="ch${i}"></canvas></div></div>`;
  }).join('') + '</div>' + note;
}

function chartConfig(ss, theme) {
  const dates = [...new Set(ss.flatMap((s) => [...s.points.keys()]))].sort();
  const txt = theme === 'light' ? '#444' : getComputedStyle(document.body).getPropertyValue('--muted').trim();
  const grid = theme === 'light' ? '#e5e5e5' : getComputedStyle(document.body).getPropertyValue('--line').trim();
  return {
    type: 'line',
    data: {
      labels: dates.map((d) => `${d.slice(4, 6)}-${d.slice(6, 8)}`),
      datasets: ss.map((s) => ({
        label: s.label, data: dates.map((d) => s.points.get(d)?.avg ?? null),
        borderColor: s.color, backgroundColor: s.color, borderWidth: 2, pointRadius: 2, tension: 0.2, spanGaps: true,
      })),
    },
    options: {
      responsive: theme !== 'light', maintainAspectRatio: false, animation: false,
      plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, color: txt, font: { size: 11 } } } },
      scales: {
        y: { ticks: { color: txt, font: { size: 11 }, callback: (v) => v.toLocaleString('ko-KR') }, grid: { color: grid } },
        x: { ticks: { color: txt, font: { size: 11 } }, grid: { color: grid } },
      },
    },
  };
}
function drawCharts(series) {
  groupByUnit(series).forEach(([, ss], i) => {
    const el = $('ch' + i);
    if (el) state.charts.push(new Chart(el, chartConfig(ss, 'ui')));
  });
}
function destroyCharts() { state.charts.forEach((c) => c.destroy()); state.charts = []; }

function tableHtml(series) {
  const keys = new Set(series.map((s) => s.key));
  const rows = state.rows.filter((r) => keys.has(seriesKey(r)))
    .sort((a, b) => b.date.localeCompare(a.date) || a.item.localeCompare(b.item, 'ko') || a.se.localeCompare(b.se, 'ko') || a.variety.localeCompare(b.variety, 'ko'));
  const shown = rows.slice(0, state.tableLimit);
  const body = shown.map((r) => `<tr><td>${fmtDate(r.date)}</td><td>${esc(r.item)}</td><td>${esc(r.se)}</td><td>${esc(r.variety)} · ${esc(r.grade)}</td><td class="r">${won(r.avg)}</td><td>${esc(r.unit)}</td></tr>`).join('');
  const more = rows.length > shown.length ? `<button id="more" class="more" type="button">더 보기 (${shown.length}/${rows.length})</button>` : `<div class="hint more">총 ${rows.length}행</div>`;
  return `<div class="box tablebox"><h2 style="font-size:14px;font-weight:500;margin:0 0 6px">조사일별 가격</h2><table><thead><tr><th>조사일</th><th>품목</th><th>구분</th><th>품종·등급</th><th class="r">평균가격</th><th>단위</th></tr></thead><tbody>${body}</tbody></table>${more}</div>`;
}

/* ---------- 조회 ---------- */
async function query() {
  const v = $('vmsg'); v.textContent = '';
  const start = $('start').value, end = $('end').value, key = $('key').value.trim();
  if (!start || !end) { v.textContent = '시작일과 종료일을 모두 선택해 주세요.'; return; }
  if (start > end) { v.textContent = '종료일은 시작일 이후여야 합니다.'; return; }
  try { sessionStorage.setItem('apiKey', key); } catch { /* 무시 */ }
  state.ctl?.abort();
  const ctl = state.ctl = new AbortController();
  state.status = 'loading'; state.tableLimit = 50; $('dmsg').textContent = '';
  const regionSel = $('region');
  state.query = { sgg: regionSel.value, region: regionSel.selectedOptions[0].text.replace(/\s*\(.*\)/, ''), start, end };
  render();
  try {
    if (state.mode === 'static') {
      const { getPrices } = await import('./lib/price.js');
      state.rows = await getPrices({ key: key || window.APP_CONFIG?.key || '', sgg: state.query.sgg, start: ymd(start), end: ymd(end), signal: ctl.signal });
    } else {
      const res = await fetch(`api/price?sgg=${state.query.sgg}&start=${ymd(start)}&end=${ymd(end)}`, {
        headers: key ? { 'x-api-key': key } : {}, signal: ctl.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `요청에 실패했습니다 (HTTP ${res.status})`);
      state.rows = data.rows || [];
    }
    state.status = 'ok';
    state.query.at = new Date();
  } catch (e) {
    if (e.name === 'AbortError') return;
    state.status = 'error';
    state.error = e.message === 'Failed to fetch' ? '로컬 서버에 연결하지 못했습니다. npm start 실행 상태를 확인해 주세요.' : e.message;
  }
  render();
}

$('form').addEventListener('submit', (e) => { e.preventDefault(); query(); });
$('items').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  state.item = b.dataset.i; state.tableLimit = 50;
  document.querySelectorAll('#items button').forEach((x) => x.classList.toggle('on', x === b));
  $('dmsg').textContent = '';
  if (state.status === 'ok') render();
});

/* ---------- 엑셀 다운로드 ---------- */
$('dl').addEventListener('click', async () => {
  const msg = $('dmsg');
  const series = state.status === 'ok' ? visibleSeries() : [];
  if (!series.length) { msg.textContent = '내려받을 조회 결과가 없습니다. 먼저 조회해 주세요.'; return; }
  if (typeof ExcelJS === 'undefined') { msg.textContent = '엑셀 라이브러리를 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.'; return; }
  msg.textContent = '엑셀 파일을 만드는 중…';
  try {
    const q = state.query, wb = new ExcelJS.Workbook();
    wb.creator = '농산물 시세 대시보드';
    const bold = { bold: true };

    const s1 = wb.addWorksheet('요약');
    s1.addRow(['지역', q.region]); s1.addRow(['조회 기간', `${q.start} ~ ${q.end}`]);
    s1.addRow(['품목', state.item === 'all' ? '배추, 무' : state.item]);
    s1.addRow(['조회 일시', q.at.toLocaleString('ko-KR')]);
    s1.addRow(['출처', '공공데이터포털 한국농수산식품유통공사 지역별 품목별 도,소매 가격정보 (data.go.kr/data/15156062)']);
    s1.addRow([]);
    const h1 = s1.addRow(['품목', '구분', '품종', '등급', '단위', '최신 조사일', '최신 평균가격(원)', '전 조사일 대비(원)']);
    h1.font = bold;
    series.forEach((s) => { const { last, diff } = latest(s); s1.addRow([s.item, s.se, s.variety, s.grade, s.unit, fmtDate(last.date), last.avg, diff]); });
    s1.columns = [{ width: 12 }, { width: 12 }, { width: 14 }, { width: 10 }, { width: 10 }, { width: 14 }, { width: 18 }, { width: 18 }];
    for (let i = 1; i <= 5; i++) s1.getRow(i).getCell(1).font = bold;

    const s2 = wb.addWorksheet('일별 가격');
    s2.addRow(['조사일', '품목', '구분', '품종', '등급', '평균가격(원)', '최저가격(원)', '최고가격(원)', '단위']).font = bold;
    const keys = new Set(series.map((s) => s.key));
    state.rows.filter((r) => keys.has(seriesKey(r)))
      .sort((a, b) => a.date.localeCompare(b.date) || a.item.localeCompare(b.item, 'ko') || a.se.localeCompare(b.se, 'ko'))
      .forEach((r) => s2.addRow([fmtDate(r.date), r.item, r.se, r.variety, r.grade, r.avg, r.min, r.max, r.unit]));
    s2.columns = [{ width: 12 }, { width: 8 }, { width: 10 }, { width: 14 }, { width: 8 }, { width: 14 }, { width: 14 }, { width: 14 }, { width: 10 }];
    s2.views = [{ state: 'frozen', ySplit: 1 }];

    const s3 = wb.addWorksheet('차트');
    let row = 1;
    for (const [unit, ss] of groupByUnit(series)) {
      const cv = document.createElement('canvas'); cv.width = 900; cv.height = 420;
      const cfg = chartConfig(ss, 'light');
      cfg.plugins = [{ id: 'bg', beforeDraw(c) { const x = c.ctx; x.save(); x.globalCompositeOperation = 'destination-over'; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.restore(); } }];
      cfg.options.plugins.title = { display: true, text: `${[...new Set(ss.map((s) => s.item))].join('·')} 일별 평균가격 (단위: ${unit || '미표기'})`, color: '#222', font: { size: 14 } };
      const chart = new Chart(cv, cfg);
      const png = cv.toDataURL('image/png');
      chart.destroy();
      const id = wb.addImage({ base64: png, extension: 'png' });
      s3.addImage(id, { tl: { col: 0, row: row - 1 }, ext: { width: 900, height: 420 } });
      row += 23;
    }

    const buf = await wb.xlsx.writeBuffer();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = `가격추이_${q.region}_${ymd(q.start)}-${ymd(q.end)}.xlsx`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    msg.textContent = `${a.download} 파일을 내려받았습니다.`;
  } catch (e) {
    msg.textContent = '엑셀 파일을 만들지 못했습니다: ' + e.message;
  }
});

init();
