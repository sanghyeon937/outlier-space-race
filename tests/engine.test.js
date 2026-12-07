/* 점수 규칙 엔진 (js/engine.js) */
'use strict';
const assert = require('assert');
const { load, plain, test, read } = require('./helpers');
const R = load(['js/engine.js']).Race;

const T = [{ id: 'a', no: 1, members: [{ name: 'x' }] }, { id: 'b', no: 2 }];
let seq = 0;
const e = (day, team, type, o = {}) => { const x = { id: 'e' + (++seq), day, team, type, ...o }; x.pts = R.entryPoints(x); return x; };

test('개인 공부: 30분 단위 · 1인 하루 8시간 한도', () => {
  const d = { teams: T, ledger: [e(1, 'a', 'study_solo', { member: 'x', qty: 6 })] };
  assert(R.validate(d, e(1, 'a', 'study_solo', { member: 'x', qty: 2.5 })).some(w => w.includes('한도 초과')));
  assert.strictEqual(R.validate(d, e(1, 'a', 'study_solo', { member: 'x', qty: 2 })).length, 0);
  assert(R.validate(d, e(1, 'a', 'study_solo', { member: 'x', qty: 0.3 })).some(w => w.includes('단위')));
  assert.strictEqual(R.entryPoints({ type: 'study_solo', qty: 1.5 }), 15);
});

test('1회성 보너스는 팀마다 한 번', () => {
  const d = { teams: T, ledger: [e(1, 'a', 'meal')] };
  assert.strictEqual(R.validate(d, e(3, 'a', 'meal')).length, 1);
  assert.strictEqual(R.validate(d, e(3, 'b', 'meal')).length, 0);
});

test('블랙홀: 진입 후 체류 · 탈출 에너지는 개인 공부만 · 성공/실패', () => {
  const d = { teams: T, publishedThrough: 4, ledger: [e(1, 'a', 'adjust', { pts: 1800 }), e(1, 'a', 'bh_enter'), e(2, 'a', 'study_solo', { member: 'x', qty: 5 }), e(3, 'a', 'bh_escape'),
    e(1, 'b', 'adjust', { pts: 1750 }), e(1, 'b', 'bh_enter'), e(2, 'b', 'note', { qty: 1 }), e(3, 'b', 'bh_fail')] };
  const m = R.compute(d), A = k => m.snapshots[k].byId.a, B = k => m.snapshots[k].byId.b;
  assert.strictEqual(A(1).ly, 175); assert.strictEqual(A(1).bh, 'trapped'); assert.strictEqual(A(1).pendingLy, 5);
  assert.strictEqual(A(2).ly, 175); assert.strictEqual(A(2).bhProgress, 5);
  assert.strictEqual(A(3).ly, 185); assert.strictEqual(A(3).bh, 'escaped');
  assert.strictEqual(B(2).bhProgress, 0);
  assert.strictEqual(B(3).ly, 172); assert.strictEqual(B(3).bh, 'failed');
  assert(m.snapshots[1].revealed && !R.compute({ teams: T, ledger: [] }).snapshots[0].revealed);
  assert(m.snapshots[1].events.some(x => x.kind === 'blackhole'));
});

test('비밀 구역은 미리 새지 않고, 종강 행성 최초 착륙은 한 번만', () => {
  const d = { teams: T, ledger: [e(1, 'a', 'adjust', { pts: 1850 }), e(2, 'a', 'adjust', { pts: 1250 }), e(2, 'b', 'adjust', { pts: 3050 })] };
  const m = R.compute(d);
  assert(!m.snapshots[1].events.some(x => x.text.includes('블랙홀')));
  assert.strictEqual(m.snapshots[2].events.filter(x => x.kind === 'goal' && x.text.includes('최초')).length, 1);
  assert.strictEqual(R.compute({ ...d, publishedThrough: 1 }).maxDay, 1);
});

test('동점은 같은 순위', () => {
  const m = R.compute({ teams: T, ledger: [e(1, 'a', 'teamname'), e(1, 'b', 'teamname')] });
  assert.deepStrictEqual(plain(m.snapshots[1].rows.map(r => r.rank)), [1, 1]);
});

