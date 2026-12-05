/* 데이터 파일 (data/race.js · data/demo.js) — 게시본이 깨지지 않았는지 */
'use strict';
const assert = require('assert');
const { load, read, plain, test } = require('./helpers');

['data/race.js', 'data/demo.js'].forEach(file => {
  test(file + ': 실행되고 운영 도구가 읽을 수 있다', () => {
    const ctx = load(['js/engine.js', 'js/ops.js', file]);
    assert(ctx.RACE_DATA && typeof ctx.RACE_DATA === 'object', 'window.RACE_DATA 없음');
    assert.deepStrictEqual(plain(ctx.RaceOps.parseRaceJs(read(file))), plain(ctx.RACE_DATA));
  });
  test(file + ': 게시 전 검사(checkData) 오류 없음', () => {
    const ctx = load(['js/engine.js', file]), r = ctx.Race.checkData(ctx.RACE_DATA);
    assert.deepStrictEqual(plain(r.errors), [], r.errors.join('\n'));
    if (r.warnings.length) console.log('    (참고 경고 ' + r.warnings.length + '건)\n      - ' + r.warnings.slice(0, 10).join('\n      - '));
  });
  test(file + ': 공개 지도에 행성 13곳이 그림과 함께 나온다', () => {
    const fs = require('fs'), path = require('path');
    const ctx = load(['js/engine.js', file]), m = ctx.Race.compute(ctx.RACE_DATA);
    assert.strictEqual(m.zones.length, 13);
    assert.strictEqual(m.config.goal, m.zones[m.zones.length - 1].d, '목적지와 종강 행성 위치가 다릅니다');
    m.zones.forEach(z => assert(z.img && fs.existsSync(path.join(__dirname, '..', 'assets/planets', z.img + '.webp')), z.ko + ' 그림 없음'));
  });
  test(file + ': 날짜별 순위 계산', () => {
    const ctx = load(['js/engine.js', file]), m = ctx.Race.compute(ctx.RACE_DATA);
    assert.strictEqual(m.snapshots.length, m.maxDay + 1);
    m.snapshots.forEach(s => s.rows.forEach(r => assert(Number.isFinite(r.ly) && r.rank >= 1)));
    ctx.Race.awards(m);
    ctx.Race.dailyLogText(m, m.maxDay);
  });
});

test('data/race.js: 공식 설정 (일정·출발 시각·링크)', () => {
  const ctx = load(['js/engine.js', 'data/race.js']), raw = ctx.RACE_DATA, c = ctx.Race.normalize(raw).config;
  assert(raw.config && raw.config.scheduleRev >= 1, 'scheduleRev가 있어야 운영 도구 작업본 일정이 맞춰집니다');
  assert(/^\d{2}:\d{2}$/.test(c.startTime), 'startTime');
  assert(/^https:\/\/open\.kakao\.com\//.test(c.links.openChat), '오픈채팅방 링크');
  assert(/^https:\/\/[a-z0-9-]+\.github\.io\/[^/]+\/?$/.test(c.links.site), '사이트 주소(바로 게시가 저장소를 찾는 데 사용)');
  assert(!read('data/race.js').startsWith('/* DEMO'), '공식 파일에 데모 데이터가 들어갔습니다');
  // 쓰지 않는 옛 값은 엔진이 무시·정리하므로 배포를 막지는 않고 알려만 준다 (업데이트 전 운영 도구 화면에서 게시한 경우)
  if ('zones' in raw || 'season' in raw.config || 'apply' in (raw.config.links || {})) console.log('    (참고: race.js에 쓰지 않는 옛 값이 있어요 — 다음 게시 때 정리됩니다)');
  assert(!(raw.teams || []).some(t => /^t\d+$/.test(t.id) && (t.members || []).some(m => ['도윤', '서준', '지안'].includes(m.name)) && raw.ledger && raw.ledger.some(e => /^d\d+$/.test(e.id))), '데모 데이터가 공식 파일에 들어간 것 같습니다');
});
test('data/demo.js: 미리보기용으로 충분한 데모 데이터', () => {
  const ctx = load(['js/engine.js', 'data/demo.js']);
  assert(read('data/demo.js').startsWith('/* DEMO'), '데모 파일 표시 주석');
  assert(ctx.RACE_DATA.teams.length >= 3 && ctx.RACE_DATA.ledger.length > 20);
});
