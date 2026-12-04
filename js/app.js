/* OUTLIER SPACE RACE — public page */
(function () {
  'use strict';
  var R = window.Race;
  var model = R.compute(window.RACE_DATA || {});
  var cfg = model.config;
  var NS = 'http://www.w3.org/2000/svg';
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };

  var PALETTE = ['#ff6b81', '#4dabf7', '#ffd43b', '#5ef0a0', '#c77dff', '#ff922b', '#3bc9db', '#f783ac', '#a9e34b', '#e599f7'];
  function color(t) { return t.color || PALETTE[(t.no - 1) % PALETTE.length]; }

  var params = new URLSearchParams(location.search);
  var day = clampDay(params.has('day') ? +params.get('day') : model.maxDay);
  function clampDay(d) { return Math.max(0, Math.min(isNaN(d) ? model.maxDay : d, model.maxDay)); }

  if (window.RACE_DEMO) $('demoBanner').hidden = false;

  /* ============================== stars ============================== */
  (function stars() {
    var c = $('stars'), ctx = c.getContext('2d'), timer;
    function draw() {
      var dpr = Math.min(window.devicePixelRatio || 1, 2), w = innerWidth, h = innerHeight;
      c.width = w * dpr; c.height = h * dpr; ctx.scale(dpr, dpr);
      var n = Math.round(w * h / 2600), seed = 7;
      function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
      for (var i = 0; i < n; i++) {
        var r = rnd() < .92 ? rnd() * .9 + .2 : rnd() * 1.4 + .9;
        ctx.globalAlpha = rnd() * .7 + .2;
        ctx.fillStyle = rnd() < .15 ? '#ffd9a8' : (rnd() < .3 ? '#b8d4ff' : '#ffffff');
        ctx.beginPath(); ctx.arc(rnd() * w, rnd() * h, r, 0, 6.283); ctx.fill();
      }
    }
    draw();
    addEventListener('resize', function () { clearTimeout(timer); timer = setTimeout(draw, 200); }, { passive: true });
  })();

  /* ============================== map ============================== */
  var map = $('map'), mapScroll = $('mapScroll');
  var M = { W: 1200, L: 64, R: 70, top: 96, laneH: 48, bottom: 30 };
  var ZCOL = ['#4dabf7', '#dee2e6', '#c08552', '#868e96', '#74c0fc', '#9775fa', '#5ee7ff', '#a77bff', '#5ef0a0', '#f783ac', '#ffd43b', '#e599f7', '#ff922b'];
  var maxAll = 0;
  model.snapshots.forEach(function (s) { s.rows.forEach(function (r) { maxAll = Math.max(maxAll, r.ly); }); });
  var scaleMax = Math.max(cfg.goal + 20, Math.ceil((maxAll + 30) / 50) * 50);
  function X(ly) { return M.L + Math.max(0, ly) / scaleMax * (M.W - M.L - M.R); }
  function el(tag, attrs, parent) {
    var n = document.createElementNS(NS, tag);
    for (var k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }
  var ships = {}, secretNodes = [];

  function buildMap() {
    var teams = model.teams, n = Math.max(teams.length, 1);
    var H = M.top + n * M.laneH + M.bottom;
    map.setAttribute('viewBox', '0 0 ' + M.W + ' ' + H);
    map.innerHTML = '';
    var defs = el('defs', {}, map);
    defs.innerHTML =
      '<radialGradient id="g-goal"><stop offset="0" stop-color="#ffcc66" stop-opacity=".8"/><stop offset="1" stop-color="#ff7a1a" stop-opacity="0"/></radialGradient>' +
      '<radialGradient id="g-bh"><stop offset=".35" stop-color="#000"/><stop offset=".7" stop-color="#5b2bbf" stop-opacity=".8"/><stop offset="1" stop-color="#a77bff" stop-opacity="0"/></radialGradient>' +
      '<linearGradient id="g-flame" x1="1" x2="0"><stop offset="0" stop-color="#fff3c4"/><stop offset=".4" stop-color="#ffb547"/><stop offset="1" stop-color="#ff5d2a" stop-opacity="0"/></linearGradient>' +
      teams.map(function (t) {
        return '<linearGradient id="g-trail-' + esc(t.id) + '" x1="0" x2="1"><stop offset="0" stop-color="' + color(t) + '" stop-opacity="0"/><stop offset="1" stop-color="' + color(t) + '" stop-opacity=".55"/></linearGradient>';
      }).join('');

    // 구역
    var zg = el('g', {}, map);
    model.zones.forEach(function (z, i) {
      var x = X(z.d), goal = z.d === cfg.goal, row = i % 2;
      el('line', { x1: x, x2: x, y1: M.top - 8, y2: H - M.bottom + 4, class: 'zline' + (goal ? ' goal' : '') }, zg);
      var g = el('g', { 'data-zone': z.d }, zg);
      var pr = goal ? 13 : (z.d === 0 ? 10 : 7), py = M.top - 22;
      if (goal) el('circle', { cx: x, cy: py, r: 30, fill: 'url(#g-goal)', class: 'goal-glow' }, g);
      if (z.secret) {
        var sg = el('g', {}, g);
        secretNodes.push({ z: z, g: sg, x: x, y: py, row: row });
      } else {
        el('circle', { cx: x, cy: py, r: pr, fill: ZCOL[i % ZCOL.length], opacity: .95 }, g);
        if (z.d === 50 || z.d === 400) el('ellipse', { cx: x, cy: py, rx: pr + 5, ry: 2.5, fill: 'none', stroke: ZCOL[i % ZCOL.length], 'stroke-opacity': .6 }, g);
        label(g, x, row, z.ko, z.en);
      }
      var t = el('text', { x: x, y: H - 10, 'text-anchor': 'middle', class: 'z-d' }, zg);
      t.textContent = z.d;
    });

    // 레인 + 탐사선
    var lg = el('g', {}, map);
    teams.forEach(function (t, i) {
      var y = M.top + i * M.laneH + M.laneH / 2, c = color(t);
      el('line', { x1: M.L, x2: M.W - 20, y1: y, y2: y, class: 'lane' }, lg);
      var ll = el('text', { x: 14, y: y + 4, class: 'lane-label' }, lg);
      ll.textContent = t.no + '팀';
      el('circle', { cx: 8, cy: y, r: 3, fill: c }, lg);

      var trail = el('rect', { x: 0, y: -1.5, width: 1, height: 3, rx: 1.5, fill: 'url(#g-trail-' + t.id + ')', class: 'trail' }, lg);
      trail.style.transition = 'transform 1.1s cubic-bezier(.22,.9,.25,1)';
      trail.style.transform = 'translate(' + M.L + 'px,' + y + 'px) scaleX(0)';

      var g = el('g', { class: 'ship', tabindex: 0, role: 'button', 'data-id': t.id }, lg);
      g.style.transform = 'translate(' + M.L + 'px,' + y + 'px)';
      el('ellipse', { cx: -16, cy: 0, rx: 12, ry: 4.2, fill: 'url(#g-flame)', class: 'flame' }, g);
      var ring = el('circle', { r: 19, fill: 'none', stroke: '#a77bff', 'stroke-width': 1.5, 'stroke-dasharray': '3 4', opacity: 0 }, g);
      var body = el('g', { class: 'body' }, g);
      el('use', { href: '#i-rocket', x: -14, y: -14, width: 28, height: 28, transform: 'rotate(90)', color: c }, body);
      var tag = el('g', {}, g);
      var bg = el('rect', { x: 18, y: -11, width: 70, height: 22, rx: 11, fill: 'rgba(5,6,15,.82)', stroke: c, 'stroke-opacity': .7, class: 'tag-bg' }, tag);
      var tx = el('text', { x: 28, y: 4.5, class: 'team-ly' }, tag);
      ships[t.id] = { g: g, trail: trail, y: y, tag: tag, bg: bg, tx: tx, ring: ring, team: t };
      g.addEventListener('click', function () { openTeam(t.id); });
      g.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openTeam(t.id); } });
    });

    if (!teams.length) {
      var msg = el('text', { x: M.W / 2, y: M.top + M.laneH / 2 + 5, 'text-anchor': 'middle', class: 'lane-label' }, map);
      msg.textContent = '팀 매칭 발표 후 탐사선이 발사대에 배치됩니다 (' + R.fmtDate(R.parseISO(cfg.schedule.matching), true) + ')';
    }
  }

  function label(g, x, row, ko, en) {
    var anchor = x < 90 ? 'start' : (x > M.W - 90 ? 'end' : 'middle');
    var dx = anchor === 'start' ? -10 : (anchor === 'end' ? 10 : 0);
    var y = row ? 46 : 20;
    var a = el('text', { x: x + dx, y: y, 'text-anchor': anchor, class: 'z-ko' }, g); a.textContent = ko;
    var b = el('text', { x: x + dx, y: y + 13, 'text-anchor': anchor, class: 'z-en' }, g); b.textContent = en;
  }

  function drawSecrets(revealed) {
    secretNodes.forEach(function (s) {
      s.g.innerHTML = '';
      if (revealed) {
        el('circle', { cx: s.x, cy: s.y, r: 20, fill: 'url(#g-bh)', class: 'bh-swirl' }, s.g);
        el('ellipse', { cx: s.x, cy: s.y, rx: 16, ry: 5, fill: 'none', stroke: '#c9a8ff', 'stroke-width': 1.2, opacity: .8, class: 'bh-swirl' }, s.g);
        el('circle', { cx: s.x, cy: s.y, r: 6, fill: '#000' }, s.g);
        label(s.g, s.x, s.row, s.z.ko, s.z.en);
      } else {
        el('circle', { cx: s.x, cy: s.y, r: 7, fill: 'none', stroke: '#8f97c2', 'stroke-dasharray': '2 3' }, s.g);
        label(s.g, s.x, s.row, '???', 'UNKNOWN SIGNAL');
      }
    });
  }

  function updateMap(snap, scroll) {
    drawSecrets(snap.revealed);
    var leaderX = M.L;
    snap.rows.forEach(function (r) {
      var s = ships[r.id]; if (!s) return;
      var x = X(r.ly);
      s.g.style.transform = 'translate(' + x + 'px,' + s.y + 'px)';
      s.trail.style.transform = 'translate(' + M.L + 'px,' + s.y + 'px) scaleX(' + Math.max(0, x - M.L) + ')';
      s.g.classList.toggle('trapped', r.bh === 'trapped');
      s.ring.setAttribute('opacity', r.bh === 'trapped' ? 1 : 0);
      s.tx.textContent = s.team.no + '팀 · ' + R.fmtLy(r.ly) + '광년';
      var w = s.tx.textContent.length * 6.6 + 18;
      var flip = x + 24 + w > M.W - 4;
      s.bg.setAttribute('width', w);
      s.bg.setAttribute('x', flip ? -18 - w : 18);
      s.tx.setAttribute('x', flip ? -18 - w + 9 : 27);
      s.g.setAttribute('aria-label', R.teamFull(s.team) + ', ' + R.fmtLy(r.ly) + '광년, ' + r.rank + '위');
      if (r.rank === 1) leaderX = x;
    });
    if (scroll && mapScroll.scrollWidth > mapScroll.clientWidth + 4) {
      var ratio = mapScroll.scrollWidth / M.W;
      mapScroll.scrollTo({ left: Math.max(0, leaderX * ratio - mapScroll.clientWidth * .65), behavior: scroll === 'smooth' ? 'smooth' : 'auto' });
    }
  }

  /* ============================== panels ============================== */
  function renderTicks() {
    var html = '';
    for (var d = 0; d <= cfg.days; d++) {
      var dis = d > model.maxDay;
      html += '<button class="tick" role="tab" data-day="' + d + '" aria-selected="' + (d === day) + '"' + (dis ? ' disabled' : '') + '>' +
        '<b>' + (d === 0 ? '발사' : R.pad2(d)) + '</b>' + R.fmtDate(R.dayDate(cfg, d === 0 ? 0 : d)) + '</button>';
    }
    $('dayTicks').innerHTML = html;
  }

  function renderStats(s) {
    var L = s.leader;
    var items = [
      ['선두 탐사선', L && L.ly > 0 ? esc(R.teamLabel(L.team)) + ' <small>' + R.fmtLy(L.ly) + '광년</small>' : '—'],
      ['종강 행성까지', L ? (L.ly >= cfg.goal ? '도착!' : R.fmtLy(cfg.goal - L.ly) + '<small>광년</small>') : cfg.goal + '<small>광년</small>'],
      [day ? 'DAY ' + R.pad2(day) + ' 전체 이동' : '오늘 전체 이동', '+' + R.fmtLy(Math.max(0, s.dayLy)) + '<small>광년</small>'],
      ['전 팀 누적 이동', R.fmtLy(s.totalLy) + '<small>광년</small>']
    ];
    $('stats').innerHTML = items.map(function (i) { return '<div class="stat"><span>' + i[0] + '</span><b>' + i[1] + '</b></div>'; }).join('');
  }

  function badges(r) {
    var b = [];
    if (r.bh === 'trapped') b.push('<span class="badge void">🕳 블랙홀 갇힘</span>');
    else if (r.bh === 'escaped') b.push('<span class="badge good">블랙홀 탈출</span>');
    else if (r.bh === 'failed') b.push('<span class="badge bad">강제 탈출</span>');
    if (r.entries.some(function (e) { return e.type === 'pvp'; })) b.push('<span class="badge bad">💥 PVP 피격</span>');
    if (r.entries.some(function (e) { return e.type.indexOf('penalty') === 0; })) b.push('<span class="badge bad">⚠ 패널티</span>');
    if (r.ly >= cfg.goal) b.push('<span class="badge goal">🏁 종강 행성</span>');
    return b.join('');
  }

  function renderBoard(s) {
    if (!s.rows.length) {
      $('board').innerHTML = '<li class="empty">팀 매칭 발표(' + R.fmtDate(R.parseISO(cfg.schedule.matching), true) + ') 후 순위가 공개됩니다.' +
        (window.RACE_DEMO ? '' : '<br><a href="?demo">데모 레이스 미리보기 →</a>') + '</li>';
      $('boardMeta').textContent = '';
      return;
    }
    $('boardMeta').textContent = day ? 'DAY ' + R.pad2(day) + ' 활동까지 반영' : '발사 대기';
    $('board').innerHTML = s.rows.map(function (r) {
      var t = r.team, pct = Math.max(0, Math.min(100, r.ly / cfg.goal * 100));
      var rd = r.rankDelta > 0 ? '<span class="up">▲' + r.rankDelta + '</span>' : (r.rankDelta < 0 ? '<span class="down">▼' + (-r.rankDelta) + '</span>' : '');
      var delta = day ? (r.deltaLy >= 0 ? '<span class="up">+' + R.fmtLy(r.deltaLy) + '</span>' : '<span class="down">' + R.fmtLy(r.deltaLy) + '</span>') : '';
      return '<li><button class="row" data-id="' + esc(t.id) + '" style="--c:' + color(t) + '">' +
        '<span class="rank r' + r.rank + '">' + r.rank + '</span>' +
        '<span class="row-main"><span class="row-name"><i class="dot"></i>' + esc(R.teamFull(t)) + ' ' + rd + ' ' + badges(r) + '</span>' +
        '<span class="row-slogan">' + esc(t.slogan || '슬로건 제작 중…') + '</span>' +
        '<span class="bar"><i style="--w:' + pct + '%"></i></span></span>' +
        '<span class="row-num"><b>' + R.fmtLy(r.ly) + '<small>광년</small></b>' +
        '<span>' + r.points.toLocaleString('ko-KR') + '점 ' + delta + '</span></span>' +
        '</button></li>';
    }).join('');
  }

  var ICON = { zone: '🪐', goal: '🏁', bonus: '✨', minus: '💥', blackhole: '🕳️', note: '📡' };
  function renderLog(s) {
    $('logMeta').textContent = day ? R.fmtDate(R.dayDate(cfg, day), true) + ' 기록' : '';
    var items = s.events;
    var html;
    if (!model.teams.length) html = '<li class="empty" style="display:block">탐사선 발사 전입니다.</li>';
    else if (day === 0) html = '<li class="note"><span class="ic">🚀</span><span>모든 탐사선이 지구에서 발사 대기 중. 목적지는 ' + cfg.goal + '광년 너머 종강 행성.</span></li>';
    else if (!items.length) html = '<li class="note"><span class="ic">📡</span><span>고요한 우주… 특이사항 없음</span></li>';
    else html = items.map(function (e) {
      return '<li class="' + e.kind + '"><span class="ic">' + (ICON[e.kind] || '•') + '</span><span>' + esc(e.text) + '</span></li>';
    }).join('');
    $('log').innerHTML = html;
    var btn = document.querySelector('.copy-log');
    if (!btn && model.teams.length) {
      btn = document.createElement('button');
      btn.className = 'btn small copy-log';
      btn.textContent = '📋 항해 일지 복사 (카톡 공유용)';
      btn.addEventListener('click', function () { copy(R.dailyLogText(model, day), '항해 일지를 복사했어요'); });
      $('log').parentNode.appendChild(btn);
    }
    if (btn) btn.hidden = day === 0;
  }

  function render(scroll) {
    var s = model.snapshots[day];
    $('dayLabel').textContent = day === 0 ? 'LAUNCH' : 'DAY ' + R.pad2(day);
    $('dayDate').textContent = day === 0 ? '발사 준비 · ' + R.fmtDate(R.dayDate(cfg, 1), true) + ' 개막' : R.fmtDate(R.dayDate(cfg, day), true) + ' 활동 기준';
    $('prevDay').disabled = day <= 0;
    $('nextDay').disabled = day >= model.maxDay;
    Array.prototype.forEach.call(document.querySelectorAll('.tick'), function (b) { b.setAttribute('aria-selected', +b.dataset.day === day); });
    updateMap(s, scroll);
    renderStats(s); renderBoard(s); renderLog(s);
  }

  function go(d, scroll) {
    d = clampDay(d);
    if (d === day) return;
    day = d;
    var u = new URL(location.href);
    if (day === model.maxDay) u.searchParams.delete('day'); else u.searchParams.set('day', day);
    history.replaceState(null, '', u);
    render(scroll || 'smooth');
    centerTick(true);
  }
  function centerTick(smooth) {
    var t = document.querySelector('.tick[aria-selected="true"]'), box = $('dayTicks');
    if (t && box.scrollWidth > box.clientWidth) box.scrollTo({ left: t.offsetLeft - box.offsetLeft - box.clientWidth / 2 + t.offsetWidth / 2, behavior: smooth ? 'smooth' : 'auto' });
  }

  $('prevDay').addEventListener('click', function () { go(day - 1); });
  $('nextDay').addEventListener('click', function () { go(day + 1); });
  $('dayTicks').addEventListener('click', function (e) { var b = e.target.closest('.tick'); if (b && !b.disabled) go(+b.dataset.day); });
  $('board').addEventListener('click', function (e) { var b = e.target.closest('.row'); if (b) openTeam(b.dataset.id); });
  document.addEventListener('keydown', function (e) {
    if (e.target.closest('input,textarea,select') || $('teamDialog').open) return;
    if (e.key === 'ArrowLeft') go(day - 1); else if (e.key === 'ArrowRight') go(day + 1);
  });

  /* ============================== team dialog ============================== */
  function openTeam(id) {
    var s = model.snapshots[day], r = s.byId[id]; if (!r) return;
    var t = r.team, c = color(t), hist = model.history[id].slice(0, day + 1), cat = r.cats;
    var bhHtml = '';
    if (r.bh === 'trapped') {
      var pct = Math.min(100, r.bhProgress / r.bhNeed * 100);
      bhHtml = '<div class="bh-meter"><b>🚨 BLACK HOLE — 긴급 탈출 미션</b><br>' +
        '탈출 에너지 <b>' + R.fmtLy(r.bhProgress) + ' / ' + R.fmtLy(r.bhNeed) + '광년</b> · 개인·팀 공동 공부만 인정' +
        '<div class="bar" style="margin-top:8px;--c:#a77bff"><i style="--w:' + pct + '%"></i></div>' +
        (r.pendingLy > 0 ? '<p class="note" style="margin-top:8px">탈출 후 반영 대기 중: +' + R.fmtLy(r.pendingLy) + '광년</p>' : '') + '</div>';
    }
    var agg = {}, entries = [];
    r.entries.forEach(function (e) {
      var ty = R.TYPES[e.type], p = R.entryPoints(e);
      if (!ty || !p) return;
      var k = e.type + '|' + (e.type === 'pvp' ? '' : (e.target || ''));
      if (!agg[k]) { agg[k] = { type: e.type, target: e.type === 'pvp' ? '' : e.target, qty: 0, pts: 0, n: 0 }; entries.push(agg[k]); }
      agg[k].qty += +e.qty || 0; agg[k].pts += p; agg[k].n++;
    });
    entries.sort(function (a, b) { return b.pts - a.pts; });
    $('tdBody').innerHTML =
      '<div class="td-head" style="--c:' + c + '"><div class="td-ship"><svg viewBox="0 0 32 32"><use href="#i-rocket"/></svg></div>' +
      '<div><h3 id="tdTitle">' + esc(R.teamFull(t)) + '</h3><p>' + esc(t.slogan || '') + '</p></div>' +
      '<button class="icon-btn td-close" aria-label="닫기">×</button></div>' +
      '<div class="td-stats"><div><span>현재 순위</span><b>' + r.rank + '위</b></div>' +
      '<div><span>이동 거리</span><b>' + R.fmtLy(r.ly) + '</b></div>' +
      '<div><span>누적 포인트</span><b>' + r.points.toLocaleString('ko-KR') + '</b></div></div>' +
      '<p class="muted" style="margin:0">현재 위치: ' + esc(r.zone.ko) + ' 부근 · 종강 행성까지 ' + R.fmtLy(r.remaining) + '광년</p>' +
      bhHtml +
      '<p class="td-sec">일자별 이동 거리</p>' + spark(hist, c) +
      '<p class="td-sec">누적 활동 (DAY ' + R.pad2(day) + '까지)</p>' +
      '<dl class="td-cats">' +
      '<div><dt>개인 공부</dt><dd>' + R.fmtLy(cat.soloH) + '시간</dd></div>' +
      '<div><dt>팀 공동 공부</dt><dd>' + R.fmtLy(cat.teamH) + '시간</dd></div>' +
      '<div><dt>필기본 제출</dt><dd>' + cat.notes + '건</dd></div>' +
      '<div><dt>보너스·이벤트</dt><dd>' + R.fmtPts(cat.bonus) + '점</dd></div>' +
      '<div><dt>PVP 피해</dt><dd>' + R.fmtPts(cat.pvp) + '점</dd></div>' +
      '<div><dt>패널티</dt><dd>' + R.fmtPts(cat.penalty) + '점</dd></div></dl>' +
      (day ? '<p class="td-sec">DAY ' + R.pad2(day) + ' 획득 내역</p>' +
        (entries.length ? '<ul class="td-entries">' + entries.map(function (e) {
          var ty = R.TYPES[e.type], p = e.pts;
          return '<li><span>' + esc(ty.label) + (ty.unit ? ' · ' + R.fmtLy(e.qty) + ty.unit : (e.n > 1 ? ' ×' + e.n : '')) + (e.target ? ' · ' + esc(e.target) : '') + '</span><b class="' + (p < 0 ? 'down' : 'up') + '">' + R.fmtPts(p) + '</b></li>';
        }).join('') + '</ul>' : '<p class="muted">이 날의 인증 기록이 없습니다.</p>') : '');
    var dlg = $('teamDialog');
    dlg.querySelector('.td-close').addEventListener('click', function () { dlg.close(); });
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
  }
  $('teamDialog').addEventListener('click', function (e) { if (e.target === this) this.close(); });

  function spark(vals, c) {
    if (vals.length < 2) return '<p class="muted">아직 기록이 없습니다.</p>';
    var w = 500, h = 90, p = 14, max = Math.max(cfg.goal * .25, Math.max.apply(null, vals)) || 1;
    var min = Math.min(0, Math.min.apply(null, vals));
    var pts = vals.map(function (v, i) { return [p + i / (vals.length - 1) * (w - p * 2), h - 18 - (v - min) / (max - min) * (h - 30)]; });
    var line = pts.map(function (q) { return q[0].toFixed(1) + ',' + q[1].toFixed(1); }).join(' ');
    var area = 'M' + pts[0][0] + ',' + (h - 18) + ' L' + line.replace(/ /g, ' L') + ' L' + pts[pts.length - 1][0] + ',' + (h - 18) + 'Z';
    return '<svg class="spark" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none">' +
      '<path d="' + area + '" fill="' + c + '" opacity=".12"/>' +
      '<polyline points="' + line + '" fill="none" stroke="' + c + '" stroke-width="2.5" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>' +
      pts.map(function (q, i) { return '<text x="' + q[0] + '" y="' + (h - 4) + '" text-anchor="middle">' + (i === 0 ? '발사' : i) + '</text>'; }).join('') +
      '</svg>';
  }

  /* ============================== clock (KST) ============================== */
  var KST = 9 * 3600e3;
  function kstMs(iso, h, m, s) { var p = iso.split('-').map(Number); return Date.UTC(p[0], p[1] - 1, p[2], h || 0, m || 0, s || 0) - KST; }
  function isoAdd(iso, n) { var d = R.parseISO(iso); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function hms(ms) {
    ms = Math.max(0, ms); var s = Math.floor(ms / 1000), d = Math.floor(s / 86400);
    var str = [Math.floor(s % 86400 / 3600), Math.floor(s % 3600 / 60), s % 60].map(function (v) { return (v < 10 ? '0' : '') + v; }).join(':');
    return d ? d + '일 ' + str : str;
  }
  var sch = cfg.schedule, endIso = isoAdd(cfg.startDate, cfg.days - 1);
  function tickClock() {
    var now = Date.now(), title, target, sub = '', label = 'MISSION CLOCK';
    if (now < kstMs(sch.recruitStart)) { title = '참가자 모집 시작까지'; target = kstMs(sch.recruitStart); }
    else if (now < kstMs(sch.matching)) { label = 'RECRUITING'; title = '참가 신청 마감까지'; target = kstMs(sch.recruitEnd, 23, 59, 59); sub = '모집 ' + R.fmtDate(R.parseISO(sch.recruitStart)) + '–' + R.fmtDate(R.parseISO(sch.recruitEnd)) + ' · 학생회 인스타 DM으로 개인 신청'; }
    else if (now < kstMs(cfg.startDate)) { label = 'COUNTDOWN'; title = '탐사선 발사까지'; target = kstMs(cfg.startDate); sub = '팀 매칭 발표 · 오픈채팅방 규칙 안내'; }
    else if (now < kstMs(endIso, 23, 59, 59)) {
      var dn = Math.floor((now + KST - Date.parse(cfg.startDate + 'T00:00:00Z')) / 86400e3) + 1;
      var todayIso = isoAdd(cfg.startDate, dn - 1);
      label = 'DAY ' + R.pad2(dn) + ' IN FLIGHT'; title = '오늘 인증 마감까지'; target = kstMs(todayIso, 23, 59, 59);
      var noon = kstMs(todayIso, 12);
      sub = (now < noon && dn > 1) ? '오늘 12:00 탐사 현황 공개 (' + hms(noon - now).slice(0, 5) + ' 남음)' : (dn < cfg.days ? '다음 탐사 현황 공개: 내일 12:00' : '오늘이 마지막 탐사일입니다!');
    }
    else if (now < kstMs(sch.results)) { label = 'FINAL REVIEW'; title = '최종 결과 발표까지'; target = kstMs(sch.results); sub = '최종 점수 검수 및 필기본 심사 중'; }
    else { label = 'MISSION COMPLETE'; title = '탐사 종료'; target = now; sub = '모든 선원 여러분, 수고하셨습니다. 종강을 축하합니다!'; }
    $('clockLabel').textContent = label; $('clockTitle').textContent = title;
    $('clockTime').textContent = target > now ? hms(target - now) : 'GOOD LUCK';
    $('clockSub').textContent = sub;
    return { recruiting: now >= kstMs(sch.recruitStart) && now < kstMs(sch.matching) };
  }
  var clockState = tickClock();
  var clockTimer = setInterval(tickClock, 1000);
  document.addEventListener('visibilitychange', function () {
    clearInterval(clockTimer);
    if (!document.hidden) { tickClock(); clockTimer = setInterval(tickClock, 1000); }
  });

  /* ============================== static content ============================== */
  var APPLY_TPL = '[SPACE RACE 탑승 신청]\n\n이름:\n학번:\n학년 / 분반:\n지원 구분: 멘토(2학년) / 멘티(1학년)\n학습 희망 전공 과목:\n자신 있는 전공 과목 (멘토):\n공동 학습 가능 시간:\n카카오톡 오픈채팅 참여 가능 여부:';
  (function cta() {
    var h = '', ig = String(cfg.links.instagram || '').replace(/^@/, '').replace(/^https?:\/\/(www\.)?instagram\.com\//, '').replace(/\/.*$/, '').trim();
    if (clockState.recruiting) {
      h += ig ? '<a class="btn primary" href="https://ig.me/m/' + encodeURIComponent(ig) + '" target="_blank" rel="noopener">📩 인스타 DM으로 탑승 신청</a>'
              : '<a class="btn primary" href="#apply">📩 탑승 신청 방법</a>';
    }
    h += '<a class="btn' + (h ? '' : ' primary') + '" href="#race">탐사 현황 보기</a>';
    h += '<a class="btn" href="#rules">규칙 확인</a>';
    $('heroCta').innerHTML = h;
    if (clockState.recruiting) {
      var box = document.createElement('div');
      box.className = 'apply-box'; box.id = 'apply';
      box.innerHTML = '<p class="apply-title">🚀 탑승 신청 · ' + R.fmtDate(R.parseISO(sch.recruitStart)) + '–' + R.fmtDate(R.parseISO(sch.recruitEnd)) + '</p>' +
        '<p>학생회 인스타그램' + (ig ? ' <a href="https://instagram.com/' + esc(ig) + '" target="_blank" rel="noopener">@' + esc(ig) + '</a>' : '') +
        ' <b>DM</b>으로 아래 양식을 보내주세요. 개인 단위로 신청하면 학생회가 멘토 1명 · 멘티 2명으로 팀을 매칭합니다.</p>' +
        '<pre>' + esc(APPLY_TPL) + '</pre><button class="btn small" type="button" id="copyApply">신청 양식 복사</button>';
      $('heroCta').parentNode.appendChild(box);
      $('copyApply').addEventListener('click', function () { copy(APPLY_TPL, '신청 양식을 복사했어요. 인스타 DM에 붙여넣으세요!'); });
    }
    if (cfg.links.openChat) $('openChat').innerHTML = '<a class="btn primary" href="' + esc(cfg.links.openChat) + '" target="_blank" rel="noopener">💬 공식 오픈채팅방 입장</a>';
  })();

  (function zones() {
    var revealed = model.snapshots.length && model.snapshots[model.maxDay].revealed;
    $('zoneList').innerHTML = model.zones.map(function (z) {
      var hide = z.secret && !revealed;
      return '<li class="' + (hide ? 'secret' : '') + '"><b>' + z.d + '광년</b><span>' + (hide ? '??? 미확인 신호' : esc(z.ko)) +
        '<small>' + (hide ? 'UNKNOWN' : esc(z.en)) + '</small></span></li>';
    }).join('');
  })();

  (function templates() {
    var T = [
      ['개인 공부 인증', '[개인 공부 인증]\n\n팀명:\n이름:\n공부 과목:\n시작 시간:\n종료 시간:\n순공부 시간:\n획득 포인트:\n\n타임스탬프 사진 3장 첨부'],
      ['팀 공동 공부 인증', '[팀 공동 공부 인증]\n\n팀명:\n참여 팀원:\n공부 과목:\n시작 시간:\n종료 시간:\n순공부 시간:\n획득 포인트:\n\n타임스탬프 사진 3장 첨부'],
      ['전공 필기본 인증', '[전공 필기본 인증]\n\n팀명:\n작성자:\n과목:\n학습 주제:\n획득 포인트: +20점\n\n직접 작성한 필기본 사진 또는 PDF 첨부'],
      ['팀 보너스 미션 인증', '[팀 보너스 미션 인증]\n\n팀명:\n미션명:\n참여 팀원:\n획득 포인트:\n\n관련 인증 사진 첨부']
    ];
    $('templates').innerHTML = T.map(function (t, i) {
      return '<div class="tpl"><h4>' + t[0] + '</h4><pre>' + esc(t[1]) + '</pre><button class="btn small" data-tpl="' + i + '">양식 복사</button></div>';
    }).join('');
    $('templates').addEventListener('click', function (e) {
      var b = e.target.closest('[data-tpl]'); if (b) copy(T[+b.dataset.tpl][1], '인증 양식을 복사했어요. 오픈채팅방에 붙여넣으세요!');
    });
  })();

  (function timeline() {
    var items = [
      [sch.recruitStart, sch.recruitEnd, '참가자 모집 및 홍보'],
      [sch.matching, sch.matching, '멘토·멘티 팀 매칭 발표 · 오픈채팅방 개설'],
      [cfg.startDate, cfg.startDate, '우주 탐사 레이스 개막'],
      [cfg.startDate, endIso, '학습 인증 및 팀 미션 · 매일 정오 탐사 현황 공개'],
      [endIso, endIso, '23:59 최종 활동 인증 마감'],
      [sch.finalReview, isoAdd(sch.finalReview, 1), '최종 점수 검수 및 필기본 심사'],
      [sch.results, sch.results, '최종 순위 발표 및 상금 지급']
    ];
    var today = new Date(Date.now() + KST).toISOString().slice(0, 10);
    $('timeline').innerHTML = items.map(function (it) {
      var st = today > it[1] ? 'done' : (today >= it[0] ? 'now' : '');
      var d = R.fmtDate(R.parseISO(it[0])) + (it[1] !== it[0] ? ' – ' + R.fmtDate(R.parseISO(it[1])) : '');
      return '<li class="' + st + '"><b>' + d + '</b>' + it[2] + '</li>';
    }).join('');
  })();

  if (model.data.updatedAt) {
    var u = new Date(model.data.updatedAt);
    $('updatedAt').textContent = '최종 갱신 ' + u.toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  /* nav highlight */
  if ('IntersectionObserver' in window) {
    var links = {};
    Array.prototype.forEach.call(document.querySelectorAll('.nav a'), function (a) { links[a.getAttribute('href').slice(1)] = a; });
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        if (e.isIntersecting && links[e.target.id]) {
          for (var k in links) links[k].classList.remove('on');
          links[e.target.id].classList.add('on');
        }
      });
    }, { rootMargin: '-45% 0px -50% 0px' });
    Object.keys(links).forEach(function (id) { var s = $(id); if (s) io.observe(s); });
  }

  /* copy helper (카카오톡 인앱 브라우저 대비 fallback) */
  var toastTimer;
  function toast(msg) {
    var t = $('toast'); t.textContent = msg; t.classList.add('on');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.remove('on'); }, 2200);
  }
  function copy(text, msg) {
    function fallback() {
      var ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0'; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); toast(msg); } catch (e) { toast('복사에 실패했어요. 길게 눌러 직접 복사해 주세요.'); }
      document.body.removeChild(ta);
    }
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(function () { toast(msg); }, fallback);
    else fallback();
  }

  /* boot */
  buildMap();
  renderTicks();
  // 첫 진입 시 발사 위치에서 현재 위치로 날아가는 연출
  var target = day; day = 0;
  render(false);
  day = target;
  requestAnimationFrame(function () { requestAnimationFrame(function () { render('auto'); centerTick(false); }); });
})();