test('기본 설정 · 구역 · 탐사선', () => {
  const m = R.compute({ teams: [{ id: 'x', no: 3 }, { id: 'y', no: 1, ship: 'pink' }], ledger: [] });
  assert.strictEqual(m.config.goal, 300); assert.strictEqual(m.zones.length, 13); assert.strictEqual(m.zones[12].d, 300); assert.strictEqual(m.zones[7].d, 175);
  assert.strictEqual(R.shipOf({ no: 3 }).id, R.SHIPS[2].id); assert.strictEqual(R.shipOf({ no: 1, ship: 'pink' }).id, 'pink'); assert.strictEqual(R.shipOf({ no: 12 }).id, R.SHIPS[1].id);
});

test('행성 지도: 모든 행성에 그림 · 순서대로 · 종강 행성 = 목적지 · 블랙홀 위치', () => {
  const fs = require('fs'), path = require('path');
  let prev = -1;
  R.ZONES.forEach(z => {
    assert(z.img, z.ko + ': 행성 그림(img)이 없습니다');
    assert(fs.existsSync(path.join(__dirname, '..', 'assets/planets', z.img + '.webp')), z.ko + ': assets/planets/' + z.img + '.webp 없음');
    assert(z.d > prev, '행성은 거리순이어야 합니다: ' + z.ko); prev = z.d;
  });
  assert.strictEqual(R.DEFAULT_CONFIG.goal, R.ZONES[R.ZONES.length - 1].d);
  assert.strictEqual(R.DEFAULT_CONFIG.blackhole.at, R.ZONES.find(z => z.en === 'BLACK HOLE').d);
});

test('race.js·옛 작업본이 지도와 규칙을 덮어쓰지 못한다 (12/6 행성 사라짐 재발 방지)', () => {
  // 12/6에 실제로 게시됐던 모양: 600광년 지도, 그림 없는 행성 목록, 블랙홀 350
  const oldZones = R.ZONES.map((z, i) => ({ d: i * 50, en: z.en, ko: z.ko, desc: z.desc }));
  const stale = { config: { goal: 600, pointsPerLy: 5, blackhole: { at: 350, escapePoints: 10, hours: 1 }, startTime: '12:00' }, zones: oldZones,
    teams: T, ledger: [e(1, 'a', 'study_solo', { member: 'x', qty: 3 })] };
  const n = R.normalize(plain(stale));
  assert.strictEqual(n.config.goal, 300); assert.strictEqual(n.config.pointsPerLy, 10);
  assert.deepStrictEqual(plain(n.config.blackhole), { at: 175, escapePoints: 50, hours: 48 });
  assert.deepStrictEqual(plain(n.zones), plain(R.ZONES));
  const m = R.compute(stale);
  assert(m.zones.every(z => z.img), '모든 행성에 그림');
  assert.strictEqual(m.snapshots[1].rows.find(r => r.id === 'a').ly, 3);   // 30점 = 3광년 (10점 = 1광년 고정)
  assert.strictEqual(n.config.startTime, '12:00');                         // 운영 설정은 그대로
  // 예전 버전이 쓰던 값(season, links.apply)은 정리되고 나머지 링크는 그대로
  const old = R.normalize({ config: { season: '옛 이름', links: { apply: 'https://forms.gle/x', openChat: 'https://open.kakao.com/o/a' } } });
  assert(!('season' in old.config) && !('apply' in old.config.links));
  assert.strictEqual(old.config.links.openChat, 'https://open.kakao.com/o/a');
});

