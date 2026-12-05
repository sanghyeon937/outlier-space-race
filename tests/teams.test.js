/* 팀 편성 (js/teams.js) — 명단 정리 · 팀장 · 무작위 편성의 공정성 */
'use strict';
const assert = require('assert');
const { load, plain, test } = require('./helpers');
const T = load(['js/teams.js']).RaceTeams;
const mk = n => [...Array(n)].map((_, i) => ({ name: 'P' + i }));
const mkL = (n, l) => [...Array(n)].map((_, i) => i < l ? { name: 'L' + i, lead: true } : { name: 'P' + i });

test('명단: 번호·학번·학년·괄호·탭 무시, 중복 제거', () => {
  const r = T.parsePeople('서준\n3. 수아\n20251234 민서 2학년\n건우\t20240001\n채원 (1학년)\n\n수아');
  assert.deepStrictEqual(plain(r.people.map(p => p.name)), ['서준', '수아', '민서', '건우', '채원']);
  assert.deepStrictEqual(plain(r.duplicates), ['수아']);
});
test('미리 정한 팀: 쉼표/띄어쓰기/번호', () => {
  const f = T.parseFixedTeams('도윤, 하은, 지호\n1팀: 가 나 다\n라, 마');
  assert.deepStrictEqual(plain(f.teams.map(t => t.map(m => m.name))), [['도윤', '하은', '지호'], ['가', '나', '다'], ['라', '마']]);
  assert.strictEqual(f.warnings.length, 1);
});
test('무작위 편성: 3명씩, 전원 정확히 한 번, 남는 인원 처리', () => {
  for (let k = 0; k < 200; k++) {
    const o = T.makeTeams(mk(12), {});
    assert.strictEqual(o.teams.length, 4); o.teams.forEach(t => assert.strictEqual(t.length, 3));
    assert.strictEqual(new Set(o.teams.flat().map(p => p.name)).size, 12);
  }
  let o = T.makeTeams(mk(11), { leftover: 'hold' }); assert.strictEqual(o.teams.length, 3); assert.strictEqual(o.hold.length, 2);
  o = T.makeTeams(mk(11), { leftover: 'spread' }); assert.strictEqual(o.hold.length, 0); assert.deepStrictEqual(plain(o.teams.map(t => t.length).sort()), [3, 4, 4]);
  o = T.makeTeams(mk(2), {}); assert.strictEqual(o.teams.length, 0); assert.strictEqual(o.hold.length, 2);
});
test('무작위 편성의 공정성: 두 사람이 같은 팀일 확률 ≈ 2/11', () => {
  const seen = new Set(); let same = 0; const N = 20000;
  for (let k = 0; k < N; k++) {
    const t = T.makeTeams(mk(12), {}).teams;
    if (k < 6000) seen.add(t.map(x => x.map(p => p.name).sort().join()).sort().join('|'));
    if (t.find(x => x.some(p => p.name === 'P0')).some(p => p.name === 'P1')) same++;
  }
  assert(seen.size > 1000, 'combos ' + seen.size);
  const pr = same / N; assert(Math.abs(pr - 2 / 11) < 0.02, 'pair prob ' + pr);
});
test('매칭 발표 문구', () => {
  const txt = T.announceText([{ no: 2, name: '', members: [{ name: 'B' }, { name: 'C' }] }, { no: 1, name: '우주먼지', members: [{ name: 'A' }, { name: '' }] }]);
  assert(txt.includes('🚀 1팀 우주먼지: 👑 A(팀장)\n') && txt.includes('🚀 2팀: 👑 B(팀장) · C'), txt);
  assert(T.announceText([{ no: 1, members: [{ name: 'A' }, { name: 'B', role: '팀장' }, { name: 'C' }] }]).includes('👑 B(팀장) · A · C'));
  const full = T.announceText([{ no: 1, members: [{ name: 'A' }] }], { startDate: '2026-12-06', startTime: '12:00', links: { site: 'https://x.github.io/y/' } });
  assert(full.includes('탐사선도 사이트 격납고에서') && full.includes('⏰ 출발: 12.6(일) 12:00') && full.includes('🛰 탐사 지도: https://x.github.io/y/'), full);
});
test('팀장 표시: 미리 정한 팀은 맨 앞 또는 표시한 사람', () => {
  let f = T.parseFixedTeams('도윤, 하은, 지호\n서준, 수아 팀장, 예준\n가 나* 다\n팀장 라 마 바\n사 아(팀장) 자\n차 팀장 카 타\n1팀: 파★, 하, 거');
  const L = f.teams.map(t => t.map(m => m.name + (m.role ? '^' : '')).join(','));
  assert.deepStrictEqual(plain(L), ['도윤^,하은,지호', '수아^,서준,예준', '나^,가,다', '라^,마,바', '아^,사,자', '차^,카,타', '파^,하,거']);
  assert.strictEqual(f.warnings.length, 0);
  f = T.parseFixedTeams('가*, 나*, 다'); assert.strictEqual(f.warnings.length, 1); assert.strictEqual(f.teams[0][0].name, '가');
});
test('팀장 지원자는 팀마다 1명씩 먼저 배정', () => {
  const r = T.parsePeople('민서 팀장\n*건우\n채원 (팀장)\n지안\n팀장 도윤');
  assert.deepStrictEqual(plain(r.people), [{ name: '민서', lead: true }, { name: '건우', lead: true }, { name: '채원', lead: true }, { name: '지안' }, { name: '도윤', lead: true }]);
  for (let k = 0; k < 300; k++) {
    let o = T.makeTeams(mkL(12, 4), {}); o.teams.forEach(t => { assert.strictEqual(t[0].role, '팀장'); assert(t[0].name[0] === 'L'); assert.strictEqual(t.filter(m => m.role).length, 1); });
    o = T.makeTeams(mkL(12, 2), {}); assert.strictEqual(o.teams.filter(t => t[0].name[0] === 'L').length, 2); o.teams.forEach(t => assert.strictEqual(t[0].role, '팀장'));
    assert(o.warnings.some(w => w.includes('무작위')));
    o = T.makeTeams(mkL(12, 6), {}); assert.strictEqual(new Set(o.teams.flat().map(p => p.name)).size, 12); o.teams.forEach(t => assert(t[0].name[0] === 'L' && t.filter(m => m.role).length === 1));
    o = T.makeTeams(mkL(11, 4), { leftover: 'spread' }); assert.strictEqual(new Set(o.teams.flat().map(p => p.name)).size, 11); o.teams.forEach(t => assert.strictEqual(t.filter(m => m.role === '팀장').length, 1));
    o = T.makeTeams(mk(9), {}); o.teams.forEach(t => assert.strictEqual(t[0].role, '팀장'));
  }
});
