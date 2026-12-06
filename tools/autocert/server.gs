/* =====================================================================
 * 학점스텔라 자동 인증 서버 (Google Apps Script 웹 앱)
 *  - 팀원이 submit.html 에서 보낸 인증을 받아
 *    사진은 내 구글 드라이브의 비공개 폴더에, 기록은 이 스프레드시트의 '인증' 시트에 저장한다.
 *      · 타이머 인증: [공부 시작]·[체크]·[공부 끝] 사진을 받은 시각을 서버가 기록 (팀원이 시각을 적지 않는다)
 *      · 직접 입력: 타임스탬프 사진 3장 + 시각 (타이머를 못 켰을 때) · 필기본
 *  - 개인 PIN 으로 본인 확인 (PIN 은 이 스크립트 속성에만 저장, 사이트·저장소에 올라가지 않음)
 *  - 같은 팀원끼리는 서로 공부 중인지 볼 수 있고, 사이트 지도에는 운영진이 정한 범위만 공개한다 (끄기 / 공부 중 인원 / 실시간 위치)
 *  - 운영 도구(admin.html)와 이 Mac의 자동 검사는 관리자 키(ADMIN_KEY)로 목록·사진을 읽고 승인/불인정을 기록한다.
 * 설치 방법: tools/autocert/README.md
 * ===================================================================== */

var SHEET_NAME = '인증';
var COLS = ['id', 'receivedAt', 'day', 'teamId', 'teamNo', 'member', 'kind', 'subject', 'topic', 'start', 'end', 'minutes', 'photos', 'status', 'reasons', 'reviewer', 'updatedAt'];
var MAX_PHOTO_CHARS = 3500000;     // 사진 1장 base64 최대 약 2.6MB (페이지가 1600px로 줄여서 보내므로 보통 300KB 안팎)
var FAIL_LIMIT = 8, FAIL_WINDOW_SEC = 900;   // PIN 8번 틀리면 15분 잠금
var STATUSES = ['pending', 'approved', 'flagged', 'rejected'];   // 운영진·자동 검사가 정하는 상태. 'open'(타이머 진행 중)은 서버만 만든다
var VERSION = 2;                   // 2: 타이머 인증 · 우리 팀 현황 · 실시간 지도
var LIVE_MODES = ['off', 'engine', 'position'];   // 실시간 지도 공개 범위: 끄기 / 공부 중 인원만 / 실시간 위치까지
var LIVE_TTL_SEC = 30;             // 실시간 요약은 30초마다 새로 계산 (그 사이 요청은 저장해 둔 것을 돌려줌)

/* ------------------------- 처음 한 번: 편집기에서 setup 실행 ------------------------- */
function setup() {
  var p = PropertiesService.getScriptProperties();
  var key = p.getProperty('ADMIN_KEY');
  if (!key) { key = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8); p.setProperty('ADMIN_KEY', key); }
  sheet_();
  folder_();
  Logger.log('관리자 키(운영 도구 [자동 인증] 탭에 붙여넣기): ' + key);
  return key;
}

/* ------------------------- 웹 앱 입구 ------------------------- */
function doGet(e) {
  var a = e && e.parameter && e.parameter.a;
  if (a === 'live') {   // 사이트 지도가 주기적으로 읽는 실시간 요약 (이름 없이 팀별 숫자만)
    try { return out_(handle_({ action: 'live' }, gasEnv_())); }
    catch (x) { return out_({ ok: false, error: '서버 오류: ' + (x && x.message || x) }); }
  }
  return out_({ ok: true, service: 'hakjeom-autocert', v: VERSION });
}
function doPost(e) {
  var req;
  try { req = JSON.parse((e && e.postData && e.postData.contents) || '{}'); }
  catch (x) { return out_({ ok: false, error: '요청 형식이 잘못되었습니다.' }); }
  // 읽기만 하는 요청은 기다리지 않고, 기록을 바꾸는 부분만 handle_ 안에서 env.lock 으로 한 번에 하나씩 처리한다
  try { return out_(handle_(req, gasEnv_())); }
  catch (x) { return out_({ ok: false, error: '서버 오류: ' + (x && x.message || x) }); }
}
function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

