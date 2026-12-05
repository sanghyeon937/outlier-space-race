/* 운영 보조 로직 (js/ops.js) — race.js 변환 · 변경 비교 · 합치기 · 엑셀 · GitHub 게시 */
'use strict';
const assert = require('assert'), zlib = require('zlib');
const { load, read, plain, test } = require('./helpers');
const ctx = load(['js/engine.js', 'js/ops.js', 'data/demo.js']);
const R = ctx.Race, O = ctx.RaceOps, DEMO = plain(ctx.RACE_DATA);

const team = (id, no, extra) => ({ id, no, name: '', members: [{ name: id + '장', role: '팀장' }, { name: id + '원' }], ...(extra || {}) });
const ent = (id, team, day, type, o) => { const x = { id, team, day, type, ...(o || {}) }; x.pts = R.entryPoints(x); return x; };
const baseData = () => ({ updatedAt: '2026-12-07T03:00:00.000Z', publishedThrough: 1, config: { startDate: '2026-12-06' },
  teams: [team('a', 1), team('b', 2)], ledger: [ent('e1', 'a', 1, 'teamname'), ent('e2', 'b', 1, 'teamname')], notes: { 1: ['첫날 공지'] } });
const clone = o => JSON.parse(JSON.stringify(o));

test('race.js ↔ 데이터: 한글·중괄호가 들어 있어도 그대로', () => {
  const d = baseData(); d.teams[0].name = '{우주} 먼지 }'; d.notes[2] = ['따옴표 " 와 \\ 역슬래시'];
  const txt = O.toRaceJs(d);
  assert(txt.startsWith('/* OUTLIER SPACE RACE') && txt.includes('window.RACE_DATA = {'));
  assert.deepStrictEqual(plain(O.parseRaceJs(txt)), d);
  assert.throws(() => O.parseRaceJs('nothing'));
});
test('race.js에는 행성 지도(zones)를 쓰지 않는다 · 합친 결과에도 없음', () => {
  const d = R.normalize(baseData());
  assert(d.zones && d.zones.length === 13);
  const back = O.parseRaceJs(O.toRaceJs(d));
  assert(!('zones' in back), 'race.js에 zones가 들어갔습니다');
  assert(d.zones, '내보내기가 원본 데이터를 바꾸면 안 됩니다');
  const mg = O.merge3(O.baseOf(baseData()), d, baseData());
  assert(!('zones' in O.parseRaceJs(O.toRaceJs(mg.data))));
});
test('게시 전 확인: 바뀌는 대회 설정 목록', () => {
  const a = baseData(), b = clone(a);
  assert.deepStrictEqual(plain(O.configChanges(a, b)), []);
  b.config.startTime = '13:00'; b.config.links = { openChat: 'https://open.kakao.com/o/new' };
  b.config.awards = { first: ['a'], hold: true }; b.config.goal = 600; b.zones = [{ d: 0 }];
  const ch = plain(O.configChanges(a, b)), txt = ch.map(c => c.label + ': ' + c.from + ' → ' + c.to);
  assert(txt.includes('출발 시각: 12:00 → 13:00'), txt.join(' | '));
  assert(txt.includes('오픈채팅방 주소: (비어 있음) → https://open.kakao.com/o/new'), txt.join(' | '));
  assert(txt.includes('종합 우승: 자동 → 1팀'), txt.join(' | '));
  assert(txt.includes('결과 발표 보류: 끔 → 켬'), txt.join(' | '));
  assert(!txt.some(t => /goal|광년|zones/.test(t)), '고정 규칙은 변경으로 잡히지 않아야 합니다: ' + txt.join(' | '));
});
test('base64: 한글·이모지 왕복', () => {
  const s = '학점스텔라 🚀 — "OUTLIER" ' + 'ㄱ'.repeat(40000);
  assert.strictEqual(O.b64decode(O.b64encode(s)), s);
  assert.strictEqual(O.b64encode('가'), Buffer.from('가').toString('base64'));
});
test('저장소 주소 알아내기', () => {
  assert.deepStrictEqual(plain(O.repoFromSite('https://sanghyeon937.github.io/outlier-space-race/')), { owner: 'sanghyeon937', repo: 'outlier-space-race' });
  assert.strictEqual(O.repoFromSite('https://example.com/'), null);
});
test('게시 안 된 변경 세기', () => {
  const d = baseData(), b = O.baseOf(d);
  assert.strictEqual(O.diff(b, d).total, 0);
  const d2 = clone(d); d2.ledger.push(ent('e3', 'a', 2, 'meal')); d2.ledger = d2.ledger.filter(e => e.id !== 'e2');
  d2.teams[0].name = '우주먼지'; d2.publishedThrough = 2; d2.notes[2] = ['둘째 날'];
  const r = O.diff(b, d2);
  assert.deepStrictEqual([r.added, r.removed, r.teams, r.pub, r.notes, r.config], [1, 1, 1, true, true, false]);
  assert.strictEqual(r.total, 5);
  assert(O.describeDiff(r).includes('기록 +1건'));
  // 키 순서만 다르면 변경 아님
  const d3 = clone(d); d3.teams[0] = { members: d.teams[0].members, no: 1, name: '', id: 'a' };
  assert.strictEqual(O.diff(b, d3).teams, 0);
  // 처음 쓰는 작업본(기준점 없음)은 모두 변경으로 본다
  assert(O.diff(null, d).total > 0);
});
test('합치기: 양쪽에서 추가한 기록은 모두 남는다', () => {
  const b0 = baseData(), base = O.baseOf(b0);
  const local = clone(b0); local.ledger.push(ent('L1', 'a', 2, 'meal'));
  const remote = clone(b0); remote.ledger.push(ent('M1', 'b', 2, 'meal')); remote.updatedAt = '2026-12-08T03:00:00.000Z';
  const { data, report } = O.merge3(base, local, remote);
  assert.deepStrictEqual(plain(data.ledger.map(e => e.id).sort()), ['L1', 'M1', 'e1', 'e2']);
  assert.strictEqual(report.added, 1); assert.strictEqual(data.updatedAt, remote.updatedAt);
});
test('합치기: 지운 기록은 되살리지 않고, 다른 기기에서 지운 기록은 따라 지운다', () => {
  const b0 = baseData(), base = O.baseOf(b0);
  const local = clone(b0); local.ledger = local.ledger.filter(e => e.id !== 'e1');
  const remote = clone(b0); remote.ledger = remote.ledger.filter(e => e.id !== 'e2');
  const { data, report } = O.merge3(base, local, remote);
  assert.deepStrictEqual(plain(data.ledger.map(e => e.id)), []);
  assert.strictEqual(report.removed, 1);
});
test('합치기: 팀 정보는 바뀐 쪽을, 양쪽 다 바뀌면 이 작업본을', () => {
  const b0 = baseData(), base = O.baseOf(b0);
  let local = clone(b0), remote = clone(b0);
  remote.teams[0].ship = 'pink';                       // 원격만 수정
  let r = O.merge3(base, local, remote);
  assert.strictEqual(r.data.teams.find(t => t.id === 'a').ship, 'pink'); assert.strictEqual(r.report.teams, 1);
  local = clone(b0); local.teams[0].name = '로컬'; remote = clone(b0); remote.teams[0].name = '원격';
  r = O.merge3(base, local, remote);
  assert.strictEqual(r.data.teams.find(t => t.id === 'a').name, '로컬'); assert.strictEqual(r.report.conflicts.length, 1);
  local = clone(b0); remote = clone(b0); remote.teams.push(team('c', 3));   // 원격에서 팀 추가
  r = O.merge3(base, local, remote); assert(r.data.teams.some(t => t.id === 'c'));
  local = clone(b0); remote = clone(b0); remote.teams = remote.teams.filter(t => t.id !== 'b');   // 원격에서 팀 삭제
  r = O.merge3(base, local, remote); assert(!r.data.teams.some(t => t.id === 'b'));
});
test('합치기: 코멘트는 양쪽 문장 모두, 공개 범위는 바뀐 쪽(둘 다면 큰 값)', () => {
  const b0 = baseData(), base = O.baseOf(b0);
  let local = clone(b0), remote = clone(b0);
  local.notes[2] = ['로컬 문장']; remote.notes[2] = ['원격 문장']; remote.notes[1] = ['첫날 공지', '추가'];
  local.publishedThrough = 1; remote.publishedThrough = 2;
  let r = O.merge3(base, local, remote);
  assert.deepStrictEqual(plain(r.data.notes[2]), ['로컬 문장', '원격 문장']); assert.deepStrictEqual(plain(r.data.notes[1]), ['첫날 공지', '추가']);
  assert.strictEqual(r.data.publishedThrough, 2);
  local.publishedThrough = 3; r = O.merge3(base, local, remote); assert.strictEqual(r.data.publishedThrough, 3);
  // 원격이 기준점 그대로면 아무것도 가져오지 않는다
  r = O.merge3(base, local, clone(b0)); assert.strictEqual(r.report.total, 0);
});

