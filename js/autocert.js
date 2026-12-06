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