/* ------------------------- 요청 처리 (테스트에서 가짜 env 로 그대로 실행) ------------------------- */
// 모든 응답에 서버 버전(v)을 붙인다 — 페이지가 예전 서버(버전 없음)와 구별해서, 예전 서버일 때는 예전 화면으로 동작한다
function handle_(req, env) {
  var res = route_(req, env);
  if (res && typeof res === 'object' && res.v == null) res.v = VERSION;
  return res;
}
function route_(req, env) {
  var C = globalThis.RaceCert, a = String(req && req.action || '');
  if (a === 'ping') return { ok: true, ready: !!env.getJSON('RACE'), members: (env.getJSON('MEMBERS') || []).length };
  if (a === 'live') return live_(env, C);

  if (a === 'submit' || a === 'mine' || a === 'team' || a.indexOf('timer.') === 0) {
    var me = auth_(req, env);
    if (me.error) return { ok: false, error: me.error };
    if (a === 'mine') return { ok: true, now: env.now(), items: mine_(env.list(), me) };
    if (a === 'team') return team_(env, me, C);
    if (a === 'submit') return submit_(req, env, me, C);
    return timer_(a.slice(6), req, env, me, C);
  }

  if (a.indexOf('admin.') === 0) {
    var key = env.getProp('ADMIN_KEY');
    if (!key || String(req.key || '') !== key) return { ok: false, error: '관리자 키가 맞지 않아요.' };
    if (a === 'admin.ping') return { ok: true, mode: liveMode_(env), ready: !!env.getJSON('RACE'), members: (env.getJSON('MEMBERS') || []).length, count: env.list().length };
    if (a === 'admin.getMembers') return { ok: true, members: env.getJSON('MEMBERS') || [], race: env.getJSON('RACE') };
    if (a === 'admin.setup') {
      var c = req.race || {}, ms = req.members;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(c.startDate) || !(c.days >= 1)) return { ok: false, error: '대회 일정이 잘못되었어요.' };
      if (!Array.isArray(ms) || ms.some(function (m) { return !m.teamId || !m.name || !/^\d{6}$/.test(String(m.pin)); })) return { ok: false, error: '팀원·PIN 목록이 잘못되었어요.' };
      return env.lock(function () {
        env.setJSON('RACE', { startDate: c.startDate, startTime: c.startTime || '00:00', days: +c.days });
        env.setJSON('MEMBERS', ms.map(function (m) { return { teamId: m.teamId, teamNo: +m.teamNo, name: String(m.name), pin: String(m.pin) }; }));
        env.cacheDel('live');
        return { ok: true, members: ms.length };
      });
    }
    if (a === 'admin.live') {   // 실시간 지도 공개 범위 바꾸기 — 다음 갱신(1분 안)부터 모든 화면에 적용
      var mode = String(req.mode || '');
      if (LIVE_MODES.indexOf(mode) < 0) return { ok: false, error: '알 수 없는 공개 범위: ' + mode };
      env.setJSON('LIVE', mode); env.cacheDel('live');
      return { ok: true, mode: mode };
    }
    if (a === 'admin.list') {
      var list = env.list();
      if (sweep_(env, C, list)) list = env.list();
      if (req.day) list = list.filter(function (r) { return +r.day === +req.day; });
      if (req.status) list = list.filter(function (r) { return [].concat(req.status).indexOf(r.status) >= 0; });
      return { ok: true, now: env.now(), items: list };
    }
    if (a === 'admin.photo') {
      var ph = env.readPhoto(String(req.fileId || ''));
      return ph ? { ok: true, mime: ph.mime, data: ph.data } : { ok: false, error: '사진을 찾을 수 없어요.' };
    }
    if (a === 'admin.update') {
      var items = req.items || [{ id: req.id, status: req.status, reasons: req.reasons, reviewer: req.reviewer }];
      for (var i = 0; i < items.length; i++) if (STATUSES.indexOf(items[i].status) < 0) return { ok: false, error: '알 수 없는 상태: ' + items[i].status };
      return env.lock(function () {
        var done = 0, cur = {};
        env.list().forEach(function (r) { cur[r.id] = r.status; });
        items.forEach(function (u) {
          if (cur[String(u.id)] === 'open' && u.status !== 'rejected') return;   // 진행 중인 타이머는 끝난 뒤에 검사한다 (강제 종료만 가능)
          if (env.update(String(u.id), { status: u.status, reasons: u.reasons || [], reviewer: String(u.reviewer || ''), updatedAt: new Date(env.now()).toISOString() })) done++;
        });
        env.cacheDel('live');
        return { ok: true, updated: done };
      });
    }
    return { ok: false, error: '알 수 없는 관리자 요청: ' + a };
  }
  return { ok: false, error: '알 수 없는 요청이에요.' };
}