/* ---------------- 엑셀 ---------------- */
function unzip(buf) {
  buf = Buffer.from(buf);
  let eocd = buf.length - 22; while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  assert(eocd >= 0, 'EOCD 없음');
  const n = buf.readUInt16LE(eocd + 10), cdOff = buf.readUInt32LE(eocd + 16), files = {};
  let p = cdOff;
  for (let i = 0; i < n; i++) {
    assert.strictEqual(buf.readUInt32LE(p), 0x02014b50);
    const crc = buf.readUInt32LE(p + 16), size = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nl).toString();
    assert.strictEqual(buf.readUInt32LE(off), 0x04034b50, name + ' 로컬 헤더');
    const lnl = buf.readUInt16LE(off + 26), lel = buf.readUInt16LE(off + 28), body = buf.slice(off + 30 + lnl + lel, off + 30 + lnl + lel + size);
    assert.strictEqual(zlib.crc32(body), crc, name + ' CRC');
    files[name] = body.toString('utf8');
    p += 46 + nl + el + cl;
  }
  return files;
}
function wellFormed(xml, name) {
  const stack = [], re = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+="[^"]*")*)\s*(\/?)>/g;
  const body = xml.replace(/^<\?xml[^>]*\?>\s*/, '');
  let m, last = 0;
  while ((m = re.exec(body))) {
    assert(!/[<>]/.test(body.slice(last, m.index)), name + ': 태그 밖에 < > 문자');
    last = re.lastIndex;
    if (m[4]) continue;
    if (m[1]) assert.strictEqual(stack.pop(), m[2], name + ': 닫는 태그 불일치 ' + m[2]);
    else stack.push(m[2]);
  }
  assert.strictEqual(stack.length, 0, name + ': 닫히지 않은 태그 ' + stack.join(','));
}
test('엑셀: zip 구조·CRC·XML이 올바르다', () => {
  assert.strictEqual(O.crc32(new TextEncoder().encode('학점스텔라')), zlib.crc32(Buffer.from('학점스텔라')));
  const files = unzip(O.reportXlsx(DEMO));
  ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet7.xml']
    .forEach(n => assert(files[n], n + ' 없음'));
  Object.keys(files).forEach(n => wellFormed(files[n], n));
  assert(files['xl/workbook.xml'].includes('name="최종 순위"'));
});
test('엑셀: 특수문자·긴 시트 이름·빈 칸 처리', () => {
  const files = unzip(O.xlsx([{ name: '이름이 아주 아주 아주 아주 아주 긴 시트 [1]: 테스트', rows: [['a', 'b'], ['<&>"', null, 3.5, { v: 1234, fmt: 'int' }, ' 앞뒤 공백 ', '줄\n바꿈', '\u0001제어']] },
    { name: '이름이 아주 아주 아주 아주 아주 긴 시트 [1]: 테스트', rows: [['x']] }]));
  Object.keys(files).forEach(n => wellFormed(files[n], n));
  const wb = files['xl/workbook.xml'], s1 = files['xl/worksheets/sheet1.xml'];
  const names = [...wb.matchAll(/<sheet name="([^"]+)"/g)].map(m => m[1]);
  assert(names.every(n => n.length <= 31) && names[0] !== names[1] && !/[\[\]:]/.test(names.join('')), JSON.stringify(names));
  assert(s1.includes('&lt;&amp;&gt;&quot;') && s1.includes('<v>3.5</v>') && s1.includes('xml:space="preserve"') && !s1.includes('\u0001'));
});
test('엑셀 내용: 데모 데이터로 시트별 숫자가 맞는다', () => {
  const d = clone(DEMO); d.publishedThrough = R.normalize(d).config.days;
  const sheets = O.reportSheets(d), by = {}; sheets.forEach(s => { by[s.name] = s.rows; });
  assert.deepStrictEqual(plain(sheets.map(s => s.name)), ['최종 순위', '상금 정산', '팀원별 공부', '일별 점수', '누적 광년', '필기본 목록', '전체 기록']);
  const m = R.compute(d), last = m.snapshots[m.maxDay];
  assert.strictEqual(by['최종 순위'].length, d.teams.length + 1);
  assert.strictEqual(by['전체 기록'].length, d.ledger.length + 1);
  assert.strictEqual(by['필기본 목록'].length, d.ledger.filter(e => e.type === 'note').length + 1);
  const v = c => (c && typeof c === 'object') ? c.v : c;
  by['일별 점수'].slice(1).forEach(row => {
    const t = d.teams.find(x => R.teamLabel(x) === row[0]), days = row.slice(2, -1).map(v).reduce((s, x) => s + (x || 0), 0);
    assert.strictEqual(days, v(row[row.length - 1])); assert.strictEqual(days, last.byId[t.id].points, row[0] + ' 합계');
  });
  const studyHours = d.ledger.filter(e => e.type === 'study_solo').reduce((s, e) => s + e.qty, 0);
  assert.strictEqual(Math.round(by['팀원별 공부'].slice(1).reduce((s, r) => s + v(r[3]), 0) * 10) / 10, Math.round(studyHours * 10) / 10);
  assert(by['상금 정산'][1][0].includes('종합 우승'));
  assert.strictEqual(by['최종 순위'][1][0], 1);
});

