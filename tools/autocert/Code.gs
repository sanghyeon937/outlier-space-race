/* 학점스텔라 자동 인증 서버 — 이 파일 전체를 Apps Script 편집기의 Code.gs 에 붙여넣으세요.
 * 직접 고치지 말고 tools/autocert/server.gs · js/autocert.js 를 고친 뒤 node tools/autocert/build.js 로 다시 만드세요. */

/*!
 * 학점스텔라 — 자동 인증 공통 로직 (window.RaceCert)
 * 같은 코드를 세 곳에서 쓴다:
 *  1) submit.html (팀원 인증 페이지) — 보내기 전 입력 확인
 *  2) Google Apps Script 인증 서버 (tools/autocert/Code.gs 에 그대로 들어감) — 접수 확인
 *  3) 이 Mac의 자동 검사 (tools/autocert/autocert.js) — 사진 판독 결과로 승인/확인 필요 결정, race.js 기록 반영
 * 브라우저 API나 Node API를 쓰지 않는다 (Apps Script에서도 돌아야 함).
 */
(function (root) {
  'use strict';

  var KST = 9 * 3600e3, DAY_MS = 86400e3;
  var CAP_MIN = 8 * 60;          // 1인 하루 개인 공부 인정 한도 (engine.js TYPES.study_solo.cap 과 같아야 함)
  var STEP_MIN = 30;             // 30분 단위
  var TOL_MIN = 20;              // 사진 시각과 적은 시각의 허용 차이
  var REVEAL_HOUR = 12;          // 다음 날 12:00 공개

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function utcOf(iso) { var p = String(iso).split('-').map(Number); return Date.UTC(p[0], p[1] - 1, p[2]); }
  function isoOf(ms) { return new Date(ms).toISOString().slice(0, 10); }

  /* ---------------- 시간 ---------------- */
  // 'HH:MM' → 자정부터 분. 잘못된 값은 NaN
  function hm(s) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim());
    if (!m) return NaN;
    var h = +m[1], mi = +m[2];
    return (h <= 24 && mi < 60 && h * 60 + mi <= 1440) ? h * 60 + mi : NaN;
  }
  function fmtHM(min) { return pad2(Math.floor(min / 60)) + ':' + pad2(min % 60); }
  function fmtDur(min) { var h = Math.floor(min / 60), m = min % 60; return (h ? h + '시간' : '') + (h && m ? ' ' : '') + (m || !h ? m + '분' : ''); }
  // 타임스탬프(ms) → 한국 시간 날짜·분
  function kst(ms) { var d = new Date(ms + KST); return { date: d.toISOString().slice(0, 10), min: d.getUTCHours() * 60 + d.getUTCMinutes() }; }

  /* ---------------- 대회 기간 ---------------- */
  function raceWindow(cfg) {
    var st = hm(cfg.startTime || '00:00'); if (isNaN(st)) st = 0;
    var start = utcOf(cfg.startDate) - KST + st * 60e3;
    var end = utcOf(cfg.startDate) - KST + cfg.days * DAY_MS - 1000;   // 마지막 날 23:59:59
    return { start: start, end: end };
  }
  // 그날 인정되는 가장 이른 공부 시작(분): DAY 01은 출발 시각, 나머지는 0시
  function minStart(cfg, day) {
    if (+day !== 1) return 0;
    var st = hm(cfg.startTime || '00:00'); return isNaN(st) ? 0 : st;
  }
  // 접수 시각 → DAY 번호 (기간 밖이면 0)
  function dayOf(cfg, ms) {
    var w = raceWindow(cfg);
    if (!(ms >= w.start && ms <= w.end)) return 0;
    return Math.floor((ms + KST - utcOf(cfg.startDate)) / DAY_MS) + 1;
  }
  function dayISO(cfg, day) { return isoOf(utcOf(cfg.startDate) + (day - 1) * DAY_MS); }
  function dayLabel(cfg, day) {
    var d = new Date(utcOf(cfg.startDate) + (day - 1) * DAY_MS);
    return 'DAY ' + pad2(day) + ' · ' + (d.getUTCMonth() + 1) + '.' + d.getUTCDate() + '(' + '일월화수목금토'.charAt(d.getUTCDay()) + ')';
  }
  // 지금 사이트에 공개해도 되는 마지막 DAY (DAY n 기록은 다음 날 12:00 공개)
  function revealDay(cfg, ms) {
    var k = kst(ms), today = Math.floor((utcOf(k.date) - utcOf(cfg.startDate)) / DAY_MS) + 1;
    var d = today - (k.min >= REVEAL_HOUR * 60 ? 1 : 2);
    return Math.max(0, Math.min(cfg.days, d));
  }

  /* ---------------- 접수 확인 (페이지·서버 공통) ---------------- */
  // form: { start, end, minutes }, ctx: { nowMin: 오늘이면 지금 시각(분), others: 같은 날 이미 낸 공부 인증들 }
  function checkStudy(form, ctx) {
    ctx = ctx || {};
    var e = [], s = hm(form.start), t = hm(form.end), m = +form.minutes;
    if (isNaN(s) || isNaN(t)) { e.push('시작·종료 시각을 입력하세요.'); return e; }
    if (t <= s) e.push('종료 시각이 시작 시각보다 늦어야 해요. (자정을 넘긴 공부는 나눠서 인증하세요)');
    if (ctx.minStart && s < ctx.minStart) e.push('DAY 01은 출발 시각(' + fmtHM(ctx.minStart) + ') 이후에 시작한 공부만 인정돼요.');
    if (!(m >= STEP_MIN) || m % STEP_MIN) e.push('순공부 시간은 30분 단위로 골라 주세요.');
    else if (t > s && m > t - s) e.push('순공부 시간(' + fmtDur(m) + ')이 시작~종료 사이(' + fmtDur(t - s) + ')보다 길어요.');
    if (ctx.nowMin != null && t > ctx.nowMin + 5) e.push('종료 시각이 아직 오지 않았어요. 공부를 마친 뒤 인증하세요.');
    var used = 0;
    (ctx.others || []).forEach(function (o) {
      var os = hm(o.start), ot = hm(o.end);
      used += +o.minutes || 0;
      if (!isNaN(os) && !isNaN(ot) && s < ot && os < t) e.push('이미 인증한 ' + o.start + '~' + o.end + ' 공부와 시간이 겹쳐요.');
    });
    if (m > 0 && used + m > CAP_MIN) e.push('하루 인정 한도(8시간)를 넘어요. 오늘 남은 인정 시간: ' + fmtDur(Math.max(0, CAP_MIN - used)));
    return e;
  }
  function normSubject(s) { return String(s || '').replace(/\s+/g, '').toLowerCase(); }
  // form: { subject }, ctx: { subjects: 이 팀원이 이미 낸 필기본 과목들 }
  function checkNote(form, ctx) {
    var e = [], subj = String(form.subject || '').trim();
    if (!subj) e.push('과목명을 입력하세요.');
    else if (subj.length > 40) e.push('과목명이 너무 길어요.');
    else if ((ctx && ctx.subjects || []).some(function (x) { return normSubject(x) === normSubject(subj); })) e.push(subj + ' 필기본은 이미 제출했어요. (과목당 1건만 인정)');
    return e;
  }

  /* ---------------- 사진 판독 결과 → 승인 / 확인 필요 ---------------- */
  var PHOTO_LABEL = ['시작', '중간', '종료'];
  function hamming(a, b) {   // 16진수 64비트 해시 비교
    if (!a || !b || a.length !== b.length) return 99;
    var d = 0;
    for (var i = 0; i < a.length; i++) { var x = parseInt(a[i], 16) ^ parseInt(b[i], 16); while (x) { d += x & 1; x >>= 1; } }
    return d;
  }
  // sub: 제출 1건, readings: 사진마다 AI 판독 결과 { ok, timestamp, date, time, studying, notes }, ctx: { cfg, dupes: [사유] }
  function decide(sub, readings, ctx) {
    var why = [], cfg = ctx.cfg, dayDate = dayISO(cfg, sub.day);
    (ctx.dupes || []).forEach(function (d) { why.push(d); });
    readings = readings || [];
    if (sub.kind === 'note') {
      if (!readings.length || readings.some(function (r) { return !r || !r.ok; })) why.push('필기 사진을 읽지 못했어요.');
      else if (!readings.some(function (r) { return r.notes; })) why.push('필기본(직접 쓴 필기) 사진으로 보이지 않아요.');
      return { status: why.length ? 'flagged' : 'approved', reasons: why };
    }
    var s = hm(sub.start), t = hm(sub.end), times = [], ms = minStart(cfg, sub.day);
    if (ms && s < ms) why.push('DAY 01은 출발 시각(' + fmtHM(ms) + ') 이후에 시작한 공부만 인정돼요. (적은 시작 ' + sub.start + ')');
    else if (ms && times0Early(readings, ms)) why.push('시작 사진 시각이 출발 시각(' + fmtHM(ms) + ')보다 일러요.');
    for (var i = 0; i < 3; i++) {
      var r = readings[i], lb = PHOTO_LABEL[i] + ' 사진';
      times[i] = null;
      if (!r || !r.ok) { why.push(lb + '을 읽지 못했어요.'); continue; }
      if (!r.timestamp) { why.push(lb + '에 타임스탬프(날짜·시각)가 보이지 않아요.'); continue; }
      if (r.date && r.date !== dayDate) why.push(lb + ' 날짜(' + r.date + ')가 인증일(' + dayDate + ')과 달라요.');
      var tm = hm(r.time);
      if (isNaN(tm)) why.push(lb + '의 시각을 읽지 못했어요.'); else times[i] = tm;
      if (r.studying === false) why.push(lb + '이 공부 장면으로 보이지 않아요.');
    }
    if (times[0] != null && Math.abs(times[0] - s) > TOL_MIN) why.push('시작 사진 ' + fmtHM(times[0]) + ' — 적은 시작 ' + sub.start + '와 ' + Math.abs(times[0] - s) + '분 차이');
    if (times[2] != null && Math.abs(times[2] - t) > TOL_MIN) why.push('종료 사진 ' + fmtHM(times[2]) + ' — 적은 종료 ' + sub.end + '와 ' + Math.abs(times[2] - t) + '분 차이');
    if (times[1] != null && (times[1] < s - TOL_MIN || times[1] > t + TOL_MIN)) why.push('중간 사진 ' + fmtHM(times[1]) + '이 공부 시간(' + sub.start + '~' + sub.end + ') 밖이에요.');
    if (times[0] != null && times[2] != null && +sub.minutes > times[2] - times[0] + TOL_MIN) why.push('사진 기준 공부 시간(' + fmtDur(Math.max(0, times[2] - times[0])) + ')보다 적은 순공부 시간(' + fmtDur(+sub.minutes) + ')이 길어요.');
    return { status: why.length ? 'flagged' : 'approved', reasons: why };
  }
  function times0Early(readings, ms) {
    var r = readings && readings[0], tm = r && r.ok && r.timestamp ? hm(r.time) : NaN;
    return !isNaN(tm) && tm < ms - TOL_MIN;
  }
  // 같은 사진 다시 쓰기 찾기
  //  - 한 제출 안에서 같은 사진을 여러 칸에 올린 경우
  //  - 먼저 접수된 다른 제출(불인정 제외)의 사진과 거의 같은 경우 — 원래 사진을 낸 사람은 표시하지 않고, 나중에 낸 쪽만
  function findDupes(sub, subs) {
    var out = [], seen = {}, ps = sub.photos || [];
    var label = function (i) { return sub.kind === 'note' ? '필기 사진 ' + (i + 1) : PHOTO_LABEL[i] + ' 사진'; };
    for (var i = 0; i < ps.length; i++) for (var j = i + 1; j < ps.length; j++)
      if (ps[i] && ps[j] && ps[i].dhash && hamming(ps[i].dhash, ps[j].dhash) <= 4) out.push(label(i) + '과 ' + label(j) + '이 같은 사진이에요.');
    ps.forEach(function (p, i) {
      if (!p || !p.dhash) return;
      subs.forEach(function (o) {
        if (o.id === sub.id || o.status === 'rejected' || !(String(o.receivedAt) < String(sub.receivedAt)) || seen[i + '|' + o.id]) return;
        if ((o.photos || []).some(function (q) { return q && q.dhash && hamming(p.dhash, q.dhash) <= 4; })) {
          seen[i + '|' + o.id] = 1;
          out.push(label(i) + '이 먼저 낸 ' + o.teamNo + '팀 ' + o.member + ' DAY ' + o.day + ' 제출 사진과 거의 같아요.');
        }
      });
    });
    return out;
  }

  /* ---------------- 승인된 인증 → race.js 기록 (자동 검사·운영 도구 공통) ---------------- */
  function entryIdOf(sub) { return 'c' + sub.id; }
  // data: race 데이터(정규화된 것), subs: 서버의 제출 목록, upto: 반영할 마지막 DAY
  // 승인된 것은 기록에 넣고(이미 있으면 그대로), 불인정·확인 필요로 바뀐 것은 기록에서 뺀다. data 는 바꾸지 않는다.
  function syncLedger(data, subs, upto) {
    var R = root.Race, ledger = data.ledger.slice(), rep = { added: [], removed: [], skipped: [] };
    var has = {}; ledger.forEach(function (e) { has[e.id] = true; });
    var teamOf = {}; data.teams.forEach(function (t) { teamOf[t.id] = t; });
    subs.slice().sort(function (a, b) { return String(a.receivedAt).localeCompare(String(b.receivedAt)); }).forEach(function (s) {
      var id = entryIdOf(s);
      if (+s.day < (+data.config.certFrom || 1)) return;   // 인증 페이지 시작 전(시험 제출 등)은 반영하지 않음
      if (s.status !== 'approved') {
        if (has[id]) { ledger = ledger.filter(function (e) { return e.id !== id; }); has[id] = false; rep.removed.push({ sub: s, id: id }); }
        return;
      }
      if (has[id] || !(s.day >= 1 && s.day <= upto)) return;
      var team = teamOf[s.teamId];
      if (!team) { rep.skipped.push({ sub: s, why: '팀이 없어요 (' + s.teamNo + '팀)' }); return; }
      var e = { id: id, day: s.day, team: team.id, member: s.member, auto: s.id, at: s.receivedAt };
      if (s.kind === 'note') {
        e.type = 'note'; e.qty = 1; e.target = String(s.subject || '').trim(); e.memo = '자동 인증' + (s.topic ? ' · ' + s.topic : '');
      } else {
        var used = ledger.filter(function (x) { return x.type === 'study_solo' && x.team === team.id && x.member === s.member && +x.day === +s.day; })
          .reduce(function (a, x) { return a + (+x.qty || 0); }, 0);
        var qty = Math.floor((+s.minutes || 0) / STEP_MIN) / 2, room = CAP_MIN / 60 - used;
        if (room <= 0) { rep.skipped.push({ sub: s, why: '하루 8시간 한도를 이미 채웠어요' }); return; }
        e.type = 'study_solo'; e.qty = Math.min(qty, room);
        e.memo = '자동 인증 · ' + s.start + '–' + s.end + (s.subject ? ' · ' + s.subject : '') + (e.qty < qty ? ' (한도로 ' + e.qty + '시간만 인정)' : '');
      }
      e.pts = R.entryPoints(e);
      var w = R.validate({ config: data.config, teams: data.teams, ledger: ledger, publishedThrough: data.publishedThrough }, e);
      if (w.length) { rep.skipped.push({ sub: s, why: w.join(' / ') }); return; }
      ledger.push(e); has[id] = true; rep.added.push({ sub: s, entry: e });
    });
    return { ledger: ledger, report: rep };
  }

  // 기록에서 저절로 정해지는 팀 보너스: 전원 하루 2시간, 전원 3일 연속, 전원 매일 (운영 도구 '자동 제안'과 같은 규칙)
  function autoBonuses(data, upto) {
    var R = root.Race, ledger = data.ledger.slice(), added = [], cfg = data.config;
    function hours(t, d) {
      return t.members.filter(function (m) { return m.name; }).map(function (m) {
        return ledger.filter(function (e) { return e.type === 'study_solo' && e.team === t.id && e.member === m.name && +e.day === d; })
          .reduce(function (a, e) { return a + (+e.qty || 0); }, 0);
      });
    }
    function has(t, type, d) { return ledger.some(function (e) { return e.team === t.id && e.type === type && (d == null || +e.day === d); }); }
    function add(t, type, d, memo) {
      var e = { id: 'cb' + type + '-' + t.id + '-' + d, day: d, team: t.id, type: type, memo: memo, auto: 'bonus', at: new Date().toISOString() };
      e.pts = R.entryPoints(e); ledger.push(e); added.push(e);
    }
    data.teams.forEach(function (t) {
      if (!(t.members || []).some(function (m) { return m.name; })) return;
      var streak = 0;
      for (var d = 1; d <= upto; d++) {
        var h = hours(t, d);
        if (h.every(function (x) { return x >= 2; }) && !has(t, 'daily2h', d)) add(t, 'daily2h', d, '자동 — 팀원 전원 2시간 이상');
        streak = h.every(function (x) { return x > 0; }) ? streak + 1 : 0;
        if (streak >= 3 && !has(t, 'streak3')) add(t, 'streak3', d, '자동 — 전원 3일 연속 인증');
        if (d === cfg.days && streak >= cfg.days && !has(t, 'streak_all')) add(t, 'streak_all', d, '자동 — 전원 매일 인증');
      }
    });
    return { ledger: ledger, added: added };
  }

  root.RaceCert = {
    CAP_MIN: CAP_MIN, STEP_MIN: STEP_MIN, TOL_MIN: TOL_MIN, PHOTO_LABEL: PHOTO_LABEL,
    hm: hm, fmtHM: fmtHM, fmtDur: fmtDur, kst: kst, pad2: pad2,
    raceWindow: raceWindow, dayOf: dayOf, dayISO: dayISO, dayLabel: dayLabel, revealDay: revealDay,
    checkStudy: checkStudy, minStart: minStart, checkNote: checkNote, normSubject: normSubject,
    hamming: hamming, decide: decide, findDupes: findDupes,
    entryIdOf: entryIdOf, syncLedger: syncLedger, autoBonuses: autoBonuses
  };
})(typeof window !== 'undefined' ? window : globalThis);

