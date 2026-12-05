/* 학점스텔라 — 팀원 인증 페이지 (submit.html)
 * 공부 인증(타임스탬프 사진 3장 + 시각) · 필기본(사진 1~4장)을 인증 서버(Google Apps Script)로 보낸다.
 * 사진은 보내기 전에 휴대폰에서 1600px로 줄이고, 같은 사진 다시 쓰기를 찾기 위한 지문(해시)을 만든다. */
(function () {
  'use strict';
  var R = window.Race, C = window.RaceCert;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  var data = R.normalize(window.RACE_DATA || {}), cfg = data.config;
  var API = String(cfg.links.certApi || '').trim();
  var ME_KEY = 'hakjeom-cert:me';
  var kind = 'study', me = null, mine = [], busy = false;
  var photos = { study: [null, null, null], note: [null, null, null, null] };

  /* ---------------- 대회 기간 · 준비 상태 ---------------- */
  var now = Date.now(), day = C.dayOf(cfg, now), win = C.raceWindow(cfg), FROM = +cfg.certFrom || 1;
  $('dayLabel').textContent = day ? C.dayLabel(cfg, day) + ' 인증 · 오늘 23:59 마감'
    : (now < win.start ? '레이스 시작 전이에요' : '레이스 인증 기간이 끝났어요');
  var early = API && day && day < FROM;   // 인증 페이지 시작 DAY 전 — 그때까지는 카톡 인증
  var closed = (!API || early) ? (early ? '📸 이 페이지는 <b>' + esc(C.dayLabel(cfg, FROM)) + '</b>부터 열려요. 그 전까지는 <b>공식 오픈채팅방</b>에 팀 일일 인증을 올려 주세요.'
      : '인증 페이지를 준비하고 있어요. 지금은 <b>공식 오픈채팅방</b>에 팀 일일 인증을 올려 주세요.')
    : !day ? (now < win.start ? '레이스가 시작되면 인증할 수 있어요. (' + esc(R.fmtDate(R.parseISO(cfg.startDate), true)) + ' ' + esc(cfg.startTime || '') + ' 출발)' : '레이스 인증이 모두 마감되었어요. 수고하셨습니다!')
    : '';
  if (closed) {
    $('closedBox').innerHTML = '<p>' + closed + '</p>' + (cfg.links.openChat && (!API || early) ? '<a class="btn primary" href="' + esc(cfg.links.openChat) + '" target="_blank" rel="noopener">💬 오픈채팅방 열기</a>' : '');
    $('closedBox').hidden = false;
    $('certForm').hidden = true;
    if (!API || early) $('whoForm').hidden = true;
  }

  /* ---------------- 서버 ---------------- */
  function api(body) {
    // text/plain 으로 보내야 브라우저가 사전 요청(CORS preflight) 없이 Apps Script 에 바로 보낸다
    return fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), redirect: 'follow' })
      .then(function (r) { if (!r.ok) throw new Error('서버 응답 ' + r.status); return r.json(); })
      .catch(function (e) { if (e instanceof SyntaxError) throw new Error('서버 응답을 읽지 못했어요.'); throw e.message && /fetch|network|Load failed/i.test(e.message) ? new Error('인터넷 연결을 확인하고 다시 시도하세요.') : e; });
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

  function showMe() {
    var t = teams.filter(function (x) { return x.id === me.teamId; })[0];
    $('whoText').innerHTML = '<b>' + esc(t ? R.teamFull(t) : '') + '</b> · ' + esc(me.member);
    $('whoDone').hidden = false; $('whoFields').hidden = true;
  }
  $('whoChange').addEventListener('click', function () {
    $('whoDone').hidden = true; $('whoFields').hidden = false; $('mineBox').hidden = true; me = null; mine = [];
    try { localStorage.removeItem(ME_KEY); } catch (_) {}
  });
  function readWho() {
    var w = { teamId: $('team').value, member: $('member').value, pin: $('pin').value.trim() };
    if (!w.teamId || !w.member) return { error: '팀과 이름을 고르세요.' };
    if (!/^\d{6}$/.test(w.pin)) return { error: 'PIN 6자리 숫자를 입력하세요.' };
    return w;
  }
  function loadMine(who) {
    return api({ action: 'mine', teamId: who.teamId, member: who.member, pin: who.pin }).then(function (r) {
      if (!r.ok) throw new Error(r.error);
      me = who; mine = r.items || [];
      try { if ($('remember').checked) localStorage.setItem(ME_KEY, JSON.stringify(who)); else localStorage.removeItem(ME_KEY); } catch (_) {}
      showMe(); renderMine();
    });
  }
  $('whoForm').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var w = readWho(); if (w.error) { toast(w.error); return; }
    $('whoBtn').disabled = true;
    loadMine(w).catch(function (e) { toast('⚠ ' + e.message); }).then(function () { $('whoBtn').disabled = false; });
  });
  $('mineReload').addEventListener('click', function () { if (me) loadMine(me).catch(function (e) { toast('⚠ ' + e.message); }); });

  var STATUS = { pending: ['검사 대기', 'wait'], approved: ['인정', 'ok'], flagged: ['확인 중', 'warn'], rejected: ['불인정', 'bad'] };
  function renderMine() {
    $('mineBox').hidden = false;
    $('mineList').innerHTML = mine.length ? mine.map(function (it) {
      var st = STATUS[it.status] || [it.status, ''];
      var what = it.kind === 'note' ? '📝 필기본 · ' + esc(it.subject) : '📚 ' + esc(it.start) + '~' + esc(it.end) + ' · 순공부 ' + esc(C.fmtDur(+it.minutes)) + (it.subject ? ' · ' + esc(it.subject) : '');
      return '<li><div><small>' + esc(C.dayLabel(cfg, it.day)) + '</small><span>' + what + '</span>' +
        (it.reasons && it.reasons.length ? '<em>' + esc(it.reasons.join(' / ')) + '</em>' : '') + '</div><b class="st ' + st[1] + '">' + st[0] + '</b></li>';
    }).join('') : '<li class="empty">아직 보낸 인증이 없어요.</li>';
  }

  try {
    var saved = JSON.parse(localStorage.getItem(ME_KEY) || 'null');
    if (saved && saved.teamId && API) {
      $('team').value = saved.teamId; fillMembers(); $('member').value = saved.member; $('pin').value = saved.pin;
      if ($('team').value === saved.teamId && $('member').value === saved.member) loadMine(saved).catch(function () { /* PIN이 바뀌었으면 다시 입력 */ });
    }
  } catch (_) {}

  /* ---------------- 2) 공부 인증 / 필기본 ---------------- */
  $('kindSeg').addEventListener('click', function (e) {
    var b = e.target.closest('[data-kind]'); if (!b) return;
    kind = b.dataset.kind;
    Array.prototype.forEach.call(this.children, function (x) { x.setAttribute('aria-selected', x === b); });
    $('studyFields').hidden = kind !== 'study'; $('noteFields').hidden = kind !== 'note';
    $('certErr').hidden = true; preview();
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
  function renderSlots(k) {
    $(k === 'study' ? 'studyPhotos' : 'notePhotos').innerHTML = SLOT[k].map(function (lbl, i) {
      var p = photos[k][i];
      return '<label class="slot' + (p ? ' has' : '') + '">' + (p ? '<img src="' + p.url + '" alt="">' : '<i>＋</i>') +
        '<span>' + esc(lbl) + (p && p.shotAt ? '<small>' + esc(p.shotAt.slice(11, 16)) + ' 촬영</small>' : '') + '</span>' +
        '<input type="file" accept="image/*" data-k="' + k + '" data-i="' + i + '" hidden></label>';
    }).join('');
  }
  renderSlots('study'); renderSlots('note');
  document.addEventListener('change', function (e) {
    var inp = e.target; if (!inp.dataset || !inp.dataset.k || !inp.files || !inp.files[0]) return;
    var k = inp.dataset.k, i = +inp.dataset.i, file = inp.files[0];
    prepPhoto(file).then(function (p) { photos[k][i] = p; renderSlots(k); $('certErr').hidden = true; })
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

  /* ---------------- 보내기 ---------------- */
  function showErr(list) { $('certErr').innerHTML = '<ul>' + list.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>'; $('certErr').hidden = false; }
  $('certForm').addEventListener('submit', function (ev) {
    ev.preventDefault();
    if (busy) return;
    $('certErr').hidden = true;
    var who = me || readWho();
    if (who.error) { showErr([who.error + ' (위 1번)']); $('whoForm').scrollIntoView({ behavior: 'smooth' }); return; }
    var body = { action: 'submit', teamId: who.teamId, member: who.member, pin: who.pin, kind: kind }, errs = [];
    var today = mine.filter(function (x) { return +x.day === day && x.status !== 'rejected'; });
    if (kind === 'study') {
      body.subject = $('subject').value.trim(); body.start = $('start').value; body.end = $('end').value; body.minutes = +$('minutes').value || 0;
      errs = C.checkStudy(body, { nowMin: C.kst(Date.now()).min, minStart: C.minStart(cfg, day), others: today.filter(function (x) { return x.kind === 'study'; }) });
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

    busy = true; $('sendBtn').disabled = true; $('sendBtn').textContent = '보내는 중… (사진 크기에 따라 몇 초 걸려요)';
    api(body).then(function (r) {
      if (!r.ok) { showErr(r.errors || [r.error]); return; }
      if (!me) { me = who; showMe(); try { if ($('remember').checked) localStorage.setItem(ME_KEY, JSON.stringify(who)); } catch (_) {} }
      mine.unshift(r.item); renderMine();
      toast('✅ 접수됐어요! 검사 후 내일 12:00에 반영돼요.');
      if (kind === 'study') { photos.study = [null, null, null]; renderSlots('study'); $('start').value = ''; $('end').value = ''; $('subject').value = ''; fillMinutes(); }
      else { photos.note = [null, null, null, null]; renderSlots('note'); $('noteSubject').value = ''; $('noteTopic').value = ''; }
      $('mineBox').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }).catch(function (e) { showErr([e.message]); })
      .then(function () { busy = false; $('sendBtn').disabled = false; $('sendBtn').textContent = '🚀 인증 보내기'; });
  });

  var toastTimer;
  function toast(msg) {
    var t = $('toast'); t.textContent = msg; t.classList.add('on');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.remove('on'); }, 3200);
  }
  preview();
})();