function auth_(req, env) {
  var ms = env.getJSON('MEMBERS') || [];
  if (!ms.length) return { error: '인증 서버 준비 중이에요. 운영진에게 알려 주세요.' };
  var teamId = String(req.teamId || ''), name = String(req.member || '').trim(), pin = String(req.pin || '').trim();
  var fk = 'fail:' + teamId + ':' + name, fails = +(env.cacheGet(fk) || 0);
  if (fails >= FAIL_LIMIT) return { error: 'PIN을 여러 번 틀려서 15분 동안 잠겼어요. 잠시 후 다시 시도하세요.' };
  var me = ms.filter(function (m) { return m.teamId === teamId && m.name === name; })[0];
  if (!me || me.pin !== pin) {
    env.cachePut(fk, String(fails + 1), FAIL_WINDOW_SEC);
    return { error: me ? 'PIN이 맞지 않아요. (운영진에게 받은 6자리 숫자)' : '명단에 없는 이름이에요. 팀과 이름을 확인하세요.' };
  }
  return me;
}
function isMine_(me) { return function (r) { return r.teamId === me.teamId && r.member === me.name; }; }
function mine_(rows, me) { return rows.filter(isMine_(me)).map(publicRow_).reverse().slice(0, 60); }

/* ------------------------- 직접 입력 인증 · 필기본 ------------------------- */
function submit_(req, env, me, C) {
  var race = env.getJSON('RACE');
  if (!race) return { ok: false, error: '인증 서버 준비 중이에요.' };
  var kind = req.kind === 'note' ? 'note' : 'study', photos = Array.isArray(req.photos) ? req.photos : [];
  function check() {
    var now = env.now(), day = C.dayOf(race, now), errs;
    if (!day) return { now: now, day: 0, errs: [now < C.raceWindow(race).start ? '아직 레이스 시작 전이에요.' : '레이스 인증 기간이 끝났어요.'] };
    var live = env.list().filter(isMine_(me)).filter(function (r) { return r.status !== 'rejected'; });
    if (kind === 'study') {
      var others = [];   // 같은 날 이미 낸 공부 (직접 입력 + 타이머) — 시간 겹침·하루 한도 확인
      live.forEach(function (r) {
        if (r.kind === 'study') { if (+r.day === day) others.push(r); }
        else if (r.kind === 'timer') { var g = C.timerRange(race, r, day, now); if (g) others.push(g); }
      });
      errs = C.checkStudy({ start: req.start, end: req.end, minutes: req.minutes }, { nowMin: C.kst(now).min, minStart: C.minStart(race, day), others: others });
      if (photos.length !== 3) errs.push('타임스탬프 사진 3장(시작·중간·종료)을 모두 올려 주세요.');
    } else {
      errs = C.checkNote({ subject: req.subject }, { subjects: live.filter(function (r) { return r.kind === 'note'; }).map(function (r) { return r.subject; }) });
      if (photos.length < 1 || photos.length > 4) errs.push('필기 사진을 1~4장 올려 주세요.');
    }
    photos.forEach(function (p, i) {
      if (!p || typeof p.data !== 'string' || !p.data.length) errs.push((i + 1) + '번째 사진이 비어 있어요.');
      else if (p.data.length > MAX_PHOTO_CHARS) errs.push((i + 1) + '번째 사진이 너무 커요.');
    });
    return { now: now, day: day, errs: errs };
  }
  var v = check();
  if (v.errs.length) return { ok: false, error: v.errs[0], errors: v.errs };
  // 사진 저장은 오래 걸리므로 잠금 밖에서 먼저 하고, 기록을 쓰는 순간에만 잠근다 (그 사이 같은 사람이 또 보냈으면 다시 확인해서 막는다)
  var id = uid_(env, v.now);
  var saved = photos.map(function (p, i) {
    return { fileId: env.savePhoto(v.day, id + '-' + (i + 1) + '.jpg', p.data, p.mime || 'image/jpeg'), dhash: String(p.dhash || '').slice(0, 16), shotAt: p.shotAt || null };
  });
  return env.lock(function () {
    var v2 = check();
    if (v2.errs.length) return { ok: false, error: v2.errs[0], errors: v2.errs };
    var iso = new Date(v.now).toISOString();
    var row = {
      id: id, receivedAt: iso, day: v.day, teamId: me.teamId, teamNo: me.teamNo, member: me.name, kind: kind,
      subject: String(req.subject || '').trim().slice(0, 40), topic: String(req.topic || '').trim().slice(0, 60),
      start: kind === 'study' ? req.start : '', end: kind === 'study' ? req.end : '', minutes: kind === 'study' ? +req.minutes : 0,
      photos: saved, status: 'pending', reasons: [], reviewer: '', updatedAt: iso
    };
    env.append(row);
    env.cacheDel('live');
    return { ok: true, now: env.now(), item: publicRow_(row) };
  });
}