/* =====================================================================
 * 학점스텔라 자동 인증 서버 (Google Apps Script 웹 앱)
 *  - 팀원이 submit.html 에서 보낸 공부 인증·필기본을 받아
 *    사진은 내 구글 드라이브의 비공개 폴더에, 기록은 이 스프레드시트의 '인증' 시트에 저장한다.
 *  - 개인 PIN 으로 본인 확인 (PIN 은 이 스크립트 속성에만 저장, 사이트·저장소에 올라가지 않음)
 *  - 운영 도구(admin.html)와 이 Mac의 자동 검사는 관리자 키(ADMIN_KEY)로 목록·사진을 읽고 승인/불인정을 기록한다.
 * 설치 방법: tools/autocert/README.md
 * ===================================================================== */

var SHEET_NAME = '인증';
var COLS = ['id', 'receivedAt', 'day', 'teamId', 'teamNo', 'member', 'kind', 'subject', 'topic', 'start', 'end', 'minutes', 'photos', 'status', 'reasons', 'reviewer', 'updatedAt'];
var MAX_PHOTO_CHARS = 3500000;     // 사진 1장 base64 최대 약 2.6MB (페이지가 1600px로 줄여서 보내므로 보통 300KB 안팎)
var FAIL_LIMIT = 8, FAIL_WINDOW_SEC = 900;   // PIN 8번 틀리면 15분 잠금
var STATUSES = ['pending', 'approved', 'flagged', 'rejected'];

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
function doGet() { return out_({ ok: true, service: 'hakjeom-autocert', v: 1 }); }
function doPost(e) {
  var req;
  try { req = JSON.parse((e && e.postData && e.postData.contents) || '{}'); }
  catch (x) { return out_({ ok: false, error: '요청 형식이 잘못되었습니다.' }); }
  var lock = LockService.getScriptLock();
  try { lock.waitLock(25000); } catch (x) { return out_({ ok: false, error: '지금 접속이 많아요. 잠시 후 다시 보내 주세요.' }); }
  try { return out_(handle_(req, gasEnv_())); }
  catch (x) { return out_({ ok: false, error: '서버 오류: ' + (x && x.message || x) }); }
  finally { lock.releaseLock(); }
}
function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