test('항해 일지 문구: 날짜 · 0광년 팀은 메달 없음 · 구역 이동은 팀당 한 줄 · 선두 표시', () => {
  const base = { config: { startDate: '2026-12-06' }, teams: [{ id: 'a', no: 1, name: '우주먼지' }, { id: 'b', no: 2 }, { id: 'c', no: 3 }] };
  // 첫날 아무도 점수가 없을 때
  let txt = R.dailyLogText(R.compute({ ...base, ledger: [], publishedThrough: 1 }), 1);
  assert(txt.includes('DAY 01 · 12.6(일) — 우주 탐사 항해 일지'), txt);
  assert(!txt.includes('🥇') && txt.includes('· 1팀 우주먼지: 0광년'), txt);
  assert(txt.includes('DAY 01 탐사 기록') && !txt.includes('오늘의') && txt.includes('종강 행성까지 300광년.'), txt);
  // 하루에 여러 구역을 지나면 한 줄로
  const L = [e(1, 'a', 'study_solo', { member: 'x', qty: 8 }), e(1, 'a', 'meal'), e(1, 'a', 'streak_all'), e(1, 'a', 'teamname'), e(1, 'a', 'planet_first', { target: '카페인 행성' }), e(1, 'b', 'study_solo', { member: 'y', qty: 3 })];
  const m = R.compute({ ...base, ledger: L });
  const zone = m.snapshots[1].events.filter(x => x.team && x.team.id === 'a' && (x.kind === 'zone' || x.kind === 'goal')).map(x => x.text);
  assert.deepStrictEqual(plain(zone), ['1팀, 달 탐사 기지·카페인 행성 지나 소행성 지대 도착']);
  txt = R.dailyLogText(m, 1);
  assert(txt.includes('1팀, 카페인 행성 최초 도달 (+10광년)') && !txt.includes('행성 특별 행성'), txt);
  assert(txt.includes('🥇 1팀 우주먼지: 75광년') && txt.includes('🥈 2팀: 3광년') && txt.includes('· 3팀: 0광년'), txt);
  assert(txt.includes('선두 1팀, 종강 행성까지 225광년 남음.'), txt);
  assert(R.dailyLogText(m, 1).includes('2팀, 달 탐사 기지') === false);   // 3광년은 아직 25광년 전
});

test('공식 규칙 점수: 필기본 20 · 밥 200 · 매일 인증 350 · PVP ±50', () => {
  assert.strictEqual(R.entryPoints({ type: 'note', qty: 1 }), 20);
  assert.strictEqual(R.entryPoints({ type: 'meal' }), 200); assert.strictEqual(R.entryPoints({ type: 'streak_all' }), 350);
  assert.strictEqual(R.entryPoints({ type: 'pvp' }), -50); assert.strictEqual(R.entryPoints({ type: 'pvp_loot' }), 50);
  assert(!R.TYPES.streak7);
});

test('필기본: 팀원마다 전공과목당 1건', () => {
  const d = { teams: [{ id: 'a', no: 1, members: [{ name: 'x' }, { name: 'y' }] }, { id: 'b', no: 2 }], ledger: [e(1, 'a', 'note', { member: 'x', qty: 1, target: '회계 원리' })] };
  assert(R.validate(d, e(5, 'a', 'note', { member: 'x', qty: 1, target: '회계원리' })).some(w => w.includes('이미')));
  assert.strictEqual(R.validate(d, e(1, 'a', 'note', { member: 'x', qty: 1, target: '마케팅' })).length, 0);
  assert.strictEqual(R.validate(d, e(2, 'a', 'note', { member: 'y', qty: 1, target: '회계원리' })).length, 0);
  assert(R.validate(d, e(2, 'a', 'note', { member: 'y', qty: 1 })).some(w => w.includes('과목명')));
});

test('PVP: 신고한 팀 필수 · 적발 -50 / 신고 +50 한 쌍', () => {
  const d = { teams: T, ledger: [] };
  assert(R.validate(d, e(2, 'a', 'pvp', { target: 'PC방' })).some(w => w.includes('신고한 팀')));
  assert(R.validate(d, e(2, 'a', 'pvp', { from: 'a' })).some(w => w.includes('같습니다')));
  assert.strictEqual(R.validate(d, e(2, 'a', 'pvp', { from: 'b' })).length, 0);
  const m = R.compute({ teams: T, ledger: [e(1, 'a', 'teamname'), e(1, 'b', 'teamname'), e(2, 'a', 'pvp', { target: '2팀 신고', from: 'b', pair: 'p' }), e(2, 'b', 'pvp_loot', { target: '1팀 적발', pair: 'p' })] });
  assert.strictEqual(m.snapshots[2].byId.a.ly, -3); assert.strictEqual(m.snapshots[2].byId.b.ly, 7);
  assert.strictEqual(m.snapshots[2].byId.b.cats.loot, 50);
});

/* ---------------- checkData: 게시 전 검사 ---------------- */
const good = () => ({ config: { startDate: '2026-12-06', days: 10 }, publishedThrough: 2,
  teams: [{ id: 'a', no: 1, ship: 'pink', color: '#ff8cc6', members: [{ name: '지호', role: '팀장' }, { name: '하은' }] }, { id: 'b', no: 2, members: [{ name: '도윤' }] }],
  ledger: [e(1, 'a', 'study_solo', { member: '지호', qty: 2 }), e(2, 'b', 'note', { member: '도윤', qty: 1, target: '회계원리' })] });