/* ------------------------- 타이머 인증 ------------------------- */
// op: start(사진 → 타이머 시작) · check(중간 체크 사진) · stop(끝 사진 → 검사 대기) · cancel(잘못 누른 것 취소)
function timer_(op, req, env, me, C) {
  var race = env.getJSON('RACE');
  if (!race) return { ok: false, error: '인증 서버 준비 중이에요.' };
  var now = env.now(), iso = new Date(now).toISOString(), hmNow = C.fmtHM(C.kst(now).min);
  function mineRows() { return env.list().filter(isMine_(me)); }
  function openOf(rows) { return rows.filter(function (r) { return r.kind === 'timer' && r.status === 'open'; })[0]; }
  function merge(row, p) { Object.keys(p).forEach(function (k) { row[k] = p[k]; }); return row; }
  function done(row) { env.cacheDel('live'); return { ok: true, now: env.now(), item: publicRow_(row) }; }

  if (op === 'cancel') return env.lock(function () {
    var cur = openOf(mineRows());
    if (!cur) return { ok: false, error: '진행 중인 공부가 없어요.' };
    var p = { status: 'rejected', reasons: ['직접 취소했어요.'], reviewer: 'self', end: hmNow, updatedAt: iso };
    env.update(cur.id, p);
    return done(merge(cur, p));
  });
  if (op !== 'start' && op !== 'check' && op !== 'stop') return { ok: false, error: '알 수 없는 요청이에요.' };

  var ph = req.photo;
  if (!ph || typeof ph.data !== 'string' || !ph.data.length) return { ok: false, error: '사진을 찍어 주세요.' };
  if (ph.data.length > MAX_PHOTO_CHARS) return { ok: false, error: '사진이 너무 커요.' };
  var rows = mineRows(), cur = openOf(rows), day = C.dayOf(race, now);
  if (op === 'start') {
    if (!day) return { ok: false, error: now < C.raceWindow(race).start ? '아직 레이스 시작 전이에요.' : '레이스 인증 기간이 끝났어요.' };
    if (cur && !isStale_(C, cur, now)) return { ok: false, error: '이미 진행 중인 공부가 있어요.', item: publicRow_(cur) };
    var st = C.studyState(race, rows, now)[me.teamId + '|' + me.name];
    if (st && (st.days[day] || 0) >= C.CAP_MIN) return { ok: false, error: '오늘 인정 한도(8시간)를 모두 채웠어요. 내일 또 만나요!' };
  } else {
    if (!cur) return { ok: false, error: '진행 중인 공부가 없어요. [공부 시작]을 먼저 눌러 주세요.' };
    if (isStale_(C, cur, now)) {   // 끝 사진 없이 12시간이 지난 기록: 마지막 사진까지만 인정하고 닫는다
      return env.lock(function () {
        var c2 = openOf(mineRows());
        if (c2 && isStale_(C, c2, now)) { closeStale_(env, C, race, c2, now); env.cacheDel('live'); }
        return { ok: false, error: '오래된 공부 기록이라 닫았어요. 다시 [공부 시작]을 눌러 주세요.' };
      });
    }
  }

  // 사진 저장은 잠금 밖에서 (오래 걸림). 시각은 요청을 받은 순간(now)
  var id = op === 'start' ? uid_(env, now) : cur.id, n = op === 'start' ? 1 : (cur.photos || []).length + 1;
  // 같은 체크 사진이 방금 이미 들어와 있으면(전송이 끊겨 다시 보낸 것) 한 번만 기록
  var lastShot = cur && (cur.photos || [])[(cur.photos || []).length - 1], hash = String(ph.dhash || '').slice(0, 16);
  if (op === 'check' && lastShot && hash && lastShot.dhash === hash && now - (+lastShot.at || 0) < 120000 && (cur.photos || []).length > 1) return { ok: true, now: env.now(), item: publicRow_(cur) };
  var shot = { fileId: env.savePhoto(op === 'start' ? day : cur.day, id + '-' + n + '.jpg', ph.data, ph.mime || 'image/jpeg'), dhash: hash, at: now, shotAt: ph.shotAt ? String(ph.shotAt).slice(0, 19) : null };

  return env.lock(function () {
    var again = openOf(mineRows());
    if (op === 'start') {
      if (again && !isStale_(C, again, now)) return { ok: false, error: '이미 진행 중인 공부가 있어요.', item: publicRow_(again) };
      if (again) closeStale_(env, C, race, again, now);
      var row = { id: id, receivedAt: iso, day: day, teamId: me.teamId, teamNo: me.teamNo, member: me.name, kind: 'timer', subject: '', topic: '',
        start: hmNow, end: '', minutes: 0, photos: [shot], status: 'open', reasons: [], reviewer: '', updatedAt: iso };
      env.append(row);
      return done(row);
    }
    if (!again || again.id !== cur.id) return { ok: false, error: '진행 중인 공부가 없어요.' };
    var photos = (again.photos || []).slice(), last = photos.length ? +photos[photos.length - 1].at || 0 : 0;
    if (shot.at <= last) shot.at = last + 1;
    photos.push(shot);
    var p = { photos: photos, updatedAt: iso };
    if (op === 'stop') {
      var min = Math.floor(C.creditShots(race, photos.map(function (x) { return +x.at; }), null).ms / 60e3);
      p.end = hmNow; p.minutes = min;
      if (min >= 1) p.status = 'pending';
      else { p.status = 'rejected'; p.reasons = ['1분이 지나지 않아 기록하지 않았어요.']; p.reviewer = 'auto'; }
    }
    env.update(again.id, p);
    return done(merge(again, p));
  });
}
// 끝 사진 없이 오래된 타이머: 마지막 사진까지만 인정하고 닫는다
function isStale_(C, r, now) {
  if (r.kind !== 'timer' || r.status !== 'open') return false;
  var t = C.shotTimes(r);
  return !t.length || now - t[t.length - 1] > C.STALE_MIN * 60e3;
}
function closeStale_(env, C, race, r, now) {
  var t = C.shotTimes(r), min = Math.floor(C.creditShots(race, t, null).ms / 60e3);
  var p = { end: t.length ? C.fmtHM(C.kst(t[t.length - 1]).min) : '', minutes: min, reviewer: 'auto', updatedAt: new Date(now).toISOString() };
  if (min >= 1) { p.status = 'pending'; p.reasons = []; }
  else { p.status = 'rejected'; p.reasons = ['끝 사진이 없어서 인정되지 않았어요. 실제로 공부했다면 직접 입력으로 인증해 주세요.']; }
  env.update(r.id, p);
}
// rows 가운데 오래된 타이머를 닫는다. 바뀐 것이 있으면 true
function sweep_(env, C, rows) {
  var race = env.getJSON('RACE'), now = env.now();
  if (!race) return false;
  var stale = rows.filter(function (r) { return isStale_(C, r, now); });
  if (!stale.length) return false;
  return env.lock(function () {
    var cur = env.list(), n = 0;
    stale.forEach(function (s) {
      var r = cur.filter(function (x) { return x.id === s.id; })[0];
      if (r && isStale_(C, r, now)) { closeStale_(env, C, race, r, now); n++; }
    });
    if (n) env.cacheDel('live');
    return n > 0;
  }) === true;
}

