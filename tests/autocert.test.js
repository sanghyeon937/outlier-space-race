/* 자동 인증 — 공통 규칙(js/autocert.js) · 인증 서버(tools/autocert/Code.gs) · 기록 반영 */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { ROOT, read, load, plain, test } = require('./helpers');

const lib = load(['js/engine.js', 'js/ops.js', 'js/autocert.js']);
const R = lib.Race, C = lib.RaceCert;
const CFG = { startDate: '2026-12-06', startTime: '12:00', days: 11 };
const at = s => Date.parse(s);   // '2026-12-08T14:00:00+09:00'

/* ---------------- 공통 규칙 ---------------- */
test('DAY 계산: 12/6 12:00 출발 ~ 12/16 23:59 마감 (한국 시간)', () => {
  assert.strictEqual(C.dayOf(CFG, at('2026-12-06T11:59:59+09:00')), 0);
  assert.strictEqual(C.dayOf(CFG, at('2026-12-06T12:00:00+09:00')), 1);
  assert.strictEqual(C.dayOf(CFG, at('2026-12-06T23:59:59+09:00')), 1);
  assert.strictEqual(C.dayOf(CFG, at('2026-12-07T00:00:00+09:00')), 2);
  assert.strictEqual(C.dayOf(CFG, at('2026-12-16T23:59:00+09:00')), 11);
  assert.strictEqual(C.dayOf(CFG, at('2026-12-17T00:00:00+09:00')), 0);
  assert.strictEqual(C.dayISO(CFG, 3), '2026-12-08');
  assert.strictEqual(C.dayLabel(CFG, 11), 'DAY 11 · 12.16(수)');
});
test('공개 가능 DAY: DAY n 기록은 다음 날 12:00부터', () => {
  assert.strictEqual(C.revealDay(CFG, at('2026-12-07T11:59:00+09:00')), 0);
  assert.strictEqual(C.revealDay(CFG, at('2026-12-07T12:00:00+09:00')), 1);
  assert.strictEqual(C.revealDay(CFG, at('2026-12-09T03:00:00+09:00')), 2, '12/9 새벽: DAY 2(12/7)까지 공개됨');
  assert.strictEqual(C.revealDay(CFG, at('2026-12-17T12:00:00+09:00')), 11);
  assert.strictEqual(C.revealDay(CFG, at('2026-12-25T12:00:00+09:00')), 11);
});
test('공부 인증 입력 확인: 30분 단위·시간 순서·미래 시각·겹침·하루 8시간', () => {
  const ok = { start: '14:00', end: '16:40', minutes: 150 };
  assert.deepStrictEqual(plain(C.checkStudy(ok, { nowMin: 17 * 60 })), []);
  const has = (form, ctx, word) => assert(C.checkStudy(form, ctx || {}).some(e => e.includes(word)), word + ' 경고 없음: ' + JSON.stringify(plain(C.checkStudy(form, ctx || {}))));
  has({ start: '16:00', end: '15:00', minutes: 30 }, null, '종료 시각이');
  has({ start: '14:00', end: '16:00', minutes: 45 }, null, '30분 단위');
  has({ start: '14:00', end: '15:00', minutes: 90 }, null, '보다 길어요');
  has(ok, { nowMin: 15 * 60 }, '아직 오지 않았');
  has(ok, { others: [{ start: '16:00', end: '18:00', minutes: 120 }] }, '겹쳐요');
  has(ok, { others: [{ start: '06:00', end: '13:00', minutes: 390 }] }, '8시간');
  assert.deepStrictEqual(plain(C.checkStudy(ok, { others: [{ start: '09:00', end: '13:00', minutes: 240 }] })), [], '겹치지 않고 한도 안이면 통과');
});
test('필기본 입력 확인: 과목 필수 · 같은 과목 1건', () => {
  assert(C.checkNote({ subject: '' })[0].includes('과목명'));
  assert(C.checkNote({ subject: '경영 통계' }, { subjects: ['경영통계'] })[0].includes('이미 제출'));
  assert.deepStrictEqual(plain(C.checkNote({ subject: '마케팅' }, { subjects: ['경영통계'] })), []);
});
test('사진 판독 → 승인 / 확인 필요', () => {
  const sub = { id: 'a', day: 3, kind: 'study', start: '14:00', end: '16:30', minutes: 120 };
  const good = [{ ok: true, timestamp: true, date: '2026-12-08', time: '14:03', studying: true },
    { ok: true, timestamp: true, date: '2026-12-08', time: '15:12', studying: true },
    { ok: true, timestamp: true, date: '2026-12-08', time: '16:28', studying: true }];
  assert.strictEqual(C.decide(sub, good, { cfg: CFG }).status, 'approved');
  const bad = (patch, word) => {
    const rs = JSON.parse(JSON.stringify(good)); Object.assign(rs[patch[0]], patch[1]);
    const d = C.decide(sub, rs, { cfg: CFG });
    assert.strictEqual(d.status, 'flagged'); assert(d.reasons.some(r => r.includes(word)), word + ' 사유 없음: ' + d.reasons.join(' / '));
  };
  bad([0, { time: '14:45' }], '시작 사진 14:45');
  bad([2, { time: '15:30' }], '종료 사진');
  bad([1, { time: '19:00' }], '중간 사진');
  bad([1, { timestamp: false }], '타임스탬프');
  bad([0, { date: '2026-12-07' }], '날짜');
  bad([2, { studying: false }], '공부 장면');
  bad([0, { ok: false }], '읽지 못했');
  const long = Object.assign({}, sub, { minutes: 180, start: '14:00', end: '17:00' });
  const rs = JSON.parse(JSON.stringify(good)); rs[0].time = '14:18'; rs[2].time = '16:42';
  const dl = C.decide(long, rs, { cfg: CFG });
  assert(dl.status === 'flagged' && dl.reasons.some(r => r.includes('사진 기준 공부 시간')), '사진 사이 시간보다 순공부를 길게 적으면 확인 필요: ' + dl.reasons.join(' / '));
  const note = { id: 'n', day: 3, kind: 'note' };
  assert.strictEqual(C.decide(note, [{ ok: true, notes: true }], { cfg: CFG }).status, 'approved');
  assert.strictEqual(C.decide(note, [{ ok: true, notes: false }], { cfg: CFG }).status, 'flagged');
  assert.strictEqual(C.decide(sub, good, { cfg: CFG, dupes: ['같은 사진'] }).status, 'flagged', '사진 재사용 의심은 확인 필요');
});
test('같은 사진 다시 쓰기 찾기 (지문 비교) — 나중에 낸 쪽만 표시', () => {
  assert.strictEqual(C.hamming('ffff0000ffff0000', 'ffff0000ffff0000'), 0);
  assert.strictEqual(C.hamming('ffff0000ffff0000', 'ffff0000ffff0001'), 1);
  const a = { id: 'a', kind: 'study', day: 3, teamNo: 1, member: '가', receivedAt: '2026-12-08T08:00:00Z', photos: [{ dhash: '0123456789abcdef' }, { dhash: 'ffffffffffffffff' }, { dhash: 'f0f0f0f0f0f0f0f0' }] };
  const b = { id: 'b', kind: 'study', day: 2, teamNo: 4, member: '민수', status: 'approved', receivedAt: '2026-12-07T08:00:00Z', photos: [{ dhash: '0123456789abcdee' }, { dhash: '0123456789abcdee' }] };
  const c = Object.assign({}, b, { id: 'c', status: 'rejected' });
  const d = C.findDupes(a, [a, b, c]);
  assert.strictEqual(d.length, 1, '같은 제출과의 겹침은 한 번만: ' + d.join(' / ')); assert(d[0].includes('먼저 낸 4팀 민수 DAY 2'));
  assert.strictEqual(C.findDupes(b, [a, b]).filter(x => x.includes('먼저 낸')).length, 0, '먼저 낸 사람은 표시하지 않음');
  assert(C.findDupes(b, [b])[0].includes('시작 사진과 중간 사진이 같은 사진'), '한 제출 안에서 같은 사진 두 번');
});
/* ---------------- 기록 반영 ---------------- */
function raceData() {
  return R.normalize({
    config: CFG, publishedThrough: 2,
    teams: [{ id: 't1', no: 1, name: '우바팸', members: [{ name: '가' }, { name: '나' }, { name: '다' }] },
            { id: 't2', no: 2, name: '', members: [{ name: '라' }] }],
    ledger: [{ id: 'm1', day: 3, team: 't1', type: 'study_solo', member: '가', qty: 7, pts: 70 },
             { id: 'm2', day: 2, team: 't1', type: 'note', member: '나', qty: 1, target: '경영통계', pts: 20 }]
  });
}
const sub = (id, o) => Object.assign({ id, receivedAt: '2026-12-08T05:00:00.000Z', day: 3, teamId: 't1', teamNo: 1, member: '나', kind: 'study', start: '14:00', end: '16:00', minutes: 120, status: 'approved' }, o);
test('승인된 인증 → 기록: 추가 · 다시 해도 겹치지 않음 · 불인정되면 빠짐', () => {
  const d = raceData();
  const subs = [sub('s1'), sub('s2', { status: 'flagged' }), sub('s3', { day: 4 }), sub('s4', { kind: 'note', subject: '마케팅', minutes: 0 })];
  const r1 = C.syncLedger(d, subs, 3);
  assert.deepStrictEqual(plain(r1.report.added.map(x => x.entry.id)), ['cs1', 'cs4']);
  const e1 = r1.ledger.find(e => e.id === 'cs1');
  assert.strictEqual(e1.type, 'study_solo'); assert.strictEqual(e1.qty, 2); assert.strictEqual(e1.pts, 20); assert.strictEqual(e1.member, '나');
  assert.strictEqual(r1.ledger.find(e => e.id === 'cs4').pts, 20);
  assert(!r1.ledger.some(e => e.id === 'cs3'), 'DAY 4는 아직 공개 전이라 넣지 않음');
  assert.strictEqual(d.ledger.length, 2, '원본 데이터는 그대로');
  const d2 = Object.assign({}, d, { ledger: r1.ledger });
  assert.strictEqual(C.syncLedger(d2, subs, 3).report.added.length, 0, '두 번째 실행은 변화 없음');
  subs[0].status = 'rejected';
  const r3 = C.syncLedger(d2, subs, 3);
  assert.deepStrictEqual(plain(r3.report.removed.map(x => x.id)), ['cs1']);
  assert(!r3.ledger.some(e => e.id === 'cs1'));
  const chk = R.checkData(Object.assign({}, d2, { ledger: r1.ledger }));
  assert.deepStrictEqual(plain(chk.errors), []);
});
test('기록 반영: 하루 8시간 한도·필기본 과목 중복·없는 팀', () => {
  const d = raceData();
  const r = C.syncLedger(d, [sub('a', { member: '가', minutes: 120 }), sub('b', { member: '가', start: '18:00', end: '20:00' }),
    sub('c', { kind: 'note', subject: '경영 통계', minutes: 0 }), sub('x', { teamId: 'gone', teamNo: 9 })], 3);
  const a = r.ledger.find(e => e.id === 'ca');
  assert.strictEqual(a.qty, 1, '기존 7시간 + 2시간 → 1시간만 인정'); assert(a.memo.includes('한도'));
  assert(!r.ledger.some(e => e.id === 'cb'), '한도를 다 채운 뒤는 넣지 않음');
  assert(r.report.skipped.some(x => x.sub.id === 'b' && x.why.includes('8시간')));
  assert(r.report.skipped.some(x => x.sub.id === 'c' && x.why.includes('이미')), '운영진이 카톡으로 입력한 같은 과목 필기본과도 겹침 확인');
  assert(r.report.skipped.some(x => x.sub.id === 'x' && x.why.includes('팀이 없어요')));
});
test('DAY 01은 출발 시각(12:00) 이후 시작한 공부만', () => {
  const cfg = raceData().config;
  assert.strictEqual(C.minStart(cfg, 1), 720); assert.strictEqual(C.minStart(cfg, 2), 0);
  const f = { start: '11:30', end: '13:00', minutes: 60 };
  assert.ok(C.checkStudy(f, { minStart: C.minStart(cfg, 1) }).some(x => x.includes('DAY 01은')));
  assert.strictEqual(C.checkStudy(f, { minStart: C.minStart(cfg, 2) }).length, 0);
  assert.strictEqual(C.checkStudy({ start: '12:00', end: '13:00', minutes: 60 }, { minStart: 720 }).length, 0);
  const rd = t => ({ ok: true, timestamp: true, date: '2026-12-06', time: t, studying: true });
  const d1 = C.decide({ kind: 'study', day: 1, start: '11:30', end: '13:00', minutes: 60 }, [rd('11:30'), rd('12:15'), rd('13:00')], { cfg });
  assert.strictEqual(d1.status, 'flagged'); assert.ok(d1.reasons[0].includes('DAY 01은'));
  const ok = C.decide({ kind: 'study', day: 1, start: '12:10', end: '13:40', minutes: 90 }, [rd('12:10'), rd('12:50'), rd('13:40')], { cfg });
  assert.strictEqual(ok.status, 'approved', ok.reasons.join());
});
test('인증 페이지 시작 DAY 전 제출(시험 제출 등)은 기록에 넣지 않음', () => {
  const d = raceData(); d.config.certFrom = 4;
  const r = C.syncLedger(d, [sub('early', { day: 3 }), sub('ok4', { day: 4, member: '다' })], 4);
  assert.deepStrictEqual(plain(r.report.added.map(x => x.entry.id)), ['cok4']);
});
test('팀 보너스 자동: 전원 2시간 · 3일 연속 (한 번만)', () => {
  const d = R.normalize({ config: CFG, teams: [{ id: 't1', no: 1, members: [{ name: '가' }, { name: '나' }] }], ledger: [] });
  [1, 2, 3].forEach(day => ['가', '나'].forEach(m => d.ledger.push({ id: m + day, day, team: 't1', type: 'study_solo', member: m, qty: day === 2 ? 1 : 2, pts: 20 })));
  const b = C.autoBonuses(d, 3);
  assert.deepStrictEqual(plain(b.added.map(e => e.type + e.day)), ['daily2h1', 'daily2h3', 'streak33']);
  assert.strictEqual(b.added[0].pts, 50); assert.strictEqual(b.added[2].pts, 100);
  assert.strictEqual(C.autoBonuses(Object.assign({}, d, { ledger: b.ledger }), 3).added.length, 0, '다시 해도 겹치지 않음');
  assert.deepStrictEqual(plain(R.checkData(Object.assign({}, d, { ledger: b.ledger })).errors), []);
});