test('checkData: 정상 데이터는 오류 없음', () => {
  const r = R.checkData(good());
  assert.deepStrictEqual(plain(r.errors), []);
  assert.deepStrictEqual(plain(R.checkData({}).errors), []);
});
test('checkData: 깨진 데이터는 게시를 막는다', () => {
  const cases = [
    [d => { d.ledger[0].type = 'nope'; }, '알 수 없는'],
    [d => { d.ledger[0].team = 'zz'; }, '등록되지 않은 팀'],
    [d => { d.ledger[0].day = 11; }, '범위'],
    [d => { d.ledger[0].day = 0; }, '범위'],
    [d => { d.ledger[1].id = d.ledger[0].id; }, 'id가 겹칩니다'],
    [d => { delete d.ledger[0].id; }, 'id가 없습니다'],
    [d => { d.ledger[0].qty = 0; d.ledger[0].pts = 0; }, '수량'],
    [d => { d.ledger[0].pts = '20'; }, '점수 형식'],
    [d => { d.teams[1].id = 'a'; }, '팀 id가 다른 팀과 겹칩니다'],
    [d => { d.teams[0].no = 0; }, '팀 번호'],
    [d => { d.config.startDate = '2026-13-01'; }, 'DAY 01 날짜'],
    [d => { d.config.startTime = '25:00'; }, '출발 시각'],
    [d => { d.config.days = 0; }, '활동 일수'],
    [d => { d.config.schedule = { results: '12/18' }; }, '날짜 형식'],
    [d => { d.publishedThrough = 12; }, '공개 범위'],
    [d => { d.config.awards = { first: ['zz'] }; }, '시상 설정'],
    [d => { d.teams = {}; }, '목록'],
  ];
  cases.forEach(([mut, word]) => {
    const d = good(); mut(d);
    const r = R.checkData(d);
    assert(r.errors.some(x => x.includes(word)), word + ' → ' + JSON.stringify(r.errors));
  });
  assert(R.checkData(null).errors.length);
});
test('checkData: 규칙 경고는 막지 않고 알려준다', () => {
  const d = good();
  d.ledger.push(e(1, 'a', 'study_solo', { member: '지호', qty: 7 }));           // 하루 9시간
  d.ledger.push(e(1, 'a', 'meal'), e(2, 'a', 'meal'));                          // 1회성 중복
  d.teams[1].members.push({ name: '지호' });                                    // 두 팀에 같은 이름
  d.ledger.push({ ...e(1, 'a', 'meal'), pts: 100 });                            // 옛 규칙 점수
  const r = R.checkData(d);
  assert.deepStrictEqual(plain(r.errors), []);
  ['한도 초과', '1회만', '모두 있습니다', '현재 규칙'].forEach(w => assert(r.warnings.some(x => x.includes(w)), w + ' ' + JSON.stringify(r.warnings)));
});