/* ------------------------- 우리 팀 현황 (같은 팀원에게만) ------------------------- */
function team_(env, me, C) {
  var race = env.getJSON('RACE');
  if (!race) return { ok: false, error: '인증 서버 준비 중이에요.' };
  var rows = env.list();
  if (sweep_(env, C, rows.filter(isMine_(me)))) rows = env.list();
  var now = env.now(), teamRows = rows.filter(function (r) { return r.teamId === me.teamId; });
  var st = C.studyState(race, teamRows, now), notes = {};
  var members = (env.getJSON('MEMBERS') || []).filter(function (m) { return m.teamId === me.teamId; }).map(function (m) {
    var o = st[m.teamId + '|' + m.name] || { days: {}, on: false, open: null, since: 0, last: 0, until: 0 }, days = {};
    Object.keys(o.days).forEach(function (d) { days[d] = Math.round(Math.min(C.CAP_MIN, o.days[d]) * 100) / 100; });
    return { name: m.name, on: o.on, open: !!o.open, since: o.since, last: o.last, until: o.until, days: days };
  });
  teamRows.forEach(function (r) { if (r.kind === 'note' && r.status !== 'rejected' && r.status !== 'flagged') notes[r.day] = (notes[r.day] || 0) + 1; });
  return { ok: true, now: now, mode: liveMode_(env), members: members, notes: notes, items: mine_(rows, me) };
}

