/* 학점스텔라 — 팀원 인증 페이지 (submit.html)
 *  ⏱ 타이머 인증: [공부 시작] 사진 → (2시간 넘게 하면 [중간 체크]) → [공부 끝] 사진.
 *     시각은 팀원이 적지 않고 인증 서버가 사진을 받은 시각으로 잰다. 화면의 시계는 서버 기록으로 그리므로 페이지를 닫아도 이어진다.
 *  🛰 우리 팀: 같은 팀원이 지금 공부 중인지, 오늘 얼마나 했는지
 *  📝 필기본(사진 1~4장) · ⌨️ 직접 입력(타임스탬프 사진 3장 + 시각 — 타이머를 못 켰을 때)
 * 인증 서버(Google Apps Script)가 예전 버전이면(응답에 v 없음) 예전 화면(직접 입력 + 필기본)으로 동작한다.
 * 사진은 보내기 전에 휴대폰에서 1600px로 줄이고, 같은 사진 다시 쓰기를 찾기 위한 지문(해시)을 만든다. */
(function () {
  'use strict';
  var R = window.Race, C = window.RaceCert;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  var data = R.normalize(window.RACE_DATA || {}), cfg = data.config;
  var API = String(cfg.links.certApi || '').trim();
  var ME_KEY = 'hakjeom-cert:me', PICK_KEY = 'hakjeom-cert:pick';
  var kind = 'study', me = null, mine = [], busy = false;
  var V = 0;              // 인증 서버 버전: 0 아직 모름 · 1 예전(직접 입력만) · 2 타이머 인증
  var off = 0;            // 서버 시각 − 이 기기 시각 (기기 시계가 틀려도 타이머가 맞게)
  var team = null;        // 우리 팀 현황 (서버 응답)
  var held = null;        // 전송에 실패한 사진 { op, p } — 다시 찍지 않고 다시 보내기
  var want = '';          // 카메라를 연 까닭: start · check · stop
  var busyOp = '', epoch = 0, syncing = false, lastSync = 0, cancelArm = 0, tmMsg = '';
  var noCam = false;      // 카메라가 바로 열리지 않는 기기: 사진 고르기 창으로
  try { noCam = localStorage.getItem(PICK_KEY) === '1'; } catch (_) {}
  var photos = { study: [null, null, null], note: [null, null, null, null] };
  function srvNow() { return Date.now() + off; }

  /* ---------------- 대회 기간 · 준비 상태 ---------------- */
  var now = Date.now(), day = C.dayOf(cfg, now), win = C.raceWindow(cfg), FROM = +cfg.certFrom || 1;
  function dayText() {
    $('dayLabel').textContent = day ? C.dayLabel(cfg, day) + ' 인증 · 오늘 23:59 마감'
      : (srvNow() < win.start ? '레이스 시작 전이에요' : '레이스 인증 기간이 끝났어요');
  }
  dayText();
  var early = API && day && day < FROM;   // 인증 페이지 시작 DAY 전 — 그때까지는 카톡 인증
  var noSvc = !API || early;              // 이 페이지를 아직 쓰지 않음
  var closed = noSvc ? (early ? '📸 이 페이지는 <b>' + esc(C.dayLabel(cfg, FROM)) + '</b>부터 열려요. 그 전까지는 <b>공식 오픈채팅방</b>에 팀 일일 인증을 올려 주세요.'
      : '인증 페이지를 준비하고 있어요. 지금은 <b>공식 오픈채팅방</b>에 팀 일일 인증을 올려 주세요.')
    : !day ? (now < win.start ? '레이스가 시작되면 인증할 수 있어요. (' + esc(R.fmtDate(R.parseISO(cfg.startDate), true)) + ' ' + esc(cfg.startTime || '') + ' 출발)' : '레이스 인증이 모두 마감되었어요. 수고하셨습니다!')
    : '';
  if (closed) {
    $('closedBox').innerHTML = '<p>' + closed + '</p>' + (cfg.links.openChat && noSvc ? '<a class="btn primary" href="' + esc(cfg.links.openChat) + '" target="_blank" rel="noopener">💬 오픈채팅방 열기</a>' : '');
    $('closedBox').hidden = false;
    if (noSvc) $('whoForm').hidden = true;
  }
  var ended = !noSvc && !day && now >= win.start;   // 레이스가 끝난 뒤: 새 인증은 없고 내 기록만 본다 (규칙·우리 팀 현황은 접는다)
  if (ended) $('whoBtn').textContent = '내 기록 보기';

  /* ---------------- 서버 ---------------- */
  function api(body) {
    // text/plain 으로 보내야 브라우저가 사전 요청(CORS preflight) 없이 Apps Script 에 바로 보낸다
    return fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), redirect: 'follow' })
      .then(function (r) { if (!r.ok) throw new Error('서버 응답 ' + r.status); return r.json(); })
      .catch(function (e) { if (e instanceof SyntaxError) throw new Error('서버 응답을 읽지 못했어요.'); throw e.message && /fetch|network|Load failed/i.test(e.message) ? new Error('인터넷 연결을 확인하고 다시 시도하세요.') : e; });
  }
  function withMe(who, action, extra) {
    var b = { action: action, teamId: who.teamId, member: who.member, pin: who.pin };
    for (var k in (extra || {})) b[k] = extra[k];
    return api(b);
  }

  /* ---------------- 화면 구성: 예전 서버 ↔ 타이머 인증 ---------------- */
  function openSess() { return mine.filter(function (x) { return x.kind === 'timer' && x.status === 'open'; })[0] || null; }
  function layout() {
    var can = !closed;   // 오늘 새로 인증할 수 있는 상태
    $('rulesBox').hidden = !(V === 2 && !noSvc && !ended);
    $('certForm').hidden = !(can && (V === 1 || (V === 2 && me)));
    $('timerBox').hidden = !(V === 2 && me && (can || openSess()));   // 대회가 끝난 뒤에도 진행 중이던 공부는 끝낼 수 있게
    document.body.classList.toggle('in', V === 2 && !!me);              // 들어온 뒤에는 타이머가 맨 위로 (css/submit.css)
    $('teamBox').hidden = !(V === 2 && me && team && !ended);
    $('mineBox').hidden = !me;
  }
  function setMode(v) {
    if (V === v) { layout(); return; }
    V = v;
    document.body.classList.toggle('v2', v === 2);
    $('whoBtn').classList.toggle('primary', v === 2);   // 타이머 인증에서는 들어오기 전 화면의 주 버튼
    var seg = $('kindSeg');
    if (v === 2) {
      $('subLede').innerHTML = ended ? '본인 확인을 하면 <b>내 인증 기록</b>을 볼 수 있어요.'
        : '공부 <b>시작할 때 한 장, 끝날 때 한 장</b>이면 끝! 시간은 자동으로 재요.<br>검사를 거쳐 <b>다음 날 12:00</b>에 탐사선이 전진합니다.';
      $('whoTitle').innerHTML = '🧑‍🚀 나는 누구?';
      $('certTitle').innerHTML = '📝 필기본 · ⌨️ 직접 입력';
      seg.innerHTML = '<button type="button" role="tab" data-kind="note">📝 필기본</button><button type="button" role="tab" data-kind="study">⌨️ 직접 입력</button>';
      kind = 'note';
      rules();
    }
    $('studyWhen').hidden = v !== 2;
    showKind();
    layout();
  }
  // 3줄 규칙 — 숫자는 점수 규칙(engine.js)에서 그대로 가져온다
  function rules() {
    var T = R.TYPES, ppl = cfg.pointsPerLy, ly = function (p) { return R.fmtLy(p / ppl) + '광년'; };
    $('rulesList').innerHTML =
      '<li><b>공부 1시간 = ' + ly(T.study_solo.per) + '</b><small>30분 단위로 인정 · 하루 ' + T.study_solo.cap + '시간까지</small></li>' +
      '<li><b>시작할 때 찰칵, 끝날 때 찰칵</b><small>책·노트가 보이게 한 장씩. ' + C.fmtDur(C.GAP_MIN) + ' 넘게 이어서 하면 중간에 한 장 더</small></li>' +
      '<li><b>팀원 모두 하루 2시간 = +' + ly(T.daily2h.per) + '</b><small>함께 술·PC방은 추락 💥</small></li>';
    $('rulesMore').innerHTML = '필기본 1과목 +' + ly(T.note.per) + ' · 팀 전원 밥 한 끼 +' + ly(T.meal.per) + ' · <a href="index.html#rules">자세한 규칙</a>';
  }

  /* ---------------- 1) 나는 누구? ---------------- */
  var teams = data.teams.filter(function (t) { return (t.members || []).some(function (m) { return m.name; }); });
  $('team').innerHTML = '<option value="">팀 고르기</option>' + teams.map(function (t) { return '<option value="' + esc(t.id) + '">' + esc(R.teamFull(t)) + '</option>'; }).join('');
  function fillMembers() {
    var t = teams.filter(function (x) { return x.id === $('team').value; })[0];
    $('member').innerHTML = '<option value="">이름 고르기</option>' + (t ? t.members.filter(function (m) { return m.name; }).map(function (m) { return '<option>' + esc(m.name) + '</option>'; }).join('') : '');
  }
  $('team').addEventListener('change', fillMembers);
  fillMembers();
  function myTeam() { return teams.filter(function (x) { return me && x.id === me.teamId; })[0]; }

  function showMe() {
    var t = myTeam();
    $('whoText').innerHTML = '<b>' + esc(t ? R.teamFull(t) : '') + '</b> · ' + esc(me.member);
    $('whoDone').hidden = false; $('whoFields').hidden = true;
  }
  function remember(who) {
    try { if ($('remember').checked) localStorage.setItem(ME_KEY, JSON.stringify(who)); else localStorage.removeItem(ME_KEY); } catch (_) {}
  }
  $('whoChange').addEventListener('click', function () {
    $('whoDone').hidden = true; $('whoFields').hidden = false; me = null; mine = []; team = null; held = null; epoch++;
    try { localStorage.removeItem(ME_KEY); } catch (_) {}
    layout();
  });
  function readWho() {
    var w = { teamId: $('team').value, member: $('member').value, pin: $('pin').value.trim() };
    if (!w.teamId || !w.member) return { error: '팀과 이름을 고르세요.' };
    if (!/^\d{6}$/.test(w.pin)) return { error: 'PIN 6자리 숫자를 입력하세요.' };
    return w;
  }
  function loadMine(who) {   // 예전 서버
    return withMe(who, 'mine').then(function (r) {
      if (!r.ok) throw new Error(r.error);
      me = who; mine = r.items || [];
      remember(who); showMe(); paint();
    });
  }
  // 본인 확인 + 내 기록(타이머 인증 서버면 우리 팀 현황까지) 불러오기
  function enter(who) {
    if (V === 1) return loadMine(who);
    return withMe(who, 'team').then(function (r) {
      if (!(r.v >= 2)) { setMode(1); return loadMine(who); }   // 예전 서버: team 요청을 모른다
      setMode(2);
      if (!r.ok) throw new Error(r.error);
      me = who; remember(who); showMe(); sync(r);
    });
  }
  function sync(r) {
    off = r.now - Date.now();
    team = r; mine = r.items || []; lastSync = Date.now();
    paint();
  }
  // 우리 팀 현황 새로 읽기. 그 사이 내가 버튼을 눌러 기록이 바뀌었으면(epoch) 늦게 온 응답은 버린다
  function refresh() {
    if (!me || V !== 2 || syncing) return Promise.resolve();
    var ep = epoch, who = me;
    syncing = true;
    return withMe(who, 'team').then(function (r) { if (r.ok && ep === epoch && me === who) sync(r); })
      .catch(function () { /* 다음 차례에 다시 */ }).then(function () { syncing = false; });
  }
  $('whoForm').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var w = readWho(); if (w.error) { toast(w.error); return; }
    $('whoBtn').disabled = true;
    enter(w).catch(function (e) { toast('⚠ ' + e.message); }).then(function () { $('whoBtn').disabled = false; });
  });
  $('mineReload').addEventListener('click', function () {
    if (!me) return;
    (V === 2 ? withMe(me, 'team').then(function (r) { if (!r.ok) throw new Error(r.error); epoch++; sync(r); }) : loadMine(me))
      .then(function () { toast('새로 불러왔어요.'); }, function (e) { toast('⚠ ' + e.message); });
  });

  var STATUS = { open: ['진행 중', 'live'], pending: ['검사 대기', 'wait'], approved: ['인정', 'ok'], flagged: ['확인 중', 'warn'], rejected: ['불인정', 'bad'] };
  function renderMine() {
    if (!me) return;
    $('mineList').innerHTML = mine.length ? mine.map(function (it) {
      var st = STATUS[it.status] || [it.status, ''], what;
      if (it.kind === 'note') what = '📝 필기본 · ' + esc(it.subject);
      else if (it.kind === 'timer') {
        var checks = (it.shots || []).length - (it.status === 'open' ? 1 : 2);
        what = '⏱ ' + esc(it.start) + '~' + (it.status === 'open' ? '' : esc(it.end) + ' · ' + esc(C.fmtDur(+it.minutes || 0))) + (checks > 0 ? ' · 체크 ' + checks + '회' : '');
      } else what = '📚 ' + esc(it.start) + '~' + esc(it.end) + ' · 순공부 ' + esc(C.fmtDur(+it.minutes)) + (it.subject ? ' · ' + esc(it.subject) : '');
      return '<li><div><small>' + esc(C.dayLabel(cfg, it.day)) + '</small><span>' + what + '</span>' +
        (it.reasons && it.reasons.length ? '<em>' + esc(it.reasons.join(' / ')) + '</em>' : '') + '</div><b class="st ' + st[1] + '">' + st[0] + '</b></li>';
    }).join('') : '<li class="empty">아직 보낸 인증이 없어요.</li>';
  }

  /* ---------------- ⏱ 타이머 인증 ---------------- */
  // 내 기록으로 계산한 지금 상태 (서버와 같은 계산: autocert.js studyState)
  function myState(t) {
    var subs = mine.map(function (x) { var o = {}; for (var k in x) o[k] = x[k]; o.teamId = me.teamId; o.member = me.member; return o; });
    return C.studyState(cfg, subs, t)[me.teamId + '|' + me.member] || { days: {}, on: false, open: null, since: 0, last: 0, until: 0 };
  }
  function hms(ms) { var s = Math.max(0, Math.floor(ms / 1000)); return C.pad2(Math.floor(s / 3600)) + ':' + C.pad2(Math.floor(s / 60) % 60) + ':' + C.pad2(s % 60); }
  function clockOf(t) { return C.fmtHM(C.kst(t).min); }
  function renderTimer(t) {
    if (!me || V !== 2) return;
    var s = openSess(), st = myState(t), today = C.dayNo(cfg, t);
    var mins = Math.min(C.CAP_MIN, st.days[today] || 0), ack = Math.floor(mins / C.STEP_MIN) * C.STEP_MIN, full = mins >= C.CAP_MIN;
    var box = $('timerBox'), warn = '', sub;
    box.className = 'panel timer ' + (s ? (st.on ? 'on' : 'hold') : 'idle');
    $('tmToday').innerHTML = day ? '오늘 인정 <b>' + esc(C.fmtDur(ack)) + '</b>' + (full ? ' <small>· 하루 한도 달성 🎉</small>'
      : (mins > 0 ? ' <small>· ' + (C.STEP_MIN - Math.floor(mins) % C.STEP_MIN) + '분 더 하면 ' + esc(C.fmtDur(ack + C.STEP_MIN)) + '</small>' : '')) : '';
    if (s) {
      $('tmClock').textContent = hms(C.creditShots(cfg, s.shots || [], t).ms);
      $('tmState').textContent = st.on ? '● 공부 중' : '⏸ 멈춤';
      sub = esc(s.start || '') + ' 시작' + (st.on ? ' · 사진 없이 <b>' + clockOf(st.until) + '</b>까지 인정' : '');
      if (!st.on) warn = full ? '오늘 인정 한도(' + C.fmtDur(C.CAP_MIN) + ')를 모두 채웠어요. <b>[공부 끝]</b>을 눌러 마무리해 주세요.'
        : t > win.end ? '레이스 인증 시간이 끝났어요. <b>[공부 끝]</b>을 눌러 마무리해 주세요.'
        : C.fmtDur(C.GAP_MIN) + ' 동안 사진이 없어서 타이머가 멈췄어요. 지금까지는 인정돼요.<br>계속 공부 중이면 <b>[중간 체크]</b>, 끝났으면 <b>[공부 끝]</b>을 눌러 주세요.';
      else if (st.until - t < 15 * 60e3 && !(mins + (st.until - t) / 60e3 >= C.CAP_MIN - 0.01) && st.until < win.end)
        warn = '⏰ ' + Math.max(1, Math.ceil((st.until - t) / 60e3)) + '분 뒤 타이머가 멈춰요. 계속하려면 <b>[중간 체크]</b> 사진을 찍어 주세요.';
    } else {
      $('tmClock').textContent = '00:00:00';
      $('tmState').textContent = '대기 중';
      sub = full ? '오늘 인정 한도(' + C.fmtDur(C.CAP_MIN) + ')를 모두 채웠어요. 내일 또 만나요!' : '책·노트가 보이게 한 장 찍으면 타이머가 시작돼요.';
    }
    $('tmSub').innerHTML = tmMsg ? '<span class="tm-err">⚠ ' + esc(tmMsg) + '</span>' : sub;
    $('tmWarn').innerHTML = warn; $('tmWarn').hidden = !warn;
    var bStart = $('tmStart'), bCheck = $('tmCheck'), bStop = $('tmStop');
    bStart.hidden = !!s; bCheck.hidden = !s; bStop.hidden = !s;
    $('tmBtns').className = 'tm-btns' + (s ? ' two' : '');
    bStart.disabled = busy || full || !day; bCheck.disabled = busy || (!st.on && full) || t > win.end; bStop.disabled = busy;
    bStart.textContent = busyOp === 'start' ? '보내는 중…' : '▶ 공부 시작';
    bCheck.textContent = busyOp === 'check' ? '보내는 중…' : '📷 중간 체크';
    bStop.textContent = busyOp === 'stop' ? '보내는 중…' : '■ 공부 끝';
    $('tmRetry').hidden = !held || busy;
    $('tmTip').hidden = full || t > win.end;   // 쉬는 시간 안내: 오늘 한도를 채웠거나 레이스가 끝나면 필요 없다
    $('tmCancel').hidden = !s || busy;
    $('tmCancel').textContent = cancelArm && Date.now() < cancelArm ? '정말 취소할까요? 한 번 더 누르면 이 기록이 지워져요' : '잘못 눌렀어요 (이 기록 취소)';
    $('tmPick').textContent = noCam ? '📁 사진 고르기 창으로 여는 중 (카메라로 되돌리기)' : '카메라가 안 열리면 누르세요';
  }

  function shoot(op) {
    if (busy || !me) return;
    want = op; tmMsg = '';
    var inp = $(noCam ? 'camPick' : 'camShot');
    inp.value = '';
    inp.click();
  }
  $('tmStart').addEventListener('click', function () { shoot('start'); });
  $('tmCheck').addEventListener('click', function () { shoot('check'); });
  $('tmStop').addEventListener('click', function () { shoot('stop'); });
  $('tmPick').addEventListener('click', function () {
    noCam = !noCam;
    try { if (noCam) localStorage.setItem(PICK_KEY, '1'); else localStorage.removeItem(PICK_KEY); } catch (_) {}
    toast(noCam ? '이제 버튼을 누르면 사진 고르기 창이 열려요. 거기서 [사진 찍기]를 고르세요.' : '버튼을 누르면 카메라가 바로 열려요.');
    renderTimer(srvNow());
  });
  ['camShot', 'camPick'].forEach(function (id) {
    document.getElementById(id).addEventListener('change', function () {
      var f = this.files && this.files[0], op = want; want = '';
      if (!f || !op || busy) return;
      busy = true; busyOp = op; held = null; renderTimer(srvNow());
      prepPhoto(f).then(function (p) { send(op, p); }, function (e) { busy = false; busyOp = ''; tmMsg = '사진을 열지 못했어요: ' + e.message; renderTimer(srvNow()); });
    });
  });
  $('tmRetryBtn').addEventListener('click', function () { if (held && !busy) send(held.op, held.p); });
  function take(item) {   // 서버가 돌려준 기록을 내 기록에 반영
    if (!item) return;
    var hit = false;
    mine = mine.map(function (x) { if (x.id === item.id) { hit = true; return item; } return x; });
    if (!hit) mine.unshift(item);
  }
  function send(op, p) {
    var who = me;
    busy = true; busyOp = op; held = null; tmMsg = ''; epoch++;
    renderTimer(srvNow());
    withMe(who, 'timer.' + op, { photo: { data: p.data, mime: p.mime, dhash: p.dhash, shotAt: p.shotAt } }).then(function (r) {
      if (me !== who) return;
      if (r.now) off = r.now - Date.now();
      if (!r.ok) { take(r.item); tmMsg = r.error || '처리하지 못했어요.'; return; }
      take(r.item);
      var it = r.item || {};
      if (op === 'start') toast('▶ 타이머 시작! 끝나면 [공부 끝]을 눌러 주세요.');
      else if (op === 'check') toast('📷 체크 완료! ' + clockOf(myState(srvNow()).until) + '까지 인정돼요.');
      else if (it.status === 'rejected') toast('⚠ ' + ((it.reasons || [])[0] || '기록되지 않았어요.'));
      else toast('✅ ' + C.fmtDur(+it.minutes || 0) + ' 기록! 검사 후 내일 12:00에 반영돼요.');
    }, function (e) {
      if (me !== who) return;
      held = { op: op, p: p }; tmMsg = e.message;   // 사진은 그대로 두고 [다시 보내기]
    }).then(function () {
      busy = false; busyOp = ''; epoch++;
      paint();
      if (!held) refresh();   // 우리 팀 현황도 맞추기 (거절된 요청이면 내 화면이 낡은 것이므로 함께 고쳐진다)
    });
  }
  $('tmCancel').addEventListener('click', function () {
    if (busy || !me || !openSess()) return;
    if (!(cancelArm && Date.now() < cancelArm)) { cancelArm = Date.now() + 5000; renderTimer(srvNow()); return; }   // 두 번 눌러야 취소
    var who = me;
    cancelArm = 0; busy = true; busyOp = 'cancel'; epoch++; tmMsg = ''; held = null;
    renderTimer(srvNow());
    withMe(who, 'timer.cancel').then(function (r) {
      if (me !== who) return;
      take(r.item);
      if (r.ok) toast('이번 기록을 취소했어요.'); else tmMsg = r.error || '취소하지 못했어요.';
    }, function (e) { tmMsg = e.message; }).then(function () { busy = false; busyOp = ''; epoch++; paint(); refresh(); });
  });

  /* ---------------- 🛰 우리 팀 ---------------- */
  function renderTeam(t) {
    if (!me || V !== 2 || !team) return;
    var T = R.TYPES, ppl = cfg.pointsPerLy, today = C.dayNo(cfg, t), mineSt = myState(t), NEED = 120;
    var rows = (team.members || []).map(function (m) {
      var isMe = m.name === me.member, mins, on, open, since;
      if (isMe) { mins = mineSt.days[today] || 0; on = mineSt.on; open = !!mineSt.open; since = mineSt.since; }
      else {
        mins = (m.days || {})[today] || 0; on = !!m.on && t < m.until; open = !!m.open; since = m.since;
        if (m.on) mins += Math.max(0, Math.min(t, m.until) - team.now) / 60e3;   // 응답을 받은 뒤 흐른 시간만큼 이어서
      }
      mins = Math.min(C.CAP_MIN, mins);
      return { name: m.name, me: isMe, mins: mins, ack: Math.floor(mins / C.STEP_MIN) * C.STEP_MIN, on: on, open: open, since: since };
    });
    var tm = myTeam(), nOn = rows.filter(function (r) { return r.on; }).length;
    $('teamTitle').textContent = '🛰 우리 팀' + (tm ? ' · ' + R.teamFull(tm) : '');
    $('teamNow').textContent = nOn ? '지금 ' + nOn + '명 공부 중' : '지금은 모두 쉬는 중';
    $('teamList').innerHTML = rows.map(function (r) {
      var cls = r.on ? 'on' : (r.open ? 'hold' : 'off');
      var what = r.on ? '공부 중 · ' + clockOf(r.since) + '부터' : r.open ? (r.mins >= C.CAP_MIN ? '오늘 ' + C.fmtDur(C.CAP_MIN) + ' 완료' : '멈춤 · 체크 사진 필요') : (r.mins > 0 ? '쉬는 중' : '아직 시작 전');
      return '<li class="' + cls + '"><i class="dot"></i><div><b>' + esc(r.name) + (r.me ? ' <small>(나)</small>' : '') + '</b><span>' + esc(what) + '</span></div>' +
        '<em>' + esc(C.fmtDur(Math.floor(r.mins))) + '</em></li>';
    }).join('');
    if (!day || !rows.length) { $('teamBonus').innerHTML = ''; return; }
    var all = rows.every(function (r) { return r.ack >= NEED; });
    var left = rows.filter(function (r) { return r.ack < NEED; }).map(function (r) { return esc(r.name) + ' ' + esc(C.fmtDur(NEED - Math.floor(r.mins))); });
    var pts = rows.reduce(function (a, r) { return a + r.ack / C.STEP_MIN * (T.study_solo.per / 2); }, 0) + ((team.notes || {})[today] || 0) * T.note.per + (all ? T.daily2h.per : 0);
    $('teamBonus').innerHTML =
      '<p class="' + (all ? 'done' : '') + '">' + (all ? '🎉 전원 2시간 달성! <b>+' + R.fmtLy(T.daily2h.per / ppl) + '광년</b> 보너스'
        : '전원 2시간 보너스(+' + R.fmtLy(T.daily2h.per / ppl) + '광년)까지 <b>' + left.join(' · ') + '</b> 남음') + '</p>' +
      '<p>오늘 우리 팀 예상 <b>+' + R.fmtLy(pts / ppl) + '광년</b> <small>검사 전 · 내일 12:00 반영</small></p>';
  }

  function paint() { layout(); var t = srvNow(); renderTimer(t); renderTeam(t); renderMine(); }

  /* ---------------- 2) 필기본 / 직접 입력 ---------------- */
  function showKind() {
    Array.prototype.forEach.call($('kindSeg').children, function (x) { x.setAttribute('aria-selected', x.dataset.kind === kind); });
    $('studyFields').hidden = kind !== 'study'; $('noteFields').hidden = kind !== 'note';
    $('certErr').hidden = true; preview();
  }
  $('kindSeg').addEventListener('click', function (e) {
    var b = e.target.closest('[data-kind]'); if (!b) return;
    kind = b.dataset.kind;
    showKind();
  });

  function fillMinutes() {
    var s = C.hm($('start').value), t = C.hm($('end').value), keep = $('minutes').value;
    if (isNaN(s) || isNaN(t) || t - s < 30) {
      $('minutes').innerHTML = '<option value="">' + (isNaN(s) || isNaN(t) ? '시작·종료 시각을 먼저 입력하세요' : '종료 시각이 시작보다 30분 이상 늦어야 해요') + '</option>';
    } else {
      var opts = [];
      for (var m = t - s - (t - s) % 30; m >= 30; m -= 30) opts.push('<option value="' + m + '"' + (String(m) === keep ? ' selected' : '') + '>' + C.fmtDur(m) + (m > C.CAP_MIN ? ' (하루 8시간까지 인정)' : '') + '</option>');
      $('minutes').innerHTML = opts.join('');
    }
    preview();
  }
  ['start', 'end'].forEach(function (id) { $(id).addEventListener('change', fillMinutes); $(id).addEventListener('input', fillMinutes); });
  ['start', 'end', 'minutes', 'noteSubject'].forEach(function (id) { $(id).addEventListener('input', function () { $('certErr').hidden = true; }); });
  $('minutes').addEventListener('change', preview);

  function preview() {
    var pts = 0, ly;
    if (kind === 'study') pts = Math.floor((+$('minutes').value || 0) / 30) * 5;
    else pts = 20;
    ly = pts / cfg.pointsPerLy;
    $('ptsPreview').innerHTML = pts ? '인정되면 <b>+' + pts + '점</b> <small>(+' + R.fmtLy(ly) + '광년)</small>' : '';
  }

  /* ---------------- 사진 ---------------- */
  var SLOT = { study: C.PHOTO_LABEL.map(function (l) { return l + ' 사진'; }), note: ['필기 1', '필기 2 (선택)', '필기 3 (선택)', '필기 4 (선택)'] };
  function slotBox(k) { return $(k === 'study' ? 'studyPhotos' : 'notePhotos'); }
  function slotHtml(k, i) {
    var p = photos[k][i];
    return (p ? '<img src="' + p.url + '" alt="">' : '<i>＋</i>') + '<span>' + esc(SLOT[k][i]) + (p && p.shotAt ? '<small>' + esc(p.shotAt.slice(11, 16)) + ' 촬영</small>' : '') + '</span>';
  }
  function renderSlots(k) {   // 처음, 그리고 보낸 뒤 비울 때
    slotBox(k).innerHTML = SLOT[k].map(function (lbl, i) {
      return '<label class="slot' + (photos[k][i] ? ' has' : '') + '"><div class="slot-in">' + slotHtml(k, i) + '</div>' +
        '<input type="file" accept="image/*" data-k="' + k + '" data-i="' + i + '" hidden></label>';
    }).join('');
  }
  // 사진 한 칸만 고쳐 그린다 — 칸 전체를 다시 만들면, 그 사이 다른 칸에서 열어 둔 사진 고르기 창의 선택이 사라진다
  function paintSlot(k, i) {
    var lab = slotBox(k).children[i]; if (!lab) return;
    lab.className = 'slot' + (photos[k][i] ? ' has' : '');
    lab.firstChild.innerHTML = slotHtml(k, i);
  }
  renderSlots('study'); renderSlots('note');
  document.addEventListener('change', function (e) {
    var inp = e.target; if (!inp.dataset || !inp.dataset.k || !inp.files || !inp.files[0]) return;
    var k = inp.dataset.k, i = +inp.dataset.i, file = inp.files[0];
    prepPhoto(file).then(function (p) { photos[k][i] = p; paintSlot(k, i); $('certErr').hidden = true; })
      .catch(function (err) { toast('⚠ 사진을 열지 못했어요: ' + err.message); });
  });

  // 사진 → 1600px JPEG(base64) + 지문(dHash) + 촬영 시각(EXIF, 있으면)
  function prepPhoto(file) {
    return Promise.all([readShotAt(file), loadImg(file)]).then(function (res) {
      var img = res[1], max = 1600, sc = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      var cv = document.createElement('canvas');
      cv.width = Math.round(img.naturalWidth * sc); cv.height = Math.round(img.naturalHeight * sc);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      var url = cv.toDataURL('image/jpeg', 0.82), hash = dhash(img);
      URL.revokeObjectURL(img.src);
      return { url: url, data: url.slice(url.indexOf(',') + 1), mime: 'image/jpeg', dhash: hash, shotAt: res[0] };
    });
  }
  function loadImg(file) {
    return new Promise(function (ok, bad) {
      var img = new Image();
      img.onload = function () { ok(img); };
      img.onerror = function () { bad(new Error('이 형식의 사진은 열 수 없어요. 사진 앱에서 JPG로 저장해 올려 주세요.')); };
      img.src = URL.createObjectURL(file);
    });
  }
  function dhash(img) {   // 9×8 흑백으로 줄여 옆 칸과 밝기 비교 → 64비트(16진수 16자)
    var cv = document.createElement('canvas'); cv.width = 9; cv.height = 8;
    var g = cv.getContext('2d'); g.drawImage(img, 0, 0, 9, 8);
    var d = g.getImageData(0, 0, 9, 8).data, bits = '', hex = '';
    for (var y = 0; y < 8; y++) for (var x = 0; x < 8; x++) {
      var a = (y * 9 + x) * 4, b = a + 4;
      bits += (d[a] * 3 + d[a + 1] * 6 + d[a + 2]) > (d[b] * 3 + d[b + 1] * 6 + d[b + 2]) ? '1' : '0';
    }
    for (var i = 0; i < 64; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
    return hex;
  }
  // JPEG EXIF 의 촬영 시각(DateTimeOriginal) — 운영진 확인용 참고 정보. 없으면 null
  function readShotAt(file) {
    return new Promise(function (ok) {
      if (!/jpe?g/i.test(file.type || file.name)) { ok(null); return; }
      var rd = new FileReader();
      rd.onload = function () { try { ok(exifDate(new DataView(rd.result))); } catch (_) { ok(null); } };
      rd.onerror = function () { ok(null); };
      rd.readAsArrayBuffer(file.slice(0, 256 * 1024));
    });
  }
  function exifDate(v) {
    if (v.getUint16(0) !== 0xFFD8) return null;
    var off = 2;
    while (off + 4 < v.byteLength) {
      var mk = v.getUint16(off), len = v.getUint16(off + 2);
      if (mk === 0xFFE1 && v.getUint32(off + 4) === 0x45786966) {
        var t = off + 10, le = v.getUint16(t) === 0x4949, u16 = function (p) { return v.getUint16(p, le); }, u32 = function (p) { return v.getUint32(p, le); };
        var str = function (p, n) { var s = ''; for (var i = 0; i < n - 1; i++) s += String.fromCharCode(v.getUint8(p + i)); return s; };
        var find = function (ifd, tag) {
          var n = u16(t + ifd);
          for (var i = 0; i < n; i++) { var e = t + ifd + 2 + i * 12; if (u16(e) === tag) return e; }
          return 0;
        };
        var ifd0 = u32(t + 4), sub = find(ifd0, 0x8769), e = sub ? find(u32(sub + 8), 0x9003) : 0;
        if (!e) e = find(ifd0, 0x0132);
        if (!e) return null;
        var s = str(t + u32(e + 8), 20);   // 'YYYY:MM:DD HH:MM:SS'
        return /^\d{4}:\d{2}:\d{2} \d{2}:\d{2}/.test(s) ? s.slice(0, 10).replace(/:/g, '-') + 'T' + s.slice(11, 19) : null;
      }
      off += 2 + len;
    }
    return null;
  }

  /* ---------------- 보내기 (필기본 · 직접 입력) ---------------- */
  function showErr(list) { $('certErr').innerHTML = '<ul>' + list.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>'; $('certErr').hidden = false; }
  $('certForm').addEventListener('submit', function (ev) {
    ev.preventDefault();
    if (busy) return;
    $('certErr').hidden = true;
    var who = me || readWho();
    if (who.error) { showErr([who.error + ' (위 1번)']); $('whoForm').scrollIntoView({ behavior: 'smooth' }); return; }
    var body = { action: 'submit', teamId: who.teamId, member: who.member, pin: who.pin, kind: kind }, errs = [], sent = kind;
    if (kind === 'study') {
      var t = srvNow(), others = [];   // 오늘 이미 낸 공부 (직접 입력 + 타이머) — 시간 겹침·하루 한도
      mine.forEach(function (x) {
        if (x.status === 'rejected') return;
        if (x.kind === 'study') { if (+x.day === day) others.push(x); }
        else if (x.kind === 'timer') { var g = C.timerRange(cfg, x, day, t); if (g) others.push(g); }
      });
      body.subject = $('subject').value.trim(); body.start = $('start').value; body.end = $('end').value; body.minutes = +$('minutes').value || 0;
      errs = C.checkStudy(body, { nowMin: C.kst(t).min, minStart: C.minStart(cfg, day), others: others });
      if (photos.study.some(function (p) { return !p; })) errs.push('타임스탬프 사진 3장(시작·중간·종료)을 모두 올려 주세요.');
      body.photos = photos.study;
    } else {
      body.subject = $('noteSubject').value.trim(); body.topic = $('noteTopic').value.trim();
      errs = C.checkNote(body, { subjects: mine.filter(function (x) { return x.kind === 'note' && x.status !== 'rejected'; }).map(function (x) { return x.subject; }) });
      body.photos = photos.note.filter(Boolean);
      if (!body.photos.length) errs.push('필기 사진을 1장 이상 올려 주세요.');
    }
    if (errs.length) { showErr(errs); return; }
    body.photos = body.photos.map(function (p) { return { data: p.data, mime: p.mime, dhash: p.dhash, shotAt: p.shotAt }; });

    busy = true; epoch++; $('sendBtn').disabled = true; $('sendBtn').textContent = '보내는 중… (사진 크기에 따라 몇 초 걸려요)';
    api(body).then(function (r) {
      if (!r.ok) { showErr(r.errors || [r.error]); return; }
      if (!me) { me = who; showMe(); remember(who); }
      take(r.item);
      toast('✅ 접수됐어요! 검사 후 내일 12:00에 반영돼요.');
      if (sent === 'study') { photos.study = [null, null, null]; renderSlots('study'); $('start').value = ''; $('end').value = ''; $('subject').value = ''; fillMinutes(); }
      else { photos.note = [null, null, null, null]; renderSlots('note'); $('noteSubject').value = ''; $('noteTopic').value = ''; }
      paint();
      $('mineBox').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }).catch(function (e) { showErr([e.message]); })
      .then(function () { busy = false; epoch++; $('sendBtn').disabled = false; $('sendBtn').textContent = '🚀 인증 보내기'; paint(); refresh(); });
  });

  var toastTimer;
  function toast(msg) {
    var t = $('toast'); t.textContent = msg; t.classList.add('on');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.remove('on'); }, 3600);
  }
  preview();

  /* ---------------- 시작: 개인 링크 · 기억해 둔 본인 확인 · 서버 버전 ---------------- */
  // 운영진이 DM으로 보낸 개인 링크(#k=…): 팀·이름·PIN이 들어 있어 누르면 바로 들어온다. 주소창에서는 곧바로 지운다
  var tok = (/[#&]k=([\w-]+)/.exec(location.hash) || [])[1], linked = tok ? C.tokenRead(tok) : null, saved = null;
  if (tok) { try { history.replaceState(null, '', location.pathname + location.search); } catch (_) {} }
  if (tok && !linked) toast('⚠ 링크가 올바르지 않아요. 팀·이름·PIN을 직접 입력해 주세요.');
  try { saved = linked || JSON.parse(localStorage.getItem(ME_KEY) || 'null'); } catch (_) { saved = linked; }
  if (!noSvc) {
    var okSaved = false;
    if (saved && saved.teamId) {
      $('team').value = saved.teamId; fillMembers(); $('member').value = saved.member; $('pin').value = saved.pin;
      okSaved = $('team').value === saved.teamId && $('member').value === saved.member;
      if (linked && !okSaved) toast('⚠ 링크의 팀·이름이 지금 명단과 달라요. 직접 골라 주세요.');
    }
    // 서버에 닿지 못하면 화면 구성(V)을 정하지 않고 둔다 — [확인하고 시작하기]를 누르면 다시 시도한다
    if (okSaved) enter(saved).catch(function (e) { toast('⚠ ' + e.message); });   // PIN이 바뀌었으면 다시 입력
    else api({ action: 'ping' }).then(function (r) { setMode(r.v >= 2 ? 2 : 1); }).catch(function (e) { toast('⚠ ' + e.message); });
  }

  /* ---------------- 시계 · 주기적 새로고침 ---------------- */
  var teamTick = 0;
  setInterval(function () {
    var t = srvNow(), d = C.dayOf(cfg, t);
    if (d !== day) {   // 자정이 지나 DAY 가 바뀜
      if (!d || !day) { location.reload(); return; }   // 레이스 시작·종료: 화면 구성이 달라지므로 새로 연다
      day = d; dayText(); paint();
    }
    if (V !== 2 || !me) return;
    renderTimer(t);
    if (++teamTick % 15 === 0) renderTeam(t);
    if (document.visibilityState === 'visible' && !busy && Date.now() - lastSync > 60000) { lastSync = Date.now(); refresh(); }
  }, 1000);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && me && V === 2 && !busy && Date.now() - lastSync > 15000) refresh();
  });
})();