/* ---------------- awards: 최종 시상 ---------------- */
test('awards: 1위·2위 자동 결정', () => {
  const m = R.compute({ teams: [{ id: 'a', no: 1 }, { id: 'b', no: 2 }, { id: 'c', no: 3 }], ledger: [e(1, 'a', 'adjust', { pts: 300 }), e(1, 'b', 'adjust', { pts: 500 }), e(1, 'c', 'adjust', { pts: 100 })] });
  const a = R.awards(m);
  assert.deepStrictEqual(plain(a.first.map(r => r.id)), ['b']); assert.deepStrictEqual(plain(a.second.map(r => r.id)), ['a']);
  assert.strictEqual(a.prizes.first, 100000); assert.strictEqual(a.hold, false); assert.strictEqual(a.bestNote, null);
});
test('awards: 공동 1위면 준우승은 자동으로 정하지 않음 · 2위 동점은 공동 준우승', () => {
  let m = R.compute({ teams: [{ id: 'a', no: 1 }, { id: 'b', no: 2 }, { id: 'c', no: 3 }], ledger: [e(1, 'a', 'adjust', { pts: 500 }), e(1, 'b', 'adjust', { pts: 500 }), e(1, 'c', 'adjust', { pts: 100 })] });
  let a = R.awards(m); assert.strictEqual(a.first.length, 2); assert.strictEqual(a.second.length, 0);
  m = R.compute({ teams: [{ id: 'a', no: 1 }, { id: 'b', no: 2 }, { id: 'c', no: 3 }], ledger: [e(1, 'a', 'adjust', { pts: 900 }), e(1, 'b', 'adjust', { pts: 500 }), e(1, 'c', 'adjust', { pts: 500 })] });
  a = R.awards(m); assert.strictEqual(a.first.length, 1); assert.deepStrictEqual(plain(a.second.map(r => r.id).sort()), ['b', 'c']);
});
test('우수 필기본 자격: 누적 개인 공부 30시간 이상', () => {
  const teams = [{ id: 'a', no: 1, members: [{ name: '하은' }, { name: '민준' }] }];
  const ledger = [e(1, 'a', 'study_solo', { member: '하은', qty: 8 }), e(2, 'a', 'study_solo', { member: '하은', qty: 8 }), e(3, 'a', 'study_solo', { member: '하은', qty: 8 }),
    e(4, 'a', 'study_solo', { member: '하은', qty: 6 }), e(4, 'a', 'study_solo', { member: '민준', qty: 29.5 }), e(4, 'a', 'note', { member: '민준', target: '회계' })];
  assert.strictEqual(R.BEST_NOTE_MIN_H, 30);
  assert.strictEqual(R.memberStudyH(ledger, 'a', '하은'), 30); assert.strictEqual(R.memberStudyH(ledger, 'a', '민준'), 29.5);
  const warn = aw => R.checkData({ teams, config: { days: 11, awards: aw }, ledger, publishedThrough: 11 }).warnings.filter(w => w.includes('우수 필기본'));
  assert.strictEqual(warn({ bestNote: { team: 'a', member: '하은', subject: '회계' } }).length, 0, '30시간이면 자격 있음');
  assert.strictEqual(warn({ bestNote: { team: 'a', member: '민준', subject: '회계' } }).length, 1, '29.5시간이면 경고');
});
test('awards: 운영진 지정 · 우수 필기본 · 발표 보류 · 기록 없을 때', () => {
  const teams = [{ id: 'a', no: 1 }, { id: 'b', no: 2 }, { id: 'c', no: 3 }];
  const m = R.compute({ teams, config: { awards: { first: ['c'], second: ['a'], bestNote: { team: 'b', member: '하은', subject: '회계원리' }, hold: true } },
    ledger: [e(1, 'a', 'adjust', { pts: 300 }), e(1, 'b', 'adjust', { pts: 500 })] });
  const a = R.awards(m);
  assert.deepStrictEqual(plain(a.first.map(r => r.id)), ['c']); assert.deepStrictEqual(plain(a.second.map(r => r.id)), ['a']);
  assert.strictEqual(a.manual.first, true); assert.strictEqual(a.bestNote.member, '하은'); assert.strictEqual(a.bestNote.team.no, 2); assert.strictEqual(a.hold, true);
  const empty = R.awards(R.compute({ teams, ledger: [] }));
  assert.strictEqual(empty.first.length, 0);
  // 지정만 하고 1위가 비어 있으면 2위는 자동(1위 제외 최고 순위)
  const m2 = R.compute({ teams, config: { awards: { first: ['a'] } }, ledger: [e(1, 'a', 'adjust', { pts: 300 }), e(1, 'b', 'adjust', { pts: 500 })] });
  assert.deepStrictEqual(plain(R.awards(m2).second.map(r => r.id)), ['b']);
});
test('기본 설정을 늘려도 기존 작업본의 설정 지문이 그대로 (게시 안 된 변경이 저절로 생기지 않게)', () => {
  // 게시본에서 만든 기준점과, 같은 게시본을 다시 정규화한 작업본은 항상 같아야 한다
  const O = load(['js/engine.js', 'js/ops.js']).RaceOps;
  const raw = (() => { const t = read('data/race.js'); return JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1)); })();
  assert.strictEqual(O.diff(O.baseOf(raw), R.normalize(raw)).total, 0);
  assert(!('certApi' in R.DEFAULT_CONFIG.links), '인증 서버 주소는 기본값에 두지 않는다');
});