/* ------------------------- 실시간 요약 (누구나 · 이름 없이 팀별 숫자만) ------------------------- */
function liveMode_(env) { var m = env.getJSON('LIVE'); return LIVE_MODES.indexOf(m) < 0 ? 'off' : m; }
function live_(env, C) {
  var out = null, hit = env.cacheGet('live');
  if (hit) { try { out = JSON.parse(hit); } catch (x) { out = null; } }
  if (!out) {
    var mode = liveMode_(env), race = env.getJSON('RACE');
    out = { ok: true, now: env.now(), mode: mode };
    if (mode !== 'off' && race) {
      var t = C.liveTeams(race, env.list(), out.now);
      out.teams = {};
      Object.keys(t).forEach(function (id) { out.teams[id] = mode === 'position' ? t[id] : { on: t[id].on }; });   // 엔진만: 공부 중 인원 수만
    }
    env.cachePut('live', JSON.stringify(out), LIVE_TTL_SEC);
  }
  out.served = env.now();   // now = 요약을 계산한 시각, served = 지금 (화면이 그 사이 흐른 시간을 이어 그린다)
  return out;
}

function uid_(env, now) { return now.toString(36) + Math.floor(env.random() * 1679616).toString(36); }
// 팀원 화면에 보내는 기록: 사진은 장수만, 타이머는 사진을 받은 시각들(shots)
function publicRow_(r) {
  var o = { id: r.id, receivedAt: r.receivedAt, day: r.day, kind: r.kind, subject: r.subject, topic: r.topic, start: r.start, end: r.end, minutes: r.minutes,
    photos: (r.photos || []).length, status: r.status, reasons: r.status === 'rejected' || r.status === 'flagged' ? r.reasons : [] };
  if (r.kind === 'timer') o.shots = (r.photos || []).map(function (p) { return +p.at || 0; });
  return o;
}