/* ---------------- GitHub 바로 게시 (가짜 GitHub 서버) ---------------- */
function fakeGitHub(state) {
  const calls = [];
  const fetch = (url, opt) => {
    calls.push({ url, opt });
    const reply = (status, json) => Promise.resolve({ ok: status < 300, status, text: () => Promise.resolve(json === undefined ? '' : JSON.stringify(json)) });
    if (state.down) return Promise.reject(new Error('offline'));
    if (opt.headers.Authorization !== 'Bearer good') return reply(401, { message: 'Bad credentials' });
    if (/\/contents\/data\/race\.js\?ref=/.test(url) && opt.method === 'GET') return reply(200, { sha: state.sha, content: Buffer.from(state.text).toString('base64').replace(/(.{60})/g, '$1\n') });
    if (/\/contents\/data\/race\.js$/.test(url) && opt.method === 'PUT') {
      const body = JSON.parse(opt.body);
      if (state.readonly) return reply(403, { message: 'Resource not accessible by personal access token' });
      if (body.sha !== state.sha) return reply(409, { message: 'does not match' });
      state.text = Buffer.from(body.content, 'base64').toString('utf8'); state.sha = 'sha' + (++state.n); state.message = body.message;
      return reply(200, { content: { sha: state.sha }, commit: { sha: 'c' + state.n, html_url: 'https://github.com/x/y/commit/c' + state.n } });
    }
    if (/\/actions\/runs\?head_sha=/.test(url)) return state.noActions ? reply(403, { message: 'no' }) : reply(200, { workflow_runs: [{ id: 7, status: 'completed', conclusion: 'failure', html_url: 'https://github.com/run/7' }] });
    if (/\/actions\/runs\/7\/jobs/.test(url)) return reply(200, { jobs: [{ name: 'test', conclusion: 'failure', steps: [{ name: 'checkout', conclusion: 'success' }, { name: '자동 검사', conclusion: 'failure' }] }] });
    if (/\/commits\?/.test(url)) return reply(200, [{ sha: 'c1', html_url: 'u', commit: { message: '운영 도구 게시\n\n본문', committer: { date: '2026-12-07T03:00:00Z' } } }]);
    if (/\/repos\/x\/y$/.test(url)) return reply(200, { permissions: { push: true }, owner: { login: 'x' } });
    return reply(404, { message: 'Not Found' });
  };
  return { fetch, calls };
}
test('GitHub: 읽기 · 쓰기(한글 그대로) · 기록 · 검사 결과', async () => {
  const st = { sha: 'sha0', n: 0, text: O.toRaceJs(baseData()) }, f = fakeGitHub(st);
  const gh = O.GitHub({ owner: 'x', repo: 'y', token: 'good', fetch: f.fetch });
  const file = await gh.readFile();
  assert.strictEqual(file.sha, 'sha0'); assert.deepStrictEqual(plain(O.parseRaceJs(file.text)), baseData());
  const d = baseData(); d.teams[0].name = '우주먼지 🚀';
  const res = await gh.writeFile(O.toRaceJs(d), file.sha, '운영 도구 게시: 테스트');
  assert.strictEqual(res.sha, 'sha1'); assert.strictEqual(res.commit, 'c1'); assert(res.url.includes('/commit/'));
  assert.strictEqual(O.parseRaceJs(st.text).teams[0].name, '우주먼지 🚀'); assert.strictEqual(st.message, '운영 도구 게시: 테스트');
  const put = f.calls.find(c => c.opt.method === 'PUT'); assert.strictEqual(JSON.parse(put.opt.body).branch, 'main');
  assert.strictEqual((await gh.history())[0].message, '운영 도구 게시');
  const run = await gh.runFor('c1'); assert.strictEqual(run.conclusion, 'failure');
  assert.strictEqual(await gh.failedStep(run.id), 'test → 자동 검사');
  assert.strictEqual((await gh.repoInfo()).permissions.push, true);
});
test('GitHub: 오류를 알아듣기 쉬운 말로', async () => {
  const st = { sha: 'sha0', n: 0, text: O.toRaceJs(baseData()) };
  const expectErr = async (p, status, word) => { try { await p; assert.fail('오류가 나야 함'); } catch (e) { assert.strictEqual(e.status, status); assert(e.message.includes(word), e.message); } };
  await expectErr(O.GitHub({ owner: 'x', repo: 'y', token: 'bad', fetch: fakeGitHub(st).fetch }).readFile(), 401, '토큰');
  await expectErr(O.GitHub({ owner: 'x', repo: 'y', token: 'good', fetch: fakeGitHub(st).fetch }).writeFile('t', 'old', 'm'), 409, '바뀌었어요');
  await expectErr(O.GitHub({ owner: 'x', repo: 'y', token: 'good', fetch: fakeGitHub({ ...st, readonly: true }).fetch }).writeFile('t', 'sha0', 'm'), 403, '권한');
  await expectErr(O.GitHub({ owner: 'x', repo: 'nope', token: 'good', fetch: fakeGitHub(st).fetch }).repoInfo(), 404, '찾지 못했어요');
  await expectErr(O.GitHub({ owner: 'x', repo: 'y', token: 'good', fetch: fakeGitHub({ ...st, down: true }).fetch }).readFile(), 0, '인터넷');
});