/* ------------------------- 요청 처리 (테스트에서 가짜 env 로 그대로 실행) ------------------------- */
function handle_(req, env) {
  var C = globalThis.RaceCert, a = String(req && req.action || '');
  if (a === 'ping') return { ok: true, ready: !!env.getJSON('RACE'), members: (env.getJSON('MEMBERS') || []).length };

  if (a === 'submit' || a === 'mine') {
    var me = auth_(req, env);
    if (me.error) return { ok: false, error: me.error };
    var rows = env.list().filter(function (r) { return r.teamId === me.teamId && r.member === me.name; });
    if (a === 'mine') return { ok: true, items: rows.map(publicRow_).reverse().slice(0, 60) };
    return submit_(req, env, me, rows, C);
  }

  if (a.indexOf('admin.') === 0) {
    var key = env.getProp('ADMIN_KEY');
    if (!key || String(req.key || '') !== key) return { ok: false, error: '관리자 키가 맞지 않아요.' };
    if (a === 'admin.ping') return { ok: true, ready: !!env.getJSON('RACE'), members: (env.getJSON('MEMBERS') || []).length, count: env.list().length };
    if (a === 'admin.getMembers') return { ok: true, members: env.getJSON('MEMBERS') || [], race: env.getJSON('RACE') };
    if (a === 'admin.setup') {
      var c = req.race || {}, ms = req.members;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(c.startDate) || !(c.days >= 1)) return { ok: false, error: '대회 일정이 잘못되었어요.' };
      if (!Array.isArray(ms) || ms.some(function (m) { return !m.teamId || !m.name || !/^\d{6}$/.test(String(m.pin)); })) return { ok: false, error: '팀원·PIN 목록이 잘못되었어요.' };
      env.setJSON('RACE', { startDate: c.startDate, startTime: c.startTime || '00:00', days: +c.days });
      env.setJSON('MEMBERS', ms.map(function (m) { return { teamId: m.teamId, teamNo: +m.teamNo, name: String(m.name), pin: String(m.pin) }; }));
      return { ok: true, members: ms.length };
    }
    if (a === 'admin.list') {
      var list = env.list();
      if (req.day) list = list.filter(function (r) { return +r.day === +req.day; });
      if (req.status) list = list.filter(function (r) { return [].concat(req.status).indexOf(r.status) >= 0; });
      return { ok: true, items: list };
    }
    if (a === 'admin.photo') {
      var ph = env.readPhoto(String(req.fileId || ''));
      return ph ? { ok: true, mime: ph.mime, data: ph.data } : { ok: false, error: '사진을 찾을 수 없어요.' };
    }
    if (a === 'admin.update') {
      var items = req.items || [{ id: req.id, status: req.status, reasons: req.reasons, reviewer: req.reviewer }], done = 0;
      for (var i = 0; i < items.length; i++) {
        var u = items[i];
        if (STATUSES.indexOf(u.status) < 0) return { ok: false, error: '알 수 없는 상태: ' + u.status };
        if (env.update(String(u.id), { status: u.status, reasons: u.reasons || [], reviewer: String(u.reviewer || ''), updatedAt: new Date(env.now()).toISOString() })) done++;
      }
      return { ok: true, updated: done };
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

function submit_(req, env, me, rows, C) {
  var race = env.getJSON('RACE');
  if (!race) return { ok: false, error: '인증 서버 준비 중이에요.' };
  var now = env.now(), day = C.dayOf(race, now);
  if (!day) return { ok: false, error: now < C.raceWindow(race).start ? '아직 레이스 시작 전이에요.' : '레이스 인증 기간이 끝났어요.' };
  var kind = req.kind === 'note' ? 'note' : 'study', live = rows.filter(function (r) { return r.status !== 'rejected'; });
  var photos = Array.isArray(req.photos) ? req.photos : [];
  var errs;
  if (kind === 'study') {
    var k = C.kst(now);
    errs = C.checkStudy({ start: req.start, end: req.end, minutes: req.minutes },
      { nowMin: k.min, minStart: C.minStart(race, day), others: live.filter(function (r) { return r.kind === 'study' && +r.day === day; }) });
    if (photos.length !== 3) errs.push('타임스탬프 사진 3장(시작·중간·종료)을 모두 올려 주세요.');
  } else {
    errs = C.checkNote({ subject: req.subject }, { subjects: live.filter(function (r) { return r.kind === 'note'; }).map(function (r) { return r.subject; }) });
    if (photos.length < 1 || photos.length > 4) errs.push('필기 사진을 1~4장 올려 주세요.');
  }
  photos.forEach(function (p, i) {
    if (!p || typeof p.data !== 'string' || !p.data.length) errs.push((i + 1) + '번째 사진이 비어 있어요.');
    else if (p.data.length > MAX_PHOTO_CHARS) errs.push((i + 1) + '번째 사진이 너무 커요.');
  });
  if (errs.length) return { ok: false, error: errs[0], errors: errs };

  var id = uid_(env, now);
  var saved = photos.map(function (p, i) {
    return { fileId: env.savePhoto(day, id + '-' + (i + 1) + '.jpg', p.data, p.mime || 'image/jpeg'), dhash: String(p.dhash || '').slice(0, 16), shotAt: p.shotAt || null };
  });
  var row = {
    id: id, receivedAt: new Date(now).toISOString(), day: day, teamId: me.teamId, teamNo: me.teamNo, member: me.name, kind: kind,
    subject: String(req.subject || '').trim().slice(0, 40), topic: String(req.topic || '').trim().slice(0, 60),
    start: kind === 'study' ? req.start : '', end: kind === 'study' ? req.end : '', minutes: kind === 'study' ? +req.minutes : 0,
    photos: saved, status: 'pending', reasons: [], reviewer: '', updatedAt: new Date(now).toISOString()
  };
  env.append(row);
  return { ok: true, item: publicRow_(row) };
}
function uid_(env, now) { return now.toString(36) + Math.floor(env.random() * 1679616).toString(36); }
function publicRow_(r) {
  return { id: r.id, receivedAt: r.receivedAt, day: r.day, kind: r.kind, subject: r.subject, topic: r.topic, start: r.start, end: r.end, minutes: r.minutes,
    photos: (r.photos || []).length, status: r.status, reasons: r.status === 'rejected' || r.status === 'flagged' ? r.reasons : [] };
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
    getJSON: function (k) { try { return JSON.parse(P.getProperty(k) || 'null'); } catch (x) { return null; } },
    setJSON: function (k, v) { P.setProperty(k, JSON.stringify(v)); },
    cacheGet: function (k) { return cache.get(k); },
    cachePut: function (k, v, sec) { cache.put(k, v, sec); },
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
        dayFolders[key] = it.hasNext() ? it.next() : root.createFolder(key);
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
