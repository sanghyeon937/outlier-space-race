/* 학점스텔라 운영 도구 — 📸 자동 인증 탭
 *  - 인증 서버(Google Apps Script) 주소·관리자 키 설정, 팀원 PIN 등록 (DM 문구에 개인 링크)
 *  - 실시간 지도 공개 범위(끄기 / 엔진만 / 실시간 위치) · 지금 공부 중인 팀원
 *  - 제출 검토: 사진 보기, 인정 / 불인정 (타이머 인증은 사진을 받은 시각 표시)
 *  - 이 Mac(자동 검사)이 꺼져 있을 때: 승인된 인증을 작업본 기록에 넣기 (자동 검사와 같은 규칙·같은 기록 id)
 */
(function () {
  'use strict';
  var R = window.Race, C = window.RaceCert, A = window.RaceAdmin;
  if (!A || !C) return;
  var $ = function (id) { return document.getElementById(id); };
  var esc = A.esc, KEY_STORE = 'outlier-space-race:certkey';
  var items = [], photoCache = {};
  var srvV = 0, liveMode = '', off = 0;   // 인증 서버 버전 · 실시간 지도 공개 범위 · 서버 시각 − 이 기기 시각

  function data() { return A.data(); }
  function apiUrl() { return String(data().config.links.certApi || '').trim(); }
  function adminKey() { try { return localStorage.getItem(KEY_STORE) || sessionStorage.getItem(KEY_STORE) || ''; } catch (_) { return ''; } }
  function call(body) {
    var url = apiUrl(), key = adminKey();
    if (!url) return Promise.reject(new Error('인증 서버 주소를 먼저 저장하세요.'));
    if (!key) return Promise.reject(new Error('관리자 키를 먼저 저장하세요.'));
    body.key = key;
    return fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), redirect: 'follow' })
      .then(function (r) { return r.text(); })
      .then(function (t) { var j; try { j = JSON.parse(t); } catch (_) { throw new Error('인증 서버 응답을 읽지 못했어요. 주소가 맞는지(…/exec로 끝나는지) 확인하세요.'); } if (!j.ok) throw new Error(j.error); return j; });
  }
  function teamOf(id) { return data().teams.filter(function (t) { return t.id === id; })[0]; }

  /* ---------------- 연결 ---------------- */
  $('acSave').addEventListener('click', function () {
    var url = $('acApi').value.trim(), key = $('acKey').value.trim(), from = +$('acFrom').value || 1, cfg = data().config;
    if (url && !/^https:\/\/script\.google(usercontent)?\.com\/.+\/exec$/.test(url)) { $('acStatus').textContent = '⚠ 주소는 https://script.google.com/macros/s/…/exec 형태여야 해요.'; return; }
    if (url !== apiUrl() || from !== (+cfg.certFrom || 1)) {
      cfg.links.certApi = url; cfg.certFrom = from; A.save(true);
      A.toast('저장했어요 — 🚀 바로 게시하면 ' + C.dayLabel(cfg, from) + '부터 팀원 인증 페이지가 열려요');
    }
    try {
      localStorage.removeItem(KEY_STORE); sessionStorage.removeItem(KEY_STORE);
      if (key) ($('acRemember').checked ? localStorage : sessionStorage).setItem(KEY_STORE, key);
    } catch (_) {}
    ping();
    if (apiUrl() && adminKey()) load();   // 키를 넣으면 검토 목록도 바로
  });
  function ping() {
    if (!apiUrl() || !adminKey()) { $('acStatus').textContent = !apiUrl() ? '인증 서버 주소가 없어요.' : '관리자 키가 없어요.'; return; }
    $('acStatus').innerHTML = '<span class="spin"></span> 연결 확인 중…';
    call({ action: 'admin.ping' }).then(function (j) {
      srvV = j.v >= 2 ? 2 : 1; liveMode = j.mode || 'off';
      $('acStatus').innerHTML = '✅ 연결됨 · 팀원 PIN ' + j.members + '명 등록 · 제출 ' + j.count + '건' + (j.ready ? '' : '<br>⚠ 아직 [서버에 팀·PIN 등록]을 하지 않았어요.') +
        (srvV < 2 ? '<br>⚠ 인증 서버가 <b>예전 버전</b>이에요. 타이머 인증·실시간 지도를 쓰려면 Apps Script에 <code>tools/autocert/Code.gs</code>를 다시 붙여넣고 <b>배포 관리 → ✏️ → 새 버전</b>으로 배포하세요. (그 전까지 인증 페이지는 예전 방식으로 동작해요)' : '');
      renderLive();
    }).catch(function (e) { $('acStatus').textContent = '⚠ ' + e.message; });
  }

  /* ---------------- 실시간 지도 ---------------- */
  var LIVE = { off: '끄기', engine: '엔진만', position: '실시간 위치' };
  function renderLive() {
    Array.prototype.forEach.call($('acLive').children, function (b) {
      b.setAttribute('aria-checked', srvV >= 2 && b.dataset.mode === liveMode);
      b.disabled = srvV < 2;
    });
    $('acLiveStatus').textContent = !srvV ? '' : srvV < 2 ? '인증 서버를 새 버전으로 배포하면 쓸 수 있어요.' : '지금: ' + (LIVE[liveMode] || liveMode);
  }
  $('acLive').addEventListener('click', function (e) {
    var b = e.target.closest('[data-mode]'); if (!b || b.disabled || b.dataset.mode === liveMode) return;
    var mode = b.dataset.mode;
    $('acLiveStatus').innerHTML = '<span class="spin"></span> 바꾸는 중…';
    call({ action: 'admin.live', mode: mode }).then(function (j) {
      liveMode = j.mode; renderLive();
      A.toast('실시간 지도: ' + LIVE[liveMode] + ' — 1분 안에 모든 화면에 적용돼요');
    }).catch(function (e) { renderLive(); A.toast('⚠ ' + e.message); });
  });
  // 지금 공부 중인 팀원 (운영진만 — 사이트에는 이름이 나가지 않는다)
  function renderNow() {
    var d = data(), now = Date.now() + off, today = C.dayNo(d.config, now), st = C.studyState(d.config, items, now), by = {};
    Object.keys(st).forEach(function (k) { (by[st[k].teamId] = by[st[k].teamId] || []).push(st[k]); });
    var rows = d.teams.filter(function (t) { return by[t.id]; }).map(function (t) {
      var ms = by[t.id], on = ms.filter(function (o) { return o.on; }), hold = ms.filter(function (o) { return o.open && !o.on; });
      var mins = ms.reduce(function (a, o) { return a + Math.min(C.CAP_MIN, o.days[today] || 0); }, 0);
      return { on: on.length, html: '<tr><td>' + esc(R.teamLabel(t)) + '</td><td>' + (on.length ? '🔥 ' + on.map(function (o) { return esc(o.member); }).join(', ') : '<span class="muted">—</span>') +
        (hold.length ? ' <small class="muted">(멈춤: ' + hold.map(function (o) { return esc(o.member); }).join(', ') + ')</small>' : '') + '</td><td class="num">' + esc(C.fmtDur(Math.floor(mins))) + '</td></tr>' };
    });
    var n = rows.reduce(function (a, r) { return a + r.on; }, 0);
    $('acNow').innerHTML = !items.length ? '' : '<p class="note">지금 <b>' + n + '명</b> 공부 중 <small class="muted">(' + esc(C.fmtHM(C.kst(now).min)) + ' 기준 · [불러오기]로 새로고침)</small></p>' +
      (rows.length ? '<table class="a-table"><thead><tr><th>팀</th><th>타이머 켠 팀원</th><th class="num">오늘 (검사 전)</th></tr></thead><tbody>' + rows.map(function (r) { return r.html; }).join('') + '</tbody></table>' : '');
  }

  /* ---------------- 팀원 PIN ---------------- */
  function newPin(used) {
    var p;
    do { var a = new Uint32Array(1); crypto.getRandomValues(a); p = String(100000 + a[0] % 900000); } while (used[p]);
    used[p] = 1; return p;
  }
  $('acSetup').addEventListener('click', function () {
    var b = this; b.disabled = true;
    call({ action: 'admin.getMembers' }).then(function (j) {
      var old = {}, used = {};
      (j.members || []).forEach(function (m) { old[m.teamId + '|' + m.name] = m.pin; used[m.pin] = 1; });
      var ms = [], d = data(), kept = 0;
      d.teams.forEach(function (t) {
        (t.members || []).filter(function (m) { return m.name; }).forEach(function (m) {
          var pin = old[t.id + '|' + m.name]; if (pin) kept++;
          ms.push({ teamId: t.id, teamNo: t.no, name: m.name, pin: pin || newPin(used) });
        });
      });
      if (!ms.length) throw new Error('팀 관리 탭에서 팀원을 먼저 등록하세요.');
      return call({ action: 'admin.setup', race: { startDate: d.config.startDate, startTime: d.config.startTime, days: d.config.days }, members: ms })
        .then(function () { A.toast('팀원 ' + ms.length + '명 등록 (기존 PIN ' + kept + '명 유지, 새 PIN ' + (ms.length - kept) + '명)'); renderPins(ms); ping(); });
    }).catch(function (e) { A.toast('⚠ ' + e.message); }).then(function () { b.disabled = false; });
  });
  $('acPins').addEventListener('click', function () {
    call({ action: 'admin.getMembers' }).then(function (j) { renderPins(j.members || []); }).catch(function (e) { A.toast('⚠ ' + e.message); });
  });
  // 개인 링크: 주소 끝(#k=…)에 팀·이름·PIN이 들어 있어 누르면 입력 없이 바로 들어간다 (# 뒷부분은 서버로 전송되지 않음)
  function dmText(m) {
    var site = String(data().config.links.site || '').replace(/\/?$/, '/'), link = site + 'submit.html#k=' + C.tokenOf(m.teamId, m.name, m.pin);
    return '[학점스텔라 인증 링크]\n' + m.teamNo + '팀 ' + m.name + ' 님 전용 링크예요. 누르면 바로 인증 페이지가 열려요 👇\n' + link + '\n\n' +
      (srvV >= 2 ? '⏱ 공부 시작할 때 한 장, 끝날 때 한 장 찍으면 끝! (' + C.fmtDur(C.GAP_MIN) + ' 넘게 이어서 하면 중간에 한 장 더)\n' : '📸 공부를 마칠 때마다 타임스탬프 사진 3장(시작·중간·종료)과 시간을 올리면 끝!\n') +
      '🔒 본인만 쓰는 링크예요. 다른 사람에게 보내지 마세요. (링크가 안 열리면 PIN ' + m.pin + ' 을 직접 입력)';
  }
  function renderPins(ms) {
    if (!ms.length) { $('acPinList').innerHTML = '<p class="note">등록된 팀원이 없어요.</p>'; return; }
    ms = ms.slice().sort(function (a, b) { return a.teamNo - b.teamNo; });
    $('acPinList').innerHTML = '<table class="a-table ac-pins"><thead><tr><th>팀</th><th>이름</th><th>PIN</th><th></th></tr></thead><tbody>' +
      ms.map(function (m, i) { return '<tr><td>' + m.teamNo + '팀</td><td>' + esc(m.name) + '</td><td class="num"><code>' + esc(m.pin) + '</code></td><td><button class="btn small" type="button" data-dm="' + i + '">DM 문구 복사</button></td></tr>'; }).join('') +
      '</tbody></table><p class="note">DM 문구를 복사해 팀원에게 인스타그램 DM이나 카톡 1:1로 보내 주세요. 오픈채팅방에는 올리지 마세요.</p>';
    $('acPinList').onclick = function (e) { var b = e.target.closest('[data-dm]'); if (b) A.copy(dmText(ms[+b.dataset.dm])); };
  }

  /* ---------------- 검토 ---------------- */
  var ST = { open: ['진행 중', 'live'], pending: ['검사 대기', 'wait'], approved: ['승인', 'ok'], flagged: ['확인 필요', 'warn'], rejected: ['불인정', 'bad'] };
  function fillDays() {
    var d = data(), keep = $('acDay').value, h = '<option value="">모든 DAY</option>', f = '';
    for (var i = 1; i <= d.config.days; i++) {
      h += '<option value="' + i + '">' + esc(C.dayLabel(d.config, i)) + '</option>';
      f += '<option value="' + i + '">' + esc(C.dayLabel(d.config, i)) + '</option>';
    }
    $('acDay').innerHTML = h; $('acDay').value = keep;
    // 시작 DAY: 저장된 값. 없으면 — 이미 주소가 있으면(이미 열려 있음) DAY 01, 처음 넣는 거면 내일 (오늘 진행 중인 카톡 인증이 바로 바뀌지 않게)
    var today = Math.floor((Date.now() + 9 * 3600e3 - Date.parse(d.config.startDate + 'T00:00:00Z')) / 86400e3) + 1;
    $('acFrom').innerHTML = f;
    $('acFrom').value = String(+d.config.certFrom || (apiUrl() ? 1 : Math.min(d.config.days, Math.max(1, today + 1))));
  }
  function load() {
    $('acSummary').innerHTML = '<span class="spin"></span> 불러오는 중…';
    return call({ action: 'admin.list' }).then(function (j) { items = j.items || []; if (j.now) off = j.now - Date.now(); renderList(); })
      .catch(function (e) { $('acSummary').textContent = '⚠ ' + e.message; });
  }
  $('acLoad').addEventListener('click', load);
  $('acDay').addEventListener('change', renderList);
  $('acFilter').addEventListener('change', renderList);

  function visible() {
    var day = +$('acDay').value, f = $('acFilter').value;
    return items.filter(function (s) {
      if (day && +s.day !== day) return false;
      if (f === 'todo') return s.status === 'flagged' || s.status === 'pending';
      if (f === 'all') return true;
      return f === 'all' || s.status === f;
    }).sort(function (a, b) { return (a.status === 'flagged' ? 0 : 1) - (b.status === 'flagged' ? 0 : 1) || String(b.receivedAt).localeCompare(String(a.receivedAt)); });
  }
  function renderList() {
    var cnt = { open: 0, pending: 0, approved: 0, flagged: 0, rejected: 0 };
    items.forEach(function (s) { cnt[s.status] = (cnt[s.status] || 0) + 1; });
    $('acSummary').textContent = '전체 ' + items.length + '건 · 확인 필요 ' + cnt.flagged + ' · 검사 대기 ' + cnt.pending + (cnt.open ? ' · 타이머 진행 중 ' + cnt.open : '') + ' · 승인 ' + cnt.approved + ' · 불인정 ' + cnt.rejected;
    renderNow();
    var list = visible(), d = data();
    $('acList').innerHTML = list.length ? list.map(function (s) {
      var t = teamOf(s.teamId), st = ST[s.status] || [s.status, ''];
      var timer = C.isTimer(s), open = s.status === 'open';
      var what = s.kind === 'note' ? '📝 필기본 · <b>' + esc(s.subject) + '</b>' + (s.topic ? ' · ' + esc(s.topic) : '')
        : timer ? '⏱ 타이머 ' + esc(s.start) + '~' + (open ? ' <b>진행 중</b>' : esc(s.end) + ' · 인정 <b>' + esc(C.fmtDur(+s.minutes || 0)) + '</b>') + ' · 사진 ' + (s.photos || []).length + '장'
        : '📚 직접 입력 ' + esc(s.start) + '~' + esc(s.end) + ' · 순공부 <b>' + esc(C.fmtDur(+s.minutes)) + '</b>' + (s.subject ? ' · ' + esc(s.subject) : '');
      var shots = (s.photos || []).map(function (p, i) {
        // 타이머 인증: 서버가 사진을 받은 시각이 곧 공부 시각. 사진에 촬영 시각이 들어 있으면 함께 (다르면 미리 찍어 둔 사진)
        var lbl = s.kind === 'note' ? '필기 ' + (i + 1) : timer ? C.shotLabel(s, i).replace(' 사진', '') + ' <b>' + esc(C.fmtHM(C.kst(+p.at).min)) + '</b>' : C.PHOTO_LABEL[i];
        return '<figure data-file="' + esc(p.fileId) + '"><div class="ac-ph">' + (photoCache[p.fileId] ? '<img src="' + photoCache[p.fileId] + '" alt="">' : '') + '</div><figcaption>' + lbl +
          (p.shotAt ? ' <small>' + (timer ? '촬영 ' + esc(String(p.shotAt).slice(11, 16)) : '기기 ' + esc(String(p.shotAt).slice(5, 16).replace('T', ' '))) + '</small>' : '') + '</figcaption></figure>';
      }).join('');
      return '<article class="ac-item" data-id="' + esc(s.id) + '">' +
        '<header><span><b>' + esc(C.dayLabel(d.config, s.day)) + '</b> · ' + esc(t ? R.teamFull(t) : s.teamNo + '팀') + ' · <b>' + esc(s.member) + '</b></span><b class="st ' + st[1] + '">' + st[0] + '</b></header>' +
        '<p>' + what + ' <small class="muted">접수 ' + esc(new Date(s.receivedAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })) + (s.reviewer ? ' · ' + esc(s.reviewer) : '') + '</small></p>' +
        (s.reasons && s.reasons.length ? '<ul class="ac-why">' + s.reasons.map(function (r) { return '<li>' + esc(r) + '</li>'; }).join('') + '</ul>' : '') +
        '<div class="ac-photos">' + shots + '</div>' +
        '<div class="f-btns"><button class="btn small" type="button" data-act="photos">사진 보기</button>' +
        (s.status !== 'approved' && !open ? '<button class="btn small primary" type="button" data-act="approve">인정</button>' : '') +
        (s.status !== 'rejected' ? '<button class="btn small danger" type="button" data-act="reject">' + (open ? '강제 종료 (불인정)' : '불인정') + '</button>' : '') + '</div></article>';
    }).join('') : '<p class="note">해당하는 제출이 없어요.</p>';
  }
  $('acList').addEventListener('click', function (e) {
    var b = e.target.closest('[data-act]'); if (!b) return;
    var card = b.closest('.ac-item'), s = items.filter(function (x) { return x.id === card.dataset.id; })[0];
    if (!s) return;
    if (b.dataset.act === 'photos') { showPhotos(card); return; }
    if (b.dataset.act === 'approve') { setStatus(s, 'approved', []); return; }
    A.openDialog('불인정 사유', '<label>팀원에게 보이는 사유<input id="acWhy" maxlength="80" placeholder="예: 종료 사진에 타임스탬프가 없음"></label>',
      [{ v: 'go', label: '불인정', danger: true }, { v: 'cancel', label: '취소' }]).then(function (v) {
      if (v !== 'go') return;
      var why = ($('acWhy') && $('acWhy').value.trim()) || '운영진 확인 결과 인정되지 않았어요.';
      setStatus(s, 'rejected', [why]);
    });
    setTimeout(function () { var i = $('acWhy'); if (i) i.focus(); }, 50);
  });
  function setStatus(s, status, reasons) {
    call({ action: 'admin.update', id: s.id, status: status, reasons: reasons, reviewer: '운영진' }).then(function (j) {
      if (!j.updated) { A.toast('⚠ 바뀌지 않았어요. [불러오기]로 새로 읽어 보세요.'); return; }
      s.status = status; s.reasons = reasons; s.reviewer = '운영진';
      A.toast(s.teamNo + '팀 ' + s.member + ' — ' + ST[status][0] + (status === 'approved' ? ' (자정 공개 때 반영 · 이미 공개된 날이면 다음 검사 때)' : ''));
      renderList();
    }).catch(function (e) { A.toast('⚠ ' + e.message); });
  }
  function showPhotos(card) {
    Array.prototype.forEach.call(card.querySelectorAll('figure[data-file]'), function (fig) {
      var id = fig.dataset.file, box = fig.querySelector('.ac-ph');
      if (photoCache[id]) { box.innerHTML = '<img src="' + photoCache[id] + '" alt="">'; return; }
      box.innerHTML = '<span class="spin"></span>';
      call({ action: 'admin.photo', fileId: id }).then(function (j) {
        photoCache[id] = 'data:' + j.mime + ';base64,' + j.data;
        box.innerHTML = '<a href="' + photoCache[id] + '" target="_blank" rel="noopener"><img src="' + photoCache[id] + '" alt=""></a>';
      }).catch(function (e) { box.textContent = '⚠ ' + e.message; });
    });
  }

  /* ---------------- 작업본에 반영 (Mac이 꺼져 있을 때) ---------------- */
  $('acImport').addEventListener('click', function () {
    var d = data(), upto = C.revealDay(d.config, Date.now());
    if (upto < 1) { A.toast('아직 공개할 DAY가 없어요 (DAY 01 기록은 그날 자정이 지나면)'); return; }
    call({ action: 'admin.list' }).then(function (j) {
      items = j.items || []; if (j.now) off = j.now - Date.now(); renderList();
      var nd = R.normalize(JSON.parse(JSON.stringify(d)));
      var synced = C.syncLedger(nd, items, upto), bon = C.autoBonuses(Object.assign({}, nd, { ledger: synced.ledger }), upto), rep = synced.report, upd = rep.updated || [];
      if (!rep.added.length && !rep.removed.length && !upd.length && !bon.added.length) { A.toast('작업본에 넣을 새 인증이 없어요 (DAY ' + R.pad2(upto) + '까지)'); return; }
      var lines = rep.added.map(function (x) { return '+ DAY ' + x.entry.day + ' ' + x.sub.teamNo + '팀 ' + x.sub.member + ' ' + R.TYPES[x.entry.type].label + ' ' + R.fmtPts(x.entry.pts) + '점'; })
        .concat(upd.map(function (x) { return '~ DAY ' + x.entry.day + ' ' + x.sub.teamNo + '팀 ' + x.sub.member + ' ' + R.TYPES[x.entry.type].label + ' → ' + R.fmtPts(x.entry.pts) + '점 (타이머 인증 시간이 바뀜)'; }))
        .concat(rep.removed.map(function (x) { return '− DAY ' + x.sub.day + ' ' + x.sub.teamNo + '팀 ' + x.sub.member + ' (불인정·확인 필요로 바뀜)'; }))
        .concat(bon.added.map(function (e) { var t = teamOf(e.team); return '+ DAY ' + e.day + ' ' + (t ? R.teamLabel(t) : '') + ' ' + R.TYPES[e.type].label + ' ' + R.fmtPts(e.pts) + '점'; }))
        .concat(rep.skipped.map(function (x) { return '⚠ 못 넣음: ' + x.sub.teamNo + '팀 ' + x.sub.member + ' — ' + x.why; }));
      return A.openDialog('승인된 인증을 작업본에 반영', '<p>DAY ' + R.pad2(upto) + '까지 승인된 인증이에요. 넣은 뒤 <b>🚀 바로 게시</b>를 눌러야 사이트에 반영돼요.</p><ul class="d-list">' +
        lines.slice(0, 40).map(function (l) { return '<li>' + esc(l) + '</li>'; }).join('') + (lines.length > 40 ? '<li class="muted">… 외 ' + (lines.length - 40) + '건</li>' : '') + '</ul>',
        [{ v: 'go', label: '작업본에 넣기', primary: true }, { v: 'cancel', label: '취소' }]).then(function (v) {
        if (v !== 'go') return;
        A.snapshot('자동 인증 반영 직전', true);
        d.ledger = JSON.parse(JSON.stringify(bon.ledger));
        if ((d.publishedThrough || 0) < upto && upto >= (+d.config.certFrom || 1)) d.publishedThrough = upto;   // 카톡으로 하던 DAY의 공개 범위는 건드리지 않음
        A.save();
        A.toast('작업본에 반영했어요 — 🚀 바로 게시를 누르세요');
      });
    }).catch(function (e) { A.toast('⚠ ' + e.message); });
  });

  /* ---------------- 그리기 ---------------- */
  var started = false;
  function render() {
    fillDays();
    $('acApi').value = apiUrl();
    $('acKey').value = adminKey();
    renderLive();
    if (!started) { started = true; if (apiUrl() && adminKey()) { ping(); load(); } }
  }
  window.RaceCertAdmin = { render: render };
  if (!$('tab-autocert').hidden) render();
})();