/* ------------------------- 구글 서비스 연결 ------------------------- */
function sheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet(), sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) { sh = ss.insertSheet(SHEET_NAME); sh.appendRow(COLS); sh.setFrozenRows(1); }
  return sh;
}
function folder_() {
  var p = PropertiesService.getScriptProperties(), id = p.getProperty('FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (x) { /* 지워졌으면 새로 만든다 */ } }
  var f = DriveApp.createFolder('학점스텔라 인증 사진 (비공개)');
  p.setProperty('FOLDER_ID', f.getId());
  return f;
}
function gasEnv_() {
  var P = PropertiesService.getScriptProperties(), cache = CacheService.getScriptCache();
  function rows() {
    var sh = sheet_(), v = sh.getDataRange().getValues(), head = v[0], out = [];
    for (var i = 1; i < v.length; i++) {
      var o = { _row: i + 1 };
      head.forEach(function (h, j) { o[h] = v[i][j]; });
      ['photos', 'reasons'].forEach(function (k) { try { o[k] = o[k] ? JSON.parse(o[k]) : []; } catch (x) { o[k] = []; } });
      o.day = +o.day; o.teamNo = +o.teamNo; o.minutes = +o.minutes || 0;
      ['start', 'end'].forEach(function (k) { o[k] = String(o[k] || ''); });
      out.push(o);
    }
    return out;
  }
  function cells(o) { return COLS.map(function (k) { var x = o[k]; return (k === 'photos' || k === 'reasons') ? JSON.stringify(x || []) : (x == null ? '' : x); }); }
  var dayFolders = {};
  return {
    now: function () { return Date.now(); },
    random: Math.random,
    getProp: function (k) { return P.getProperty(k); },
    // 팀원 명단·일정·공개 범위는 요청마다 읽으므로 10분 동안 캐시에 둔다 (스크립트 속성 읽기 횟수 한도 절약)
    getJSON: function (k) {
      var s = cache.get('p:' + k);
      if (s == null) { s = P.getProperty(k) || 'null'; try { cache.put('p:' + k, s, 600); } catch (x) { /* 너무 크면 캐시 없이 */ } }
      try { return JSON.parse(s); } catch (x) { return null; }
    },
    setJSON: function (k, v) { var s = JSON.stringify(v); P.setProperty(k, s); try { cache.put('p:' + k, s, 600); } catch (x) { cache.remove('p:' + k); } },
    cacheGet: function (k) { return cache.get(k); },
    cachePut: function (k, v, sec) { cache.put(k, v, sec); },
    cacheDel: function (k) { cache.remove(k); },
    // 기록을 바꾸는 부분은 한 번에 하나씩
    lock: function (fn) {
      var lock = LockService.getScriptLock();
      try { lock.waitLock(25000); } catch (x) { return { ok: false, error: '지금 접속이 많아요. 잠시 후 다시 시도해 주세요.' }; }
      try { return fn(); } finally { lock.releaseLock(); }
    },
    list: function () { return rows().map(function (o) { delete o._row; return o; }); },
    append: function (o) {
      var sh = sheet_();
      sh.getRange(sh.getLastRow() + 1, 1, 1, COLS.length).setNumberFormat('@').setValues([cells(o)]);   // 시각을 글자 그대로 (시트가 날짜로 바꾸지 않게)
    },
    update: function (id, patch) {
      var all = rows(), o = all.filter(function (r) { return r.id === id; })[0];
      if (!o) return false;
      Object.keys(patch).forEach(function (k) { o[k] = patch[k]; });
      sheet_().getRange(o._row, 1, 1, COLS.length).setNumberFormat('@').setValues([cells(o)]);
      return true;
    },
    savePhoto: function (day, name, b64, mime) {
      var key = 'DAY ' + (day < 10 ? '0' : '') + day;
      if (!dayFolders[key]) {
        var root = folder_(), it = root.getFoldersByName(key);
        if (it.hasNext()) dayFolders[key] = it.next();
        else {   // 그날 첫 사진: 같은 순간에 온 두 요청이 폴더를 두 개 만들지 않게 잠그고 다시 확인
          var lk = LockService.getScriptLock(), got = lk.tryLock(20000);
          try { it = root.getFoldersByName(key); dayFolders[key] = it.hasNext() ? it.next() : root.createFolder(key); }
          finally { if (got) lk.releaseLock(); }
        }
      }
      return dayFolders[key].createFile(Utilities.newBlob(Utilities.base64Decode(b64), /^image\/(jpeg|png|webp)$/.test(mime) ? mime : 'image/jpeg', name)).getId();
    },
    readPhoto: function (fileId) {
      try {
        var f = DriveApp.getFileById(fileId), parents = f.getParents(), ok = false, root = folder_().getId();
        while (parents.hasNext()) { var p = parents.next(); if (p.getId() === root) ok = true; var gp = p.getParents(); while (gp.hasNext()) if (gp.next().getId() === root) ok = true; }
        if (!ok) return null;   // 인증 사진 폴더 밖의 파일은 읽지 않는다
        var b = f.getBlob();
        return { mime: b.getContentType(), data: Utilities.base64Encode(b.getBytes()) };
      } catch (x) { return null; }
    }
  };
}
