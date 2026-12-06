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
  var REVEAL_HOUR = 0;           // 자정 공개 (DAY n 기록은 그날 23:59 마감 직후 공개)
  var GAP_MIN = 120;             // 타이머 인증: 사진과 사진 사이는 최대 2시간까지만 인정 (더 하면 중간에 체크 사진)
  var LONG_GAP_MIN = 240;        // 사진 사이가 이보다 길면 운영진이 확인
  var STALE_MIN = 12 * 60;       // 끝 사진 없이 이만큼 지나면 서버가 닫는다 (마지막 사진까지만 인정)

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
  function dayStart(cfg, day) { return utcOf(cfg.startDate) - KST + (day - 1) * DAY_MS; }           // 그날 0시(한국 시간)의 타임스탬프
  function dayNo(cfg, ms) { return Math.floor((ms + KST - utcOf(cfg.startDate)) / DAY_MS) + 1; }   // 기간 밖이어도 번호를 그대로 (dayOf 는 0)
  function dayLabel(cfg, day) {
    var d = new Date(utcOf(cfg.startDate) + (day - 1) * DAY_MS);
    return 'DAY ' + pad2(day) + ' · ' + (d.getUTCMonth() + 1) + '.' + d.getUTCDate() + '(' + '일월화수목금토'.charAt(d.getUTCDay()) + ')';
  }
  // 지금 사이트에 공개해도 되는 마지막 DAY (DAY n 기록은 다음 날 0시부터 공개)
  function revealDay(cfg, ms) {
    var k = kst(ms), today = Math.floor((utcOf(k.date) - utcOf(cfg.startDate)) / DAY_MS) + 1;
    var d = today - (k.min >= REVEAL_HOUR * 60 ? 1 : 2);
    return Math.max(0, Math.min(cfg.days, d));
  }

  /* ---------------- 타이머 인증 ----------------
   * [공부 시작] 사진 → (2시간 넘으면 [체크] 사진) → [공부 끝] 사진. 시각은 팀원이 적지 않고 서버가 사진을 받은 시각을 쓴다.
   * 서버 기록: kind 'timer', photos: [{ fileId, dhash, at: 받은 시각(ms) }], status 'open'(진행 중) → 'pending' → 승인/확인 필요/불인정 */
  function isTimer(s) { return !!s && s.kind === 'timer'; }
  // 사진을 받은 시각들 (서버 기록은 photos[].at, 팀원 화면용 기록은 shots)
  function shotTimes(s) {
    var a = Array.isArray(s.shots) ? s.shots : (Array.isArray(s.photos) ? s.photos.map(function (p) { return p && p.at; }) : []);
    return a.map(Number).filter(function (x) { return x > 0; });
  }
  // 인정 시간: 이웃한 사진 사이는 최대 GAP_MIN 분. now 를 주면(진행 중) 마지막 사진 ~ 지금도 같은 규칙으로 더한다.
  // 대회 기간 밖은 빼고, 자정을 넘으면 날짜별로 나눈다.
  // 반환 { ms, byDay: { day: ms }, gaps: [사진 사이 실제 간격(분)], until: 진행 중일 때 인정이 멈추는 시각 }
  function creditShots(cfg, times, now) {
    var w = raceWindow(cfg), lo = w.start, hi = w.end + 1000, G = GAP_MIN * 60e3;
    var out = { ms: 0, byDay: {}, gaps: [], until: 0 };
    function add(a, b) {
      a = Math.max(a, lo); b = Math.min(b, hi);
      while (a < b) {
        var d = dayNo(cfg, a), e = Math.min(b, dayStart(cfg, d + 1));
        out.byDay[d] = (out.byDay[d] || 0) + (e - a); out.ms += e - a; a = e;
      }
    }
    for (var i = 0; i + 1 < times.length; i++) {
      out.gaps.push(Math.round((times[i + 1] - times[i]) / 60e3));
      add(times[i], Math.min(times[i + 1], times[i] + G));
    }
    if (now != null && times.length) {
      var last = times[times.length - 1];
      out.until = Math.min(last + G, hi);
      add(last, Math.min(now, last + G));
    }
    return out;
  }
  // 타이머 세션이 그날 차지한 시간대 — 직접 입력 인증과 겹치는지·하루 한도 확인용. 그날과 겹치지 않으면 null
  function timerRange(cfg, sub, day, now) {
    var t = shotTimes(sub); if (!t.length) return null;
    var open = sub.status === 'open', a = t[0], b = open ? Math.max(+now || 0, t[t.length - 1]) : t[t.length - 1];
    var lo = dayStart(cfg, day), hi = lo + DAY_MS;
    if (b <= lo || a >= hi) return null;
    var c = creditShots(cfg, t, open ? now : null);
    return { start: fmtHM(Math.floor((Math.max(a, lo) - lo) / 60e3)), end: fmtHM(Math.min(1440, Math.ceil((Math.min(b, hi) - lo) / 60e3))), minutes: Math.floor((c.byDay[day] || 0) / 60e3) };
  }
  function shotLabel(sub, i) {
    if (sub.kind === 'note') return '필기 사진 ' + (i + 1);
    if (!isTimer(sub)) return PHOTO_LABEL[i] + ' 사진';
    var n = Array.isArray(sub.shots) ? sub.shots.length : (sub.photos || []).length;
    return i === 0 ? '시작 사진' : (i === n - 1 && sub.status !== 'open' ? '끝 사진' : '체크 사진 ' + i);
  }

  /* ---------------- 지금까지의 공부 시간 (우리 팀 현황 · 실시간 지도) ----------------
   * 불인정·확인 필요는 빼고, 진행 중인 타이머는 지금까지 인정분을 넣는다. */
  // 반환 { 'teamId|member': { teamId, teamNo, member, days: { day: 분 }, open: 진행 중 세션, on: 지금 시간이 올라가는 중인지, since, last, until } }
  function studyState(cfg, subs, now) {
    var out = {}, today = dayNo(cfg, now);
    subs.forEach(function (s) {
      if (s.kind === 'note' || s.status === 'rejected' || s.status === 'flagged') return;
      var k = s.teamId + '|' + s.member;
      var o = out[k] || (out[k] = { teamId: s.teamId, teamNo: s.teamNo, member: s.member, days: {}, open: null, on: false, since: 0, last: 0, until: 0 });
      if (!isTimer(s)) { o.days[s.day] = (o.days[s.day] || 0) + (+s.minutes || 0); return; }
      var t = shotTimes(s), open = s.status === 'open', c = creditShots(cfg, t, open ? now : null);
      Object.keys(c.byDay).forEach(function (d) { o.days[d] = (o.days[d] || 0) + c.byDay[d] / 60e3; });
      if (open && t.length) { o.open = s; o.since = t[0]; o.last = t[t.length - 1]; o.until = c.until; o.on = now < c.until; }
    });
    Object.keys(out).forEach(function (k) {   // 하루 8시간 한도를 채우면 더 올라가지 않는다
      var o = out[k]; if (!o.on) return;
      var left = CAP_MIN - (o.days[today] || 0);
      if (left <= 0) o.on = false; else o.until = Math.min(o.until, now + left * 60e3);
    });
    return out;
  }
  // 팀별 요약 { teamId: { on: 지금 공부 중인 팀원 수, days: { day: 팀 합계(분) }, notes: { day: 필기본 수 } } }
  //  지난 날은 기록에 들어갈 값 그대로(1인 하루 합계를 30분 단위로 내림 · 8시간 한도), 오늘은 지금까지(분)
  function liveTeams(cfg, subs, now) {
    var st = studyState(cfg, subs, now), today = dayNo(cfg, now), out = {};
    function team(id) { return out[id] || (out[id] = { on: 0, days: {}, notes: {} }); }
    Object.keys(st).forEach(function (k) {
      var o = st[k], t = team(o.teamId);
      if (o.on) t.on++;
      Object.keys(o.days).forEach(function (d) {
        var m = Math.min(CAP_MIN, o.days[d]);
        if (+d < today) m = Math.floor(m / STEP_MIN) * STEP_MIN;
        if (m > 0) t.days[d] = Math.round(((t.days[d] || 0) + m) * 100) / 100;
      });
    });
    subs.forEach(function (s) {
      if (s.kind !== 'note' || s.status === 'rejected' || s.status === 'flagged') return;
      var t = team(s.teamId); t.notes[s.day] = (t.notes[s.day] || 0) + 1;
    });
    return out;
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
    if (isTimer(sub)) {   // 시각은 서버가 기록했으므로 사진이 공부 장면인지와 사진 사이 간격만 본다
      var shots = shotTimes(sub), notes = [];
      if (shots.length < 2) why.push('끝 사진이 없어요.');
      for (var q = 0; q < shots.length; q++) {
        var rr = readings[q];
        if (!rr || !rr.ok) why.push(shotLabel(sub, q) + '을 읽지 못했어요.');
        else if (rr.studying === false) why.push(shotLabel(sub, q) + '이 공부 장면으로 보이지 않아요.');
      }
      (sub.photos || []).forEach(function (p, pi) {   // 사진에 촬영 시각이 들어 있으면 보낸 시각과 맞는지 (미리 찍어 둔 사진 찾기)
        var shot = p && p.shotAt ? Date.parse(String(p.shotAt).slice(0, 19) + '+09:00') : NaN;
        if (!isNaN(shot) && +p.at > 0 && Math.abs(shot - p.at) > TOL_MIN * 60e3)
          why.push(shotLabel(sub, pi) + '의 촬영 시각(' + fmtHM(kst(shot).min) + ')이 보낸 시각(' + fmtHM(kst(+p.at).min) + ')과 달라요. 미리 찍어 둔 사진인지 확인이 필요해요.');
      });
      creditShots(cfg, shots, null).gaps.forEach(function (g, gi) {
        if (g > LONG_GAP_MIN) why.push(shotLabel(sub, gi) + '과 다음 사진 사이가 ' + fmtDur(g) + '이에요. ' + fmtDur(GAP_MIN) + '만 인정되지만 실제로 공부했는지 확인이 필요해요.');
        else if (g > GAP_MIN) notes.push('사진 간격 ' + fmtDur(g) + ' → ' + fmtDur(GAP_MIN) + '만 인정');
      });
      return { status: why.length ? 'flagged' : 'approved', reasons: why, notes: notes };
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
    var label = function (i) { return shotLabel(sub, i); };
    // 타이머 인증은 같은 책상을 여러 번 찍으므로, 본인 사진끼리는 사실상 같은 파일일 때만 표시한다
    var self = isTimer(sub) ? 1 : 4;
    for (var i = 0; i < ps.length; i++) for (var j = i + 1; j < ps.length; j++)
      if (ps[i] && ps[j] && ps[i].dhash && hamming(ps[i].dhash, ps[j].dhash) <= self) out.push(label(i) + '과 ' + label(j) + '이 같은 사진이에요.');
    ps.forEach(function (p, i) {
      if (!p || !p.dhash) return;
      subs.forEach(function (o) {
        if (o.id === sub.id || o.status === 'rejected' || !(String(o.receivedAt) < String(sub.receivedAt)) || seen[i + '|' + o.id]) return;
        var lim = (o.teamId === sub.teamId && o.member === sub.member) ? self : 4;
        if ((o.photos || []).some(function (q) { return q && q.dhash && hamming(p.dhash, q.dhash) <= lim; })) {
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
    var R = root.Race, ledger = data.ledger.slice(), rep = { added: [], removed: [], skipped: [], updated: [] };
    var has = {}; ledger.forEach(function (e) { has[e.id] = true; });
    var teamOf = {}; data.teams.forEach(function (t) { teamOf[t.id] = t; });
    subs.slice().sort(function (a, b) { return String(a.receivedAt).localeCompare(String(b.receivedAt)); }).forEach(function (s) {
      var id = entryIdOf(s);
      if (isTimer(s)) return;                               // 타이머 인증은 아래에서 팀원·날짜별로 모아 한 줄로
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

    // 타이머 인증: 승인된 세션을 팀원·날짜별로 모아 기록 한 줄 (하루 합계를 30분 단위로 내림, 다른 공부 기록과 합쳐 8시간 한도)
    var from = +data.config.certFrom || 1, want = {};
    subs.forEach(function (s) {
      if (!isTimer(s) || s.status !== 'approved') return;
      var t = shotTimes(s), c = creditShots(data.config, t, null);
      Object.keys(c.byDay).forEach(function (d) {
        d = +d; if (d < from || d < 1 || d > upto) return;
        var k = d + '-' + s.teamId + '-' + s.member;
        var w = want[k] || (want[k] = { day: d, teamId: s.teamId, teamNo: s.teamNo, member: s.member, kind: 'timer', status: 'approved', ms: 0, n: 0, at: '' });
        w.ms += c.byDay[d]; w.n++;
        if (String(s.receivedAt) > w.at) w.at = String(s.receivedAt);
      });
    });
    // 승인이 취소된 것 (이번에 다시 계산한 범위 — 시작 DAY ~ 공개 가능 DAY — 안에서만 뺀다)
    ledger.filter(function (e) { return e.auto === 'timer' && +e.day >= from && +e.day <= upto && !want[String(e.id).slice(2)]; }).forEach(function (e) {
      ledger = ledger.filter(function (x) { return x.id !== e.id; });
      rep.removed.push({ sub: { day: e.day, teamNo: (teamOf[e.team] || {}).no, member: e.member, kind: 'timer', status: '승인 취소' }, id: e.id });
    });
    Object.keys(want).sort().forEach(function (k) {
      var w = want[k], id = 'ct' + k, team = teamOf[w.teamId];
      if (!team) { rep.skipped.push({ sub: w, why: '팀이 없어요 (' + w.teamNo + '팀)' }); return; }
      var old = ledger.filter(function (x) { return x.id === id; })[0], rest = ledger.filter(function (x) { return x.id !== id; });
      var used = rest.filter(function (x) { return x.type === 'study_solo' && x.team === team.id && x.member === w.member && +x.day === w.day; })
        .reduce(function (a, x) { return a + (+x.qty || 0); }, 0);
      var min = Math.floor(w.ms / 60e3), qty = Math.floor(min / STEP_MIN) / 2, fit = Math.min(qty, CAP_MIN / 60 - used);
      if (!(fit > 0)) {
        if (old) { ledger = rest; rep.removed.push({ sub: w, id: id }); }
        if (qty > 0 && !old) rep.skipped.push({ sub: w, why: '하루 8시간 한도를 이미 채웠어요' });
        return;   // 하루 합계가 30분이 안 되면 기록 없음
      }
      var e = { id: id, day: w.day, team: team.id, member: w.member, type: 'study_solo', qty: fit, auto: 'timer', at: w.at,
        memo: '타이머 인증 · ' + w.n + '회 · ' + fmtDur(min) + (fit < qty ? ' (한도로 ' + fit + '시간만 인정)' : '') };
      e.pts = R.entryPoints(e);
      if (old && old.qty === e.qty && old.memo === e.memo) return;   // 그대로
      var wn = R.validate({ config: data.config, teams: data.teams, ledger: rest, publishedThrough: data.publishedThrough }, e);
      if (wn.length) { rep.skipped.push({ sub: w, why: wn.join(' / ') }); return; }
      if (old) { ledger = ledger.map(function (x) { return x.id === id ? e : x; }); rep.updated.push({ sub: w, entry: e }); }
      else { ledger.push(e); rep.added.push({ sub: w, entry: e }); }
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

  /* ---------------- 개인 링크 ----------------
   * 운영진이 DM으로 보내는 인증 페이지 주소 끝(#k=…)에 팀·이름·PIN을 담아, 누르면 입력 없이 바로 들어가게 한다.
   * 주소의 # 뒷부분은 서버로 전송되지 않는다. (PIN을 DM으로 보내는 것과 같은 수준) */
  var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  function tokenOf(teamId, member, pin) {
    var enc = encodeURIComponent(JSON.stringify([teamId, member, String(pin)])), b = [], out = '';
    for (var i = 0; i < enc.length; i++) { if (enc[i] === '%') { b.push(parseInt(enc.substr(i + 1, 2), 16)); i += 2; } else b.push(enc.charCodeAt(i)); }
    for (var j = 0; j < b.length; j += 3) {
      var n = (b[j] << 16) | ((b[j + 1] || 0) << 8) | (b[j + 2] || 0);
      out += B64[n >> 18] + B64[(n >> 12) & 63] + (j + 1 < b.length ? B64[(n >> 6) & 63] : '') + (j + 2 < b.length ? B64[n & 63] : '');
    }
    return out;
  }
  function tokenRead(tok) {
    try {
      var s = '', n = 0, bits = 0;
      tok = String(tok || '');
      for (var i = 0; i < tok.length; i++) {
        var v = B64.indexOf(tok[i]); if (v < 0) return null;
        n = ((n << 6) | v) & 0xFFFF; bits += 6;
        if (bits >= 8) { bits -= 8; var c = (n >> bits) & 255; s += '%' + (c < 16 ? '0' : '') + c.toString(16); }
      }
      var a = JSON.parse(decodeURIComponent(s));
      return Array.isArray(a) && a.length === 3 && a[0] && a[1] && /^\d{6}$/.test(String(a[2])) ? { teamId: String(a[0]), member: String(a[1]), pin: String(a[2]) } : null;
    } catch (e) { return null; }
  }

  root.RaceCert = {
    CAP_MIN: CAP_MIN, STEP_MIN: STEP_MIN, TOL_MIN: TOL_MIN, PHOTO_LABEL: PHOTO_LABEL, GAP_MIN: GAP_MIN, LONG_GAP_MIN: LONG_GAP_MIN, STALE_MIN: STALE_MIN,
    hm: hm, fmtHM: fmtHM, fmtDur: fmtDur, kst: kst, pad2: pad2,
    raceWindow: raceWindow, dayOf: dayOf, dayNo: dayNo, dayStart: dayStart, dayISO: dayISO, dayLabel: dayLabel, revealDay: revealDay,
    checkStudy: checkStudy, minStart: minStart, checkNote: checkNote, normSubject: normSubject,
    isTimer: isTimer, shotTimes: shotTimes, creditShots: creditShots, timerRange: timerRange, shotLabel: shotLabel, studyState: studyState, liveTeams: liveTeams,
    hamming: hamming, decide: decide, findDupes: findDupes,
    entryIdOf: entryIdOf, syncLedger: syncLedger, autoBonuses: autoBonuses,
    tokenOf: tokenOf, tokenRead: tokenRead
  };
})(typeof window !== 'undefined' ? window : globalThis);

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
