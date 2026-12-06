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
test('공개 가능 DAY: DAY n 기록은 자정(다음 날 0시)부터', () => {
  assert.strictEqual(C.revealDay(CFG, at('2026-12-06T23:59:00+09:00')), 0);
  assert.strictEqual(C.revealDay(CFG, at('2026-12-07T00:00:00+09:00')), 1);
  assert.strictEqual(C.revealDay(CFG, at('2026-12-07T12:00:00+09:00')), 1);
  assert.strictEqual(C.revealDay(CFG, at('2026-12-17T00:01:00+09:00')), 11, '마지막 날도 자정에');
  assert.strictEqual(C.revealDay(CFG, at('2026-12-09T03:00:00+09:00')), 3, '12/9 새벽: DAY 3(12/8)까지 공개됨');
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

/* ---------------- 타이머 인증 ---------------- */
const D3 = t => at('2026-12-08T' + t + ':00+09:00'), D4 = t => at('2026-12-09T' + t + ':00+09:00');
test('타이머 인정 시간: 사진 사이 최대 2시간 · 자정 나눔 · 대회 기간 안만', () => {
  const min = c => c.ms / 60e3;
  assert.strictEqual(min(C.creditShots(CFG, [D3('14:00'), D3('15:30')], null)), 90);
  const long = C.creditShots(CFG, [D3('14:00'), D3('17:30')], null);
  assert.strictEqual(min(long), 120, '3시간 30분 간격 → 2시간만'); assert.deepStrictEqual(plain(long.gaps), [210]);
  assert.strictEqual(min(C.creditShots(CFG, [D3('14:00'), D3('15:50'), D3('17:30')], null)), 210, '중간에 체크하면 모두 인정');
  const night = C.creditShots(CFG, [D3('23:10'), D4('00:40')], null);
  assert.deepStrictEqual(plain(night.byDay), { 3: 50 * 60e3, 4: 40 * 60e3 }, '자정을 넘으면 날짜별로');
  const open = C.creditShots(CFG, [D3('14:00')], D3('14:45'));
  assert.strictEqual(min(open), 45); assert.strictEqual(open.until, D3('16:00'), '체크 없이 16:00까지 인정');
  assert.strictEqual(min(C.creditShots(CFG, [D3('14:00')], D3('19:00'))), 120, '진행 중에도 2시간에서 멈춤');
  assert.strictEqual(min(C.creditShots(CFG, [D3('14:00')], null)), 0, '끝 사진이 없으면 0');
  assert.strictEqual(min(C.creditShots(CFG, [at('2026-12-06T11:30:00+09:00'), at('2026-12-06T12:30:00+09:00')], null)), 30, '출발(12:00) 전은 빼고');
  assert.strictEqual(min(C.creditShots(CFG, [at('2026-12-16T23:00:00+09:00'), at('2026-12-17T00:30:00+09:00')], null)), 60, '대회가 끝난 뒤는 빼고');
});
const tsub = (id, shots, o) => Object.assign({ id, receivedAt: new Date(shots[0]).toISOString(), day: C.dayNo(CFG, shots[0]), teamId: 't1', teamNo: 1, member: '나', kind: 'timer',
  start: '', end: '', minutes: 0, status: 'approved', photos: shots.map((t, i) => ({ fileId: id + i, dhash: '', at: t })) }, o);
test('지금까지의 공부 시간: 진행 중 포함 · 불인정/확인 필요 제외 · 하루 8시간', () => {
  const subs = [tsub('o1', [D3('14:00')], { member: '가', status: 'open' }), tsub('a1', [D3('10:00'), D3('11:30')]),
    sub('f1', { minutes: 120, status: 'pending' }), tsub('x1', [D3('08:00'), D3('09:00')], { status: 'flagged' }),
    tsub('x2', [D3('07:00'), D3('08:00')], { status: 'rejected' }), sub('n1', { kind: 'note', subject: '회계', minutes: 0, status: 'pending' })];
  const st = C.studyState(CFG, subs, D3('15:00'));
  assert.strictEqual(st['t1|가'].days[3], 60); assert.strictEqual(st['t1|가'].on, true); assert.strictEqual(st['t1|가'].until, D3('16:00'));
  assert.strictEqual(st['t1|나'].days[3], 210, '타이머 90분 + 직접 입력 120분'); assert.strictEqual(st['t1|나'].on, false);
  assert.strictEqual(C.studyState(CFG, subs, D3('17:00'))['t1|가'].on, false, '2시간이 지나면 멈춤');
  const live = C.liveTeams(CFG, subs, D3('15:00'));
  assert.deepStrictEqual(plain(live.t1), { on: 1, days: { 3: 270 }, notes: { 3: 1 } });
  // 지난 날은 기록에 들어갈 값(1인 하루 합계를 30분 단위로 내림)
  const past = C.liveTeams(CFG, [tsub('p1', [D3('10:00'), D3('10:50')], { member: '가' }), tsub('p2', [D3('10:00'), D3('11:40')])], D4('09:00'));
  assert.deepStrictEqual(plain(past.t1.days), { 3: 120 }, '50분→30분, 100분→90분');
  // 하루 8시간 한도
  const cap = [tsub('c1', [D3('00:10'), D3('02:10'), D3('04:10'), D3('06:10'), D3('08:10')], { member: '가' }), tsub('c2', [D3('09:00')], { member: '가', status: 'open' })];
  const sc = C.studyState(CFG, cap, D3('09:30'))['t1|가'];
  assert.strictEqual(sc.on, false, '8시간을 채우면 더 올라가지 않음'); assert.strictEqual(C.liveTeams(CFG, cap, D3('09:30')).t1.days[3], 480);
  const near = C.studyState(CFG, [tsub('c3', [D3('01:00'), D3('03:00'), D3('05:00'), D3('07:00'), D3('08:30')], { member: '가' }), tsub('c4', [D3('09:00')], { member: '가', status: 'open' })], D3('09:10'))['t1|가'];
  assert.strictEqual(near.on, true); assert.strictEqual(near.until, D3('09:30'), '한도까지 남은 20분 뒤에 멈춤');
});
test('타이머 → 기록: 팀원·날짜별 한 줄 · 하루 합계 30분 단위 · 다시 해도 그대로 · 승인이 바뀌면 고침', () => {
  const d = raceData();
  const subs = [tsub('a', [D3('10:00'), D3('10:50')]), tsub('b', [D3('13:00'), D3('13:45')]), tsub('c', [D3('16:00'), D3('17:00')], { status: 'pending' }),
    tsub('n', [D3('23:10'), D4('00:40')], { member: '다' }), tsub('s', [D3('09:00'), D3('09:20')], { member: '라', teamId: 't2', teamNo: 2 })];
  const r1 = C.syncLedger(d, subs, 3);
  const e = r1.ledger.find(x => x.id === 'ct3-t1-나');
  assert.strictEqual(e.qty, 1.5, '50분 + 45분 = 95분 → 1시간 30분'); assert.strictEqual(e.pts, 15); assert.strictEqual(e.type, 'study_solo'); assert(e.memo.includes('2회'));
  assert.strictEqual(r1.ledger.find(x => x.id === 'ct3-t1-다').qty, 0.5, '자정 전 50분만 DAY 3 (→ 30분)');
  assert(!r1.ledger.some(x => x.id === 'ct4-t1-다'), 'DAY 4는 아직 공개 전');
  assert(!r1.ledger.some(x => x.id === 'ct3-t2-라'), '하루 합계가 30분이 안 되면 기록 없음');
  assert.strictEqual(r1.report.added.length, 2);
  assert.deepStrictEqual(plain(R.checkData(Object.assign({}, d, { ledger: r1.ledger })).errors), []);
  const d2 = Object.assign({}, d, { ledger: r1.ledger });
  const r2 = C.syncLedger(d2, subs, 3);
  assert.strictEqual(r2.report.added.length + r2.report.updated.length + r2.report.removed.length, 0, '두 번째 실행은 변화 없음');
  subs[2].status = 'approved';   // 16:00~17:00 도 승인
  const r3 = C.syncLedger(d2, subs, 3);
  assert.strictEqual(r3.report.updated.length, 1); assert.strictEqual(r3.ledger.find(x => x.id === 'ct3-t1-나').qty, 2.5, '155분 → 2시간 30분');
  assert.strictEqual(r3.ledger.filter(x => x.id === 'ct3-t1-나').length, 1);
  subs[0].status = subs[1].status = subs[2].status = 'rejected';
  const r4 = C.syncLedger(Object.assign({}, d, { ledger: r3.ledger }), subs, 3);
  assert(!r4.ledger.some(x => x.id === 'ct3-t1-나')); assert.strictEqual(r4.report.removed.length, 1);
  const r5 = C.syncLedger(Object.assign({}, d, { ledger: r1.ledger }), subs.concat([tsub('n2', [D4('09:00'), D4('09:30')], { member: '다' })]), 4);
  assert.strictEqual(r5.ledger.find(x => x.id === 'ct4-t1-다').qty, 1, 'DAY 4: 자정 뒤 40분 + 30분 = 70분 → 1시간');
});
test('타이머 → 기록: 다른 공부 기록과 합쳐 하루 8시간 · 시작 DAY 전은 제외', () => {
  const d = raceData();   // 가: DAY 3에 운영진이 넣은 7시간
  const r = C.syncLedger(d, [tsub('k', [D3('18:00'), D3('20:00')], { member: '가' })], 3);
  const e = r.ledger.find(x => x.id === 'ct3-t1-가');
  assert.strictEqual(e.qty, 1); assert(e.memo.includes('한도'));
  const d2 = raceData(); d2.config.certFrom = 4;
  assert.strictEqual(C.syncLedger(d2, [tsub('k', [D3('18:00'), D3('20:00')])], 4).report.added.length, 0);
  // 이미 들어간 기록은, 다시 계산하는 범위(시작 DAY ~ 공개 가능 DAY) 밖이면 건드리지 않는다
  const d3 = raceData(), subs = [tsub('k', [D3('18:00'), D3('19:00')])];
  d3.ledger = C.syncLedger(d3, subs, 3).ledger;
  assert(d3.ledger.some(x => x.id === 'ct3-t1-나'));
  assert.strictEqual(C.syncLedger(d3, subs, 2).report.removed.length, 0, '공개 가능 DAY를 앞당겨 돌려도 빠지지 않음');
  d3.config.certFrom = 4;
  assert.strictEqual(C.syncLedger(d3, subs, 3).report.removed.length, 0, '시작 DAY를 나중으로 바꿔도 빠지지 않음');
});
test('타이머 사진 판독: 공부 장면 · 사진 간격', () => {
  const ok = { ok: true, studying: true }, s2 = tsub('t', [D3('14:00'), D3('15:30')], { status: 'pending' });
  const d = C.decide(s2, [ok, ok], { cfg: CFG });
  assert.strictEqual(d.status, 'approved'); assert.deepStrictEqual(plain(d.notes), []);
  assert(C.decide(s2, [ok, { ok: true, studying: false }], { cfg: CFG }).reasons[0].includes('끝 사진이 공부 장면'));
  assert(C.decide(s2, [{ ok: false }, ok], { cfg: CFG }).reasons[0].includes('시작 사진을 읽지'));
  const mid = C.decide(tsub('t', [D3('14:00'), D3('17:00')], { status: 'pending' }), [ok, ok], { cfg: CFG });
  assert.strictEqual(mid.status, 'approved'); assert(mid.notes[0].includes('3시간') && mid.notes[0].includes('2시간만 인정'));
  const far = C.decide(tsub('t', [D3('14:00'), D3('15:00'), D3('20:00')], { status: 'pending' }), [ok, ok, ok], { cfg: CFG });
  assert.strictEqual(far.status, 'flagged'); assert(far.reasons[0].includes('체크 사진 1과 다음 사진 사이가 5시간'));
  assert(C.decide(tsub('t', [D3('14:00')], { status: 'pending' }), [ok], { cfg: CFG }).reasons[0].includes('끝 사진이 없어요'));
  assert.strictEqual(C.decide(s2, [ok, ok], { cfg: CFG, dupes: ['같은 사진'] }).status, 'flagged');
  // 사진에 들어 있는 촬영 시각이 보낸 시각과 다르면(미리 찍어 둔 사진) 확인 필요
  const exif = tsub('t', [D3('14:00'), D3('15:30')], { status: 'pending' });
  exif.photos[0].shotAt = '2026-12-08T14:00:10'; exif.photos[1].shotAt = '2026-12-08T15:12:00';
  assert.strictEqual(C.decide(exif, [ok, ok], { cfg: CFG }).status, 'approved', '20분 안이면 통과');
  exif.photos[1].shotAt = '2026-12-08T13:05:00';
  const old = C.decide(exif, [ok, ok], { cfg: CFG });
  assert.strictEqual(old.status, 'flagged'); assert(old.reasons[0].includes('끝 사진의 촬영 시각(13:05)이 보낸 시각(15:30)과 달라요'), old.reasons[0]);
});
test('타이머 사진 다시 쓰기: 본인 책상 사진은 완전히 같을 때만, 남의 사진은 비슷해도', () => {
  const ph = (...h) => h.map((x, i) => ({ fileId: 'f' + i, dhash: x, at: D3('1' + i + ':00') }));
  const mine1 = Object.assign(tsub('m1', [D3('09:00'), D3('10:00')]), { photos: ph('00000000000000ff', '0000000000000ff0') });
  const mine2 = Object.assign(tsub('m2', [D3('13:00'), D3('14:00')]), { photos: ph('00000000000000fc', '00000000000000f3') });   // 같은 책상(서로 2~4비트 차이)
  assert.deepStrictEqual(plain(C.findDupes(mine2, [mine1, mine2])), [], '같은 책상을 다시 찍은 것은 표시하지 않음');
  const copy = Object.assign(tsub('m3', [D3('15:00'), D3('16:00')]), { photos: ph('00000000000000ff', '00000000000000ff') });
  const dc = C.findDupes(copy, [mine1, copy]);
  assert(dc.some(x => x.includes('시작 사진과 끝 사진이 같은 사진')) && dc.some(x => x.includes('먼저 낸 1팀 나')), dc.join(' / '));
  const other = Object.assign(tsub('o1', [D3('17:00'), D3('18:00')], { member: '가' }), { photos: ph('00000000000000fd', '1111111111111111') });
  assert(C.findDupes(other, [mine1, other])[0].includes('먼저 낸 1팀 나'), '다른 사람 사진과 거의 같으면 표시');
});
test('개인 링크: 팀·이름·PIN을 담고 되읽기', () => {
  const t = C.tokenOf('t-3', '안 상현', '012345');
  assert(/^[A-Za-z0-9_-]+$/.test(t));
  assert.deepStrictEqual(plain(C.tokenRead(t)), { teamId: 't-3', member: '안 상현', pin: '012345' });
  assert.strictEqual(C.tokenRead('아님'), null); assert.strictEqual(C.tokenRead(t.slice(0, 9)), null); assert.strictEqual(C.tokenRead(''), null);
});

/* ---------------- 인증 서버 (Apps Script 코드를 가짜 구글 서비스로 실행) ---------------- */
test('Code.gs가 최신이다 (server.gs·autocert.js를 고쳤으면 node tools/autocert/build.js)', () => {
  const { build } = require(path.join(ROOT, 'tools/autocert/build.js'));
  assert.strictEqual(read('tools/autocert/Code.gs'), build());
});
function server(nowIso) {
  const ctx = { console }; ctx.globalThis = ctx; vm.createContext(ctx);
  vm.runInContext(read('tools/autocert/Code.gs'), ctx, { filename: 'Code.gs' });
  const props = { ADMIN_KEY: 'k'.repeat(40) }, cache = {}, rows = [], files = {}, stat = { locks: 0, lists: 0 };
  let now = Date.parse(nowIso), seq = 0;
  const env = {
    now: () => now, random: () => (seq++ % 97) / 97,
    getProp: k => props[k] || null,
    getJSON: k => props[k] ? JSON.parse(props[k]) : null, setJSON: (k, v) => { props[k] = JSON.stringify(v); },
    cacheGet: k => (cache[k] && cache[k].exp > now) ? cache[k].v : null,
    cachePut: (k, v, sec) => { cache[k] = { v, exp: now + (sec || 600) * 1000 }; },
    cacheDel: k => { delete cache[k]; },
    lock: fn => { stat.locks++; return fn(); },
    list: () => { stat.lists++; return JSON.parse(JSON.stringify(rows)); },
    append: o => rows.push(JSON.parse(JSON.stringify(o))),
    update: (id, p) => { const o = rows.find(r => r.id === id); if (!o) return false; Object.assign(o, JSON.parse(JSON.stringify(p))); return true; },
    savePhoto: (day, name, b64, mime) => { const id = 'f' + Object.keys(files).length; files[id] = { mime, data: b64, day }; return id; },
    readPhoto: id => files[id] ? { mime: files[id].mime, data: files[id].data } : null
  };
  const call = req => plain(ctx.handle_(req, env));
  return { call, env, rows, files, cache, stat, setNow: s => { now = Date.parse(s); }, key: props.ADMIN_KEY };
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

/* ---------------- 인증 서버: 타이머 · 우리 팀 · 실시간 ---------------- */
const ME = { teamId: 't1', member: '가', pin: '111111' }, YOU = { teamId: 't1', member: '나', pin: '222222' };
const shot = h => ({ data: 'AAAA', mime: 'image/jpeg', dhash: h || 'aaaaaaaaaaaaaaaa' });
const T = (s, op, who, h) => s.call(Object.assign({ action: 'timer.' + op, photo: shot(h) }, who || ME));
test('인증 서버: 버전 · 타이머 시작 → 체크 → 끝', () => {
  const s = server('2026-12-08T14:00:00+09:00'); ready(s);
  assert.strictEqual(s.call({ action: 'ping' }).v, 2);
  assert(s.call(Object.assign({ action: 'timer.start' }, ME)).error.includes('사진'));
  const a = T(s, 'start');
  assert.strictEqual(a.ok, true, a.error); assert.strictEqual(a.item.status, 'open'); assert.strictEqual(a.item.kind, 'timer');
  assert.deepStrictEqual(a.item.shots, [D3('14:00')]); assert.strictEqual(a.item.start, '14:00'); assert.strictEqual(a.now, D3('14:00'));
  const dup = T(s, 'start');
  assert(dup.error.includes('이미 진행 중')); assert.strictEqual(dup.item.id, a.item.id, '진행 중인 기록을 함께 돌려줌');
  assert(T(s, 'check', YOU).error.includes('진행 중인 공부가 없어요'));
  s.setNow('2026-12-08T15:10:00+09:00');
  assert.strictEqual(T(s, 'check').item.shots.length, 2);
  s.setNow('2026-12-08T16:25:30+09:00');
  const z = T(s, 'stop');
  assert.strictEqual(z.item.status, 'pending'); assert.strictEqual(z.item.minutes, 145); assert.strictEqual(z.item.end, '16:25');
  assert.strictEqual(s.rows.length, 1); assert.strictEqual(s.rows[0].photos.length, 3); assert.strictEqual(Object.keys(s.files).length, 3);
  assert.strictEqual(s.rows[0].photos[2].at, at('2026-12-08T16:25:30+09:00'), '시각은 서버가 받은 시각');
  assert(!JSON.stringify(s.rows[0]).includes('111111'));
  assert.strictEqual(T(s, 'start').ok, true, '끝낸 뒤에는 다시 시작할 수 있음');
  assert.strictEqual(s.call(Object.assign({ action: 'timer.nope', photo: shot() }, ME)).ok, false);
  // 전송이 끊겨 같은 체크 사진을 다시 보내면 한 번만 기록
  s.setNow('2026-12-08T17:00:00+09:00'); T(s, 'check', ME, 'bbbbbbbbbbbbbbbb');
  s.setNow('2026-12-08T17:00:20+09:00');
  const again = T(s, 'check', ME, 'bbbbbbbbbbbbbbbb');
  assert.strictEqual(again.ok, true); assert.strictEqual(again.item.shots.length, 2, '같은 사진을 2분 안에 다시 보내면 추가하지 않음');
  s.setNow('2026-12-08T17:05:00+09:00');
  assert.strictEqual(T(s, 'check', ME, 'cccccccccccccccc').item.shots.length, 3);
  // 촬영 시각은 운영진 확인용으로 함께 저장, 팀원 화면에는 보내지 않음
  s.call(Object.assign({ action: 'timer.check', photo: Object.assign(shot('dddddddddddddddd'), { shotAt: '2026-12-08T17:04:59.123' }) }, ME));
  assert.strictEqual(s.rows[1].photos[3].shotAt, '2026-12-08T17:04:59');
});
test('인증 서버: 모든 응답에 버전이 붙는다 (페이지가 예전 서버와 구별)', () => {
  const s = server('2026-12-08T14:00:00+09:00'); ready(s);
  [{ action: 'ping' }, { action: 'nope' }, { action: 'team', teamId: 't1', member: '가', pin: '000000' }, { action: 'admin.list', key: 'x' }, { action: 'live' }, Object.assign({ action: 'mine' }, ME)]
    .forEach(q => assert.strictEqual(s.call(q).v, 2, q.action));
});
test('인증 서버: 타이머 — 기간 밖 · 1분 미만 · 취소 · 하루 한도', () => {
  const s = server('2026-12-06T11:50:00+09:00'); ready(s);
  assert(T(s, 'start').error.includes('시작 전'));
  s.setNow('2026-12-08T14:00:00+09:00');
  T(s, 'start'); s.setNow('2026-12-08T14:00:40+09:00');
  const quick = T(s, 'stop');
  assert.strictEqual(quick.item.status, 'rejected'); assert(quick.item.reasons[0].includes('1분'));
  T(s, 'start'); s.setNow('2026-12-08T14:20:00+09:00');
  const c = s.call(Object.assign({ action: 'timer.cancel' }, ME));
  assert.strictEqual(c.item.status, 'rejected'); assert(c.item.reasons[0].includes('취소'));
  assert(s.call(Object.assign({ action: 'timer.cancel' }, ME)).error.includes('진행 중인 공부가 없어요'));
  // 하루 8시간을 채운 뒤에는 시작할 수 없음
  s.rows.push(tsub('full', [D3('00:10'), D3('02:10'), D3('04:10'), D3('06:10'), D3('08:10')], { member: '가', status: 'approved' }));
  assert(T(s, 'start').error.includes('8시간'));
  s.setNow('2026-12-17T00:00:30+09:00');
  assert(T(s, 'start', YOU).error.includes('끝났어요'));
});
test('인증 서버: 끝 사진 없이 12시간이 지나면 마지막 사진까지만 인정하고 닫음', () => {
  const s = server('2026-12-08T20:00:00+09:00'); ready(s);
  T(s, 'start');                                   // 가: 시작만
  T(s, 'start', YOU); s.setNow('2026-12-08T21:00:00+09:00'); T(s, 'check', YOU);   // 나: 시작 + 체크
  s.setNow('2026-12-09T07:30:00+09:00');
  assert.strictEqual(s.call(Object.assign({ action: 'team' }, ME)).items[0].status, 'open', '아직 12시간 전');
  s.setNow('2026-12-09T08:30:00+09:00');
  const mine = s.call(Object.assign({ action: 'team' }, ME)).items[0];
  assert.strictEqual(mine.status, 'rejected'); assert(mine.reasons[0].includes('끝 사진이 없어서'));
  assert.strictEqual(s.rows[1].status, 'open', '남의 기록은 건드리지 않음 (그 사람이 열거나 운영진 목록에서 닫힘)');
  s.setNow('2026-12-09T09:30:00+09:00');
  const late = T(s, 'stop', YOU);
  assert(late.error.includes('오래된 공부 기록'));
  assert.strictEqual(s.rows[1].status, 'pending'); assert.strictEqual(s.rows[1].minutes, 60); assert.strictEqual(s.rows[1].end, '21:00');
  assert.strictEqual(T(s, 'start', YOU).ok, true);
  // 운영진 목록을 볼 때도 닫힘
  const s2 = server('2026-12-08T20:00:00+09:00'); ready(s2); T(s2, 'start');
  s2.setNow('2026-12-09T10:00:00+09:00');
  assert.strictEqual(s2.call({ action: 'admin.list', key: s2.key }).items[0].status, 'rejected');
  // 닫히기 전에 다시 시작하면: 예전 것을 닫고 새로 시작
  const s3 = server('2026-12-08T20:00:00+09:00'); ready(s3); T(s3, 'start');
  s3.setNow('2026-12-09T10:00:00+09:00');
  assert.strictEqual(T(s3, 'start').ok, true); assert.deepStrictEqual(s3.rows.map(r => r.status), ['rejected', 'open']);
});
test('인증 서버: 자정을 넘긴 타이머 · 직접 입력과 시간 겹침', () => {
  const s = server('2026-12-08T23:10:00+09:00'); ready(s);
  T(s, 'start'); s.setNow('2026-12-09T00:40:00+09:00');
  const z = T(s, 'stop');
  assert.strictEqual(z.item.minutes, 90); assert.strictEqual(z.item.day, 3);
  const base = Object.assign({ action: 'submit', kind: 'study', photos: PH(3) }, ME);
  s.setNow('2026-12-09T02:00:00+09:00');
  assert(s.call(Object.assign({}, base, { start: '00:10', end: '01:10', minutes: 60 })).error.includes('00:00~00:40 공부와 시간이 겹쳐요'));
  assert.strictEqual(s.call(Object.assign({}, base, { start: '00:50', end: '01:50', minutes: 60 })).ok, true);
  // 진행 중인 타이머와도 겹치면 안 됨
  s.setNow('2026-12-09T10:00:00+09:00'); T(s, 'start'); s.setNow('2026-12-09T11:00:00+09:00');
  assert(s.call(Object.assign({}, base, { start: '10:30', end: '11:00', minutes: 30 })).error.includes('겹쳐요'));
});
test('인증 서버: 우리 팀 현황 — 같은 팀만 · 공부 중 · 오늘 시간', () => {
  const s = server('2026-12-08T14:00:00+09:00');
  s.call({ action: 'admin.setup', key: s.key, race: CFG, members: [
    { teamId: 't1', teamNo: 1, name: '가', pin: '111111' }, { teamId: 't1', teamNo: 1, name: '나', pin: '222222' }, { teamId: 't2', teamNo: 2, name: '라', pin: '333333' }] });
  T(s, 'start'); T(s, 'start', { teamId: 't2', member: '라', pin: '333333' });
  s.call(Object.assign({ action: 'submit', kind: 'note', subject: '회계', photos: PH(1) }, YOU));
  s.setNow('2026-12-08T14:30:00+09:00');
  const t = s.call(Object.assign({ action: 'team' }, YOU));
  assert.strictEqual(t.ok, true, t.error); assert.strictEqual(t.v, 2); assert.strictEqual(t.now, D3('14:30')); assert.strictEqual(t.mode, 'off');
  assert.deepStrictEqual(t.members.map(m => m.name), ['가', '나'], '우리 팀만');
  const ga = t.members[0];
  assert.strictEqual(ga.on, true); assert.strictEqual(ga.days[3], 30); assert.strictEqual(ga.since, D3('14:00')); assert.strictEqual(ga.until, D3('16:00'));
  assert.strictEqual(t.members[1].on, false); assert.deepStrictEqual(t.notes, { 3: 1 });
  assert.strictEqual(t.items.length, 1, '내 기록만'); assert.strictEqual(t.items[0].kind, 'note');
  assert(!JSON.stringify(t).includes('111111') && !JSON.stringify(t).includes('fileId'), 'PIN·사진은 보내지 않음');
  assert(s.call({ action: 'team', teamId: 't1', member: '나', pin: '000000' }).error.includes('PIN'));
});
test('인증 서버: 실시간 요약 — 끄기 / 공부 중 인원만 / 실시간 위치 · 30초 저장', () => {
  const s = server('2026-12-08T14:00:00+09:00'); ready(s);
  T(s, 'start');
  assert.deepStrictEqual(Object.keys(s.call({ action: 'live' })).sort(), ['mode', 'now', 'ok', 'served', 'v'], '꺼져 있으면 팀 정보 없음');
  assert.strictEqual(s.call({ action: 'admin.live', key: s.key, mode: 'everything' }).ok, false);
  assert.strictEqual(s.call({ action: 'admin.live', key: 'wrong', mode: 'engine' }).ok, false);
  assert.strictEqual(s.call({ action: 'admin.live', key: s.key, mode: 'engine' }).mode, 'engine');
  assert.strictEqual(s.call({ action: 'admin.ping', key: s.key }).mode, 'engine');
  s.setNow('2026-12-08T14:30:00+09:00');
  const e = s.call({ action: 'live' });
  assert.strictEqual(e.mode, 'engine'); assert.deepStrictEqual(e.teams, { t1: { on: 1 } }, '엔진만: 공부 중 인원 수만');
  s.call({ action: 'admin.live', key: s.key, mode: 'position' });
  const p = s.call({ action: 'live' });
  assert.deepStrictEqual(p.teams, { t1: { on: 1, days: { 3: 30 }, notes: {} } });
  assert(!JSON.stringify(p).includes('가'), '이름은 보내지 않음');
  // 30초 동안은 저장해 둔 요약 (시트를 다시 읽지 않음), served 만 지금 시각
  const n0 = s.stat.lists; s.setNow('2026-12-08T14:30:20+09:00');
  const c = s.call({ action: 'live' });
  assert.strictEqual(s.stat.lists, n0); assert.strictEqual(c.now, D3('14:30')); assert.strictEqual(c.served, D3('14:30') + 20000);
  s.setNow('2026-12-08T14:30:40+09:00');
  assert.strictEqual(s.call({ action: 'live' }).teams.t1.days[3], 30 + 40 / 60 > 30.66 ? 30.67 : 0, '30초가 지나면 새로 계산');
  // 기록이 바뀌면 바로 새로 계산
  s.setNow('2026-12-08T14:31:00+09:00'); T(s, 'start', YOU);
  assert.strictEqual(s.call({ action: 'live' }).teams.t1.on, 2);
  const it = s.rows[1];
  s.call({ action: 'admin.update', key: s.key, id: it.id, status: 'rejected', reasons: ['x'] });
  assert.strictEqual(s.call({ action: 'live' }).teams.t1.on, 1, '운영진이 불인정하면 빠짐');
});
test('인증 서버: 진행 중인 타이머는 운영진이 강제 종료만 할 수 있다', () => {
  const s = server('2026-12-08T14:00:00+09:00'); ready(s);
  const id = T(s, 'start').item.id;
  assert.strictEqual(s.call({ action: 'admin.update', key: s.key, id, status: 'approved', reasons: [] }).updated, 0, '진행 중에는 승인할 수 없음');
  assert.strictEqual(s.rows[0].status, 'open');
  assert.strictEqual(s.call({ action: 'admin.update', key: s.key, id, status: 'rejected', reasons: ['운영진이 종료'] }).updated, 1);
  assert.strictEqual(s.rows[0].status, 'rejected');
  assert(T(s, 'stop').error.includes('진행 중인 공부가 없어요'));
});
test('인증 서버: 읽기 요청은 잠그지 않고, 기록을 바꿀 때만 잠금', () => {
  const s = server('2026-12-08T14:00:00+09:00'); ready(s);
  const l0 = s.stat.locks;
  s.call({ action: 'ping' }); s.call({ action: 'live' }); s.call(Object.assign({ action: 'mine' }, ME)); s.call(Object.assign({ action: 'team' }, ME));
  s.call({ action: 'admin.list', key: s.key }); s.call({ action: 'admin.ping', key: s.key });
  assert.strictEqual(s.stat.locks, l0, '읽기만 하는 요청');
  T(s, 'start'); assert.strictEqual(s.stat.locks, l0 + 1);
  s.setNow('2026-12-08T15:00:00+09:00'); T(s, 'stop'); assert.strictEqual(s.stat.locks, l0 + 2);
  s.setNow('2026-12-08T18:00:00+09:00');
  s.call(Object.assign({ action: 'submit', kind: 'study', start: '16:00', end: '17:00', minutes: 60, photos: PH(3) }, ME));
  assert.strictEqual(s.stat.locks, l0 + 3);
  assert(s.call(Object.assign({ action: 'submit', kind: 'study', start: '16:30', end: '17:30', minutes: 60, photos: PH(3) }, ME)).error.includes('겹쳐요'));
  assert.strictEqual(s.stat.locks, l0 + 3, '접수되지 않는 요청은 잠그지 않음');
});