/* ---------------- 인증 서버 (Apps Script 코드를 가짜 구글 서비스로 실행) ---------------- */
test('Code.gs가 최신이다 (server.gs·autocert.js를 고쳤으면 node tools/autocert/build.js)', () => {
  const { build } = require(path.join(ROOT, 'tools/autocert/build.js'));
  assert.strictEqual(read('tools/autocert/Code.gs'), build());
});
function server(nowIso) {
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(read('tools/autocert/Code.gs'), ctx, { filename: 'Code.gs' });
  const props = { ADMIN_KEY: 'k'.repeat(40) }, cache = {}, rows = [], files = {};
  let now = Date.parse(nowIso), seq = 0;
  const env = {
    now: () => now, random: () => (seq++ % 97) / 97,
    getProp: k => props[k] || null,
    getJSON: k => props[k] ? JSON.parse(props[k]) : null, setJSON: (k, v) => { props[k] = JSON.stringify(v); },
    cacheGet: k => cache[k] || null, cachePut: (k, v) => { cache[k] = v; },
    list: () => JSON.parse(JSON.stringify(rows)),
    append: o => rows.push(JSON.parse(JSON.stringify(o))),
    update: (id, p) => { const o = rows.find(r => r.id === id); if (!o) return false; Object.assign(o, JSON.parse(JSON.stringify(p))); return true; },
    savePhoto: (day, name, b64, mime) => { const id = 'f' + Object.keys(files).length; files[id] = { mime, data: b64, day }; return id; },
    readPhoto: id => files[id] ? { mime: files[id].mime, data: files[id].data } : null
  };
  const call = req => plain(ctx.handle_(req, env));
  return { call, env, rows, files, cache, setNow: s => { now = Date.parse(s); }, key: props.ADMIN_KEY };
}
const PH = n => Array.from({ length: n }, (_, i) => ({ data: 'AAAA' + i, mime: 'image/jpeg', dhash: '0123456789abcdef' }));
function ready(s) {
  return s.call({ action: 'admin.setup', key: s.key, race: CFG, members: [
    { teamId: 't1', teamNo: 1, name: '가', pin: '111111' }, { teamId: 't1', teamNo: 1, name: '나', pin: '222222' }] });
}
test('인증 서버: 관리자 키 · 준비', () => {
  const s = server('2026-12-08T17:00:00+09:00');
  assert.strictEqual(s.call({ action: 'admin.ping', key: 'wrong' }).ok, false);
  assert.strictEqual(s.call({ action: 'submit', teamId: 't1', member: '가', pin: '111111' }).ok, false, '등록 전에는 접수 안 됨');
  assert.strictEqual(s.call({ action: 'admin.setup', key: s.key, race: CFG, members: [{ teamId: 't1', name: '가', pin: '12' }] }).ok, false, 'PIN은 6자리');
  assert.strictEqual(ready(s).ok, true);
  const p = s.call({ action: 'admin.ping', key: s.key });
  assert.strictEqual(p.members, 2); assert.strictEqual(p.ready, true);
});
test('인증 서버: 공부 인증 접수 · 내 기록', () => {
  const s = server('2026-12-08T17:00:00+09:00'); ready(s);
  const base = { action: 'submit', teamId: 't1', member: '가', pin: '111111', kind: 'study', subject: '경영통계', start: '14:00', end: '16:30', minutes: 120, photos: PH(3) };
  const r = s.call(base);
  assert.strictEqual(r.ok, true, r.error);
  assert.strictEqual(r.item.day, 3); assert.strictEqual(r.item.status, 'pending');
  assert.strictEqual(s.rows.length, 1); assert.strictEqual(Object.keys(s.files).length, 3);
  assert.strictEqual(s.rows[0].photos[0].dhash, '0123456789abcdef');
  assert(!JSON.stringify(s.rows[0]).includes('111111'), 'PIN은 기록에 남지 않음');
  assert(s.call(Object.assign({}, base, { start: '15:00', end: '16:00', minutes: 60 })).error.includes('겹쳐요'));
  assert(s.call(Object.assign({}, base, { start: '10:00', end: '11:00', minutes: 60, photos: PH(2) })).error.includes('3장'));
  assert(s.call(Object.assign({}, base, { start: '17:00', end: '18:00', minutes: 60 })).error.includes('아직 오지 않았'));
  const mine = s.call({ action: 'mine', teamId: 't1', member: '가', pin: '111111' });
  assert.strictEqual(mine.items.length, 1); assert.strictEqual(mine.items[0].photos, 3, '사진 내용은 보내지 않고 장수만');
  assert.strictEqual(s.call({ action: 'mine', teamId: 't1', member: '나', pin: '222222' }).items.length, 0, '남의 기록은 안 보임');
});
test('인증 서버: 기간 밖 · PIN 틀림 · 잠금 · 필기본 중복', () => {
  const s = server('2026-12-06T11:00:00+09:00'); ready(s);
  const note = { action: 'submit', teamId: 't1', member: '나', pin: '222222', kind: 'note', subject: '마케팅', photos: PH(1) };
  assert(s.call(note).error.includes('시작 전'));
  s.setNow('2026-12-17T00:00:10+09:00');
  assert(s.call(note).error.includes('끝났어요'));
  s.setNow('2026-12-09T10:00:00+09:00');
  assert.strictEqual(s.call(note).ok, true);
  assert(s.call(Object.assign({}, note, { subject: ' 마케 팅' })).error.includes('이미 제출'));
  assert(s.call(Object.assign({}, note, { member: '없는사람' })).error.includes('명단에 없는'));
  for (let i = 0; i < 8; i++) assert(s.call(Object.assign({}, note, { pin: '000000' })).error.includes('PIN이 맞지'));
  assert(s.call(Object.assign({}, note, { subject: '회계' })).error.includes('잠겼어요'), '8번 틀리면 맞는 PIN도 잠시 막힘');
});
test('인증 서버: 운영진 목록 · 사진 · 상태 바꾸기', () => {
  const s = server('2026-12-08T17:00:00+09:00'); ready(s);
  s.call({ action: 'submit', teamId: 't1', member: '가', pin: '111111', kind: 'study', start: '14:00', end: '16:00', minutes: 120, photos: PH(3) });
  const list = s.call({ action: 'admin.list', key: s.key, status: ['pending'] });
  assert.strictEqual(list.items.length, 1);
  const it = list.items[0];
  assert.strictEqual(s.call({ action: 'admin.photo', key: s.key, fileId: it.photos[1].fileId }).data, 'AAAA1');
  assert.strictEqual(s.call({ action: 'admin.update', key: s.key, id: it.id, status: 'nope' }).ok, false);
  assert.strictEqual(s.call({ action: 'admin.update', key: s.key, id: it.id, status: 'rejected', reasons: ['종료 사진 없음'], reviewer: '운영진' }).updated, 1);
  const mine = s.call({ action: 'mine', teamId: 't1', member: '가', pin: '111111' }).items[0];
  assert.strictEqual(mine.status, 'rejected'); assert.deepStrictEqual(mine.reasons, ['종료 사진 없음']);
  assert.strictEqual(s.call({ action: 'admin.list', key: s.key, day: 4 }).items.length, 0);
});
