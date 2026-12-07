/* OUTLIER SPACE RACE — public page */
(function () {
  'use strict';
  var R = window.Race;
  var model = R.compute(window.RACE_DATA || {});
  var cfg = model.config, sch = cfg.schedule;
  var NS = 'http://www.w3.org/2000/svg';
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  var each = function (list, fn) { Array.prototype.forEach.call(list, fn); };

  function color(t) { return t.color || R.shipOf(t).color; }
  function shipImg(t, cls) { var sh = R.shipOf(t); return '<img class="' + (cls || 'ship-ic') + '" src="assets/ships/' + sh.id + '.webp" alt="' + esc(sh.name) + '" loading="lazy" decoding="async">'; }

  var params = new URLSearchParams(location.search);
  var day = clampDay(params.has('day') ? +params.get('day') : model.maxDay);
  function clampDay(d) { return Math.max(0, Math.min(isNaN(d) ? model.maxDay : d, model.maxDay)); }
  var hasTeams = model.teams.length > 0;

  if (window.RACE_DEMO) $('demoBanner').hidden = false;
  if (window.RACE_PREVIEW) { $('demoBanner').hidden = false; $('demoText').textContent = '👀 미리보기 — 운영 도구 작업본(아직 게시 전)으로 보는 중입니다.'; }

  /* ============================== stars ============================== */
  (function stars() {
    var c = $('stars'), ctx = c.getContext('2d'), timer, lastW = 0;
    function draw() {
      var dpr = Math.min(window.devicePixelRatio || 1, 2), w = innerWidth, h = innerHeight;
      lastW = w;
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
    // 모바일에서 주소창이 접힐 때(높이만 변함)는 다시 그리지 않는다
    addEventListener('resize', function () { if (innerWidth === lastW) return; clearTimeout(timer); timer = setTimeout(draw, 200); }, { passive: true });
  })();

  /* ============================== map ==============================
   * 화면 폭에 맞춰 직접 그린다 (1 SVG 단위 = 1 CSS px).
   *  - 넓은 화면: 모든 구역 이름 표시
   *  - 좁은 화면: 가로 스크롤 없이 전체 항로가 한눈에 들어오는 축약형
   */
  var mapEl = $('map'), mapBox = $('mapBox');
  var maxAll = 0;
  model.snapshots.forEach(function (s) { s.rows.forEach(function (r) { maxAll = Math.max(maxAll, r.ly); }); });
  var scaleMax = Math.max(cfg.goal, Math.ceil(maxAll / 50) * 50);
  var M = null, builtOnce = false, ships = {}, secretNodes = [], secretState = null;
  var introPending = false;   // 지도가 화면에 들어올 때 지구에서 현재 위치까지 날아가는 연출

  /* 지도는 모든 화면에서 가로형: 왼쪽 지구 → 오른쪽 종강 행성, 팀마다 가로 레인.
   *  모바일(700px 미만)은 넓게 그린 지도를 옆으로 밀어서 넘겨 본다 (setupPan).
   *  아래 세로형 코드는 예전 모바일 지도로, 지금은 쓰지 않는다:
   *  - 세로형(모바일, 700px 미만): 아래 지구 → 위 종강 행성. 행성마다 한 줄씩 이름과 거리를 표시하고,
   *    팀마다 세로 기둥을 하나씩 줘서 우주선끼리 겹치지 않게 한다 (우주선 그림은 돌리지 않는다) */
  function layout() {
    var box = Math.max(280, Math.round(mapBox.clientWidth || 0)), n = Math.max(model.teams.length, 1);
    // 모바일(700px 미만)도 데스크톱과 같은 가로형 지도를 넓게 그리고, 옆으로 밀어서(스와이프) 넘겨 본다
    var pan = box < 700, w = pan ? Math.round(Math.max(940, Math.min(1200, box * 2.6))) : box;
    if (w >= 700) {
      // 가로형: 행성 크기는 구역 사이 간격에 비례 (좁은 태블릿에서 서로 겹치지 않게)
      // 왼쪽 여백(L)은 출발선(0광년)에 선 탐사선 뒤로 엔진 불꽃이 보일 만큼 둔다
      var big = w >= 900, L = big ? 52 : 46, Rr = 48, gap = (w - L - Rr) / (scaleMax / 25);
      var pl = Math.max(24, Math.min(44, gap * .6)), zz = Math.round(pl * .24);
      return { vertical: false, pan: pan, box: box, W: w, L: L, R: Rr, bottom: 32, pl: pl, zz: zz, wideK: gap >= 80 ? 1.5 : 1.3,
        py0: 46 + zz + pl * .725,                                   // 이름 두 줄 아래, 지그재그 행성의 기준선
        top: Math.round(46 + 2 * zz + pl * 1.45 + 12),              // 레인이 시작되는 높이
        laneH: n > 7 ? 50 : (big ? 60 : 54), sw: big ? 66 : 56, sh: big ? 40 : 34 };
    }
    // 세로형: 화면이 넉넉하면(큰 폰·작은 태블릿) 행성과 글자를 조금 키운다
    var roomy = w >= 520, steps = scaleMax / 25, step = roomy ? 52 : 46;
    var laneL = Math.min(roomy ? 200 : 150, Math.round(w * (n > 6 ? .36 : .4))), laneR = w - 8, laneW = (laneR - laneL) / n;
    // 우주선은 돌리지 않고 원래 그림 방향(정방향) 그대로. 기둥 폭에 맞추되, 팀이 많으면 이웃과 살짝 겹치는 것을 허용해 너무 작아지지 않게
    var sw = Math.max(26, Math.min(roomy ? 60 : 50, laneW * (laneW < 40 ? 1.25 : .95)));
    return { vertical: true, roomy: roomy, W: w, top: roomy ? 58 : 52, bottom: 40, len: steps * step, step: step,
      planetX: roomy ? 32 : 24, pl: roomy ? 36 : 28, labelX: roomy ? 62 : 46, laneL: laneL, laneR: laneR, laneW: laneW, sw: sw, sh: sw * .62,
      crowded: laneW < 40 };   // 팀이 많아 기둥이 좁을 때: 숫자 엇갈림 + 팀 번호만
  }
  function X(ly) { return M.L + Math.max(0, Math.min(ly, scaleMax)) / scaleMax * (M.W - M.L - M.R); }
  function Y(ly) { return M.top + M.len - Math.max(0, Math.min(ly, scaleMax)) / scaleMax * M.len; }
  function el(tag, attrs, parent) {
    var n = document.createElementNS(NS, tag);
    for (var k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }
  function zlabel(g, x, i, text, anchor) {
    var y = i % 2 ? 36 : 17;
    var dx = anchor === 'start' ? -8 : (anchor === 'end' ? 8 : 0);
    el('text', { x: x + dx, y: y, 'text-anchor': anchor, class: 'z-ko' }, g).textContent = text;
  }
  function vlabel(g, y, z, name) {   // 세로형: 행성 오른쪽에 이름 + 거리
    el('text', { x: M.labelX, y: y - 1, class: 'z-ko' }, g).textContent = name;
    el('text', { x: M.labelX, y: y + (M.roomy ? 15 : 13), class: 'z-d' }, g).textContent = z.d + '광년';
  }

  function planetImg(g, z, x, y, scale) {
    var goal = z.d === cfg.goal;
    var h = M.pl * (goal ? 1.45 : 1) * (scale || 1), w = h * (z.wide ? (M.vertical ? 1.35 : M.wideK) : 1);
    return el('image', { href: 'assets/planets/' + z.img + '.webp', x: x - w / 2, y: y - h / 2, width: w, height: h, preserveAspectRatio: 'xMidYMid meet' }, g);
  }

  function buildMap(snap) {
    M = layout();
    var teams = model.teams, n = Math.max(teams.length, 1), V = M.vertical;
    var H = V ? M.top + M.len + M.bottom : M.top + n * M.laneH + M.bottom;
    mapEl.setAttribute('viewBox', '0 0 ' + M.W + ' ' + H);
    mapEl.style.width = M.pan ? M.W + 'px' : '';
    setupPan();
    mapEl.classList.toggle('vertical', V);
    mapEl.classList.toggle('roomy', !!M.roomy);
    mapEl.innerHTML = ''; ships = {}; secretNodes = []; secretState = null;
    var defs = el('defs', {}, mapEl);
    defs.innerHTML =
      '<radialGradient id="g-goal"><stop offset="0" stop-color="#ffcc66" stop-opacity=".7"/><stop offset="1" stop-color="#ff7a1a" stop-opacity="0"/></radialGradient>' +
      '<linearGradient id="g-flame" x1="1" x2="0"><stop offset="0" stop-color="#fffbe6"/><stop offset=".4" stop-color="#ffd166"/><stop offset=".72" stop-color="#ff8a3d" stop-opacity=".85"/><stop offset="1" stop-color="#ff4d2a" stop-opacity="0"/></linearGradient>' +
      teams.map(function (t) {
        var dir = V ? 'x1="0" y1="1" x2="0" y2="0"' : 'x1="0" x2="1"';
        return '<linearGradient id="g-trail-' + esc(t.id) + '" ' + dir + '><stop offset="0" stop-color="' + color(t) + '" stop-opacity="0"/><stop offset="1" stop-color="' + color(t) + '" stop-opacity=".6"/></linearGradient>';
      }).join('');

    // 구역 (행성 이미지)
    var zg = el('g', {}, mapEl), lastI = model.zones.length - 1, py0 = M.py0;
    model.zones.forEach(function (z, i) {
      var goal = z.d === cfg.goal, x, y;
      if (V) {
        x = M.planetX; y = Y(z.d);
        el('line', { x1: M.laneL - 6, x2: M.laneR, y1: y, y2: y, class: 'zline' + (goal ? ' goal' : '') }, zg);
      } else {
        x = X(z.d); y = goal ? py0 : py0 + (i % 2 ? M.zz : -M.zz);
        el('line', { x1: x, x2: x, y1: M.top - 4, y2: H - M.bottom + 4, class: 'zline' + (goal ? ' goal' : '') }, zg);
        el('text', { x: x, y: H - 10, 'text-anchor': 'middle', class: 'z-d' }, zg).textContent = z.d;
      }
      var g = el('g', { class: 'planet' }, zg);
      if (goal) el('circle', { cx: x, cy: y, r: M.pl * 1.25, fill: 'url(#g-goal)', class: 'goal-glow' }, g);
      if (z.secret) { secretNodes.push({ z: z, g: g, x: x, y: y, i: i }); return; }
      planetImg(g, z, x, y);
      el('title', {}, g).textContent = z.ko + ' · ' + z.d + '광년';
      if (V) vlabel(g, y, z, z.ko);
      else zlabel(g, x, i, z.ko, i === 0 ? 'start' : (i === lastI ? 'end' : 'middle'));
    });

    // 레인 + 탐사선 (팀이 고른 우주선 이미지)
    var lg = el('g', {}, mapEl);
    teams.forEach(function (t, i) {
      var c = color(t), sh = R.shipOf(t), lane;
      if (V) {
        lane = M.laneL + M.laneW * (i + .5);
        el('line', { x1: lane, x2: lane, y1: M.top - 10, y2: Y(0), class: 'lane' }, lg);
        if (M.crowded) {
          el('circle', { cx: lane, cy: H - 19, r: 9, fill: 'rgba(5,6,15,.9)', stroke: c, 'stroke-width': 1.5 }, lg);
          el('text', { x: lane, y: H - 15, 'text-anchor': 'middle', class: 'lane-no small', fill: c }, lg).textContent = t.no;
        } else el('text', { x: lane, y: H - 14, 'text-anchor': 'middle', class: 'lane-no', fill: c }, lg).textContent = t.no + '팀';
      } else {
        lane = M.top + i * M.laneH + M.laneH / 2;
        el('line', { x1: M.L, x2: M.W - M.R, y1: lane, y2: lane, class: 'lane' }, lg);
      }
      var trail = el('rect', V ? { x: -1.5, y: -1, width: 3, height: 1, rx: 1.5, class: 'trail', fill: 'url(#g-trail-' + t.id + ')' }
                               : { x: 0, y: -1.5, width: 1, height: 3, rx: 1.5, class: 'trail', fill: 'url(#g-trail-' + t.id + ')' }, lg);
      var g = el('g', { class: 'ship', tabindex: 0, role: 'button' }, lg);
      var ring = el('ellipse', { rx: M.sw * .6, ry: M.sh * .75 }, g);
      ring.setAttribute('fill', 'none'); ring.setAttribute('stroke', '#a77bff'); ring.setAttribute('stroke-width', 1.5);
      ring.setAttribute('stroke-dasharray', '3 4'); ring.setAttribute('opacity', 0);
      var body = el('g', { class: 'body' }, g);
      body.style.animationDelay = (-i * .7) + 's';
      var fit = null;
      if (!V) {   // 엔진 불꽃: 탐사선 뒤(왼쪽)로 뻗는 물방울 모양. 팀원이 지금 공부 중일 때만 보인다 (.ship.thrust)
        // 뿌리는 탐사선 그림 아래에 숨기고(그림마다 꽁무니 모양이 달라서), 밝은 부분이 꽁무니 밖으로 나오게 길게 그린다
        var fx = -M.sw * .3, fl = M.sw * .8, fh = M.sh * .3;   // 머리는 둥글게(그림 틈으로 잘린 면이 보이지 않게), 꼬리는 뾰족하게
        fit = el('g', {}, body);   // 출발선 근처에서는 길이를 줄인다 (updateMap)
        el('path', { class: 'flame', fill: 'url(#g-flame)',
          d: 'M' + fx + ',0 C' + fx + ',' + (-fh * 1.25) + ' ' + (fx - fl * .5) + ',' + (-fh * .8) + ' ' + (fx - fl) + ',0 C' + (fx - fl * .5) + ',' + (fh * .8) + ' ' + fx + ',' + (fh * 1.25) + ' ' + fx + ',0 Z' }, fit);
      }
      el('image', { href: 'assets/ships/' + sh.id + '.webp', x: -M.sw / 2, y: -M.sh / 2, width: M.sw, height: M.sh, preserveAspectRatio: 'xMidYMid meet' }, body);
      var bg = el('rect', { x: 0, y: -11, width: 70, height: 22, rx: 11, fill: 'rgba(5,6,15,.86)', stroke: c, 'stroke-opacity': .8, class: 'tag-bg' }, g);
      var tx = el('text', { x: 0, y: 4.3, class: 'team-ly', 'text-anchor': V ? 'middle' : 'start' }, g);
      ships[t.id] = { g: g, trail: trail, lane: lane, bg: bg, tx: tx, ring: ring, fit: fit, team: t, idx: i };
      g.addEventListener('click', function () { openTeam(t.id); });
      g.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openTeam(t.id); } });
    });

    if (!teams.length) {
      var mx = V ? (M.laneL + M.laneR) / 2 : (M.pan ? M.box / 2 : M.W / 2), my = V ? M.top + M.len / 2 : M.top + M.laneH / 2 + 5;
      el('text', { x: mx, y: my, 'text-anchor': 'middle', class: 'map-msg' }, mapEl).textContent = '탐사선 발사 대기 중';
    }
    updateMap(snap);
    if (M.pan) mapCard.style.setProperty('--map-h', mapBox.offsetHeight + 'px');
  }

  function drawSecrets(revealed) {
    secretNodes.forEach(function (s) {
      while (s.g.firstChild) s.g.removeChild(s.g.firstChild);
      if (revealed) {
        planetImg(s.g, s.z, s.x, s.y, 1.15).setAttribute('class', 'bh-pulse');
        el('title', {}, s.g).textContent = s.z.ko + ' · ' + s.z.d + '광년';
        if (M.vertical) vlabel(s.g, s.y, s.z, s.z.ko); else zlabel(s.g, s.x, s.i, s.z.ko, 'middle');
      } else {
        el('circle', { cx: s.x, cy: s.y, r: M.pl * .32, fill: 'none', stroke: '#8f97c2', 'stroke-dasharray': '2 3' }, s.g);
        el('text', { x: s.x, y: s.y + 4, 'text-anchor': 'middle', class: 'z-q' }, s.g).textContent = '?';
        if (M.vertical) vlabel(s.g, s.y, s.z, '???'); else zlabel(s.g, s.x, s.i, '???', 'middle');
      }
    });
  }

  /* 모바일 스와이프 지도: 화면 폭만큼씩 페이지로 넘기고, 아래 점으로 위치를 보여준다 */
  var mapCard = mapBox.parentNode, pager = $('mapPager'), pages = [], panTimer = 0, panTouched = false;
  // "옆으로 밀어서" 안내: 지도 아래 점 줄 자리에 띄우고, 그 줄이 화면에 들어온 뒤 6초쯤 지나면 점으로 바꾼다.
  // 한 번이라도 밀어 본 기기에서는 다시 띄우지 않는다
  var HINT_KEY = 'hakjeom:map-swiped', hintTimer = 0, hintIO = null, hintShown = false, panSeen = false;
  try { panSeen = localStorage.getItem(HINT_KEY) === '1'; } catch (_) {}
  function hintOff() { clearTimeout(hintTimer); if (hintIO) { hintIO.disconnect(); hintIO = null; } mapCard.classList.remove('hinting', 'nudge'); }
  function hintOn() {
    hintShown = true;
    mapCard.classList.add('hinting');
    function start() { mapCard.classList.add('nudge'); hintTimer = setTimeout(hintOff, 6500); }
    if (!('IntersectionObserver' in window)) { start(); return; }
    hintIO = new IntersectionObserver(function (es) {   // 아래 고정 메뉴에 가리지 않는 높이까지 올라왔을 때부터 센다
      if (es[0].isIntersecting) { hintIO.disconnect(); hintIO = null; start(); }
    }, { threshold: 1, rootMargin: '0px 0px -64px 0px' });
    hintIO.observe(pager);
  }
  function setupPan() {
    mapBox.classList.toggle('pan', !!M.pan);
    mapCard.classList.toggle('pan', !!M.pan);
    var old = mapBox.querySelector('.snap-rail'); if (old) old.remove();
    pages = [];
    pager.hidden = !M.pan;
    if (!M.pan) { pager.innerHTML = ''; hintOff(); return; }
    if (!panSeen && !hintShown) hintOn();
    // 한 번에 화면의 70%쯤 넘어가도록 페이지를 촘촘히 (앞뒤 페이지가 조금씩 겹쳐 흐름이 끊기지 않게)
    var span = M.W - M.box, cnt = Math.max(2, Math.ceil(span / (M.box * .7)) + 1);
    for (var i = 0; i < cnt; i++) pages.push(Math.round(span * i / (cnt - 1)));
    var rail = document.createElement('div');
    rail.className = 'snap-rail'; rail.setAttribute('aria-hidden', 'true'); rail.style.width = M.W + 'px';
    rail.innerHTML = pages.map(function (x) { return '<i style="left:' + x + 'px"></i>'; }).join('');
    mapBox.appendChild(rail);
    pager.innerHTML = '<span class="pg-end">🌍 지구</span><span class="pg-dots">' + pages.map(function (x, i) {
      return '<button type="button" data-pg="' + i + '" aria-label="지도 ' + (i + 1) + '/' + cnt + ' 구간 보기"></button>';
    }).join('') + '</span><span class="pg-end">종강 행성 🪐</span>';
    syncPager();
  }
  function pageAt() {
    var x = mapBox.scrollLeft, best = 0;
    pages.forEach(function (p, i) { if (Math.abs(p - x) < Math.abs(pages[best] - x)) best = i; });
    return best;
  }
  function syncPager() {
    if (!M || !M.pan) return;
    var cur = pageAt(), x = mapBox.scrollLeft;
    each(pager.querySelectorAll('[data-pg]'), function (b, i) { b.setAttribute('aria-current', i === cur); });
    mapCard.classList.toggle('more-l', x > 4);
    mapCard.classList.toggle('more-r', x < M.W - M.box - 4);
  }
  function panTo(i, smooth) {
    if (!M || !M.pan || !pages.length) return;
    i = Math.max(0, Math.min(pages.length - 1, i));
    mapBox.scrollTo({ left: pages[i], behavior: smooth ? 'smooth' : 'auto' });
  }
  function panToLy(ly, smooth) {   // 해당 거리가 보이는 페이지로 (선두 탐사선 따라가기)
    if (!M || !M.pan || !pages.length) return;
    // 선두 탐사선과 오른쪽 꼬리표까지 보이는 첫 페이지 (뒤따르는 팀도 최대한 함께 보이게)
    var want = X(ly) + 150 - M.box, best = pages.length - 1;
    for (var i = 0; i < pages.length; i++) if (pages[i] >= want) { best = i; break; }
    panTo(best, smooth);
  }
  mapBox.addEventListener('scroll', function () {
    cancelAnimationFrame(panTimer); panTimer = requestAnimationFrame(syncPager);
    if (panTouched && !panSeen) { panSeen = true; try { localStorage.setItem(HINT_KEY, '1'); } catch (_) {} }   // 직접 밀어 봤다
  }, { passive: true });
  ['touchstart', 'pointerdown', 'wheel'].forEach(function (ev) {   // 직접 만져 보면 안내 문구를 숨긴다
    mapBox.addEventListener(ev, function () { if (!panTouched) { panTouched = true; hintOff(); } }, { passive: true });
  });
  pager.addEventListener('click', function (e) { var b = e.target.closest('[data-pg]'); if (b) panTo(+b.dataset.pg, true); });

  function updateMap(snap, keepPan) {   // keepPan: 실시간 갱신 — 보고 있는 지도 위치를 옮기지 않는다
    if (M.pan && !keepPan) panToLy(snap.rows.reduce(function (m, r) { return Math.max(m, r.ly); }, 0), snap !== model.snapshots[0] && builtOnce);
    builtOnce = true;
    var lv = snap === model.snapshots[model.maxDay] ? liveView() : null;
    if (secretState !== snap.revealed) { drawSecrets(snap.revealed); secretState = snap.revealed; }
    var list = [], V = M.vertical;
    // 1) 위치·텍스트를 먼저 모두 적용하고 2) 그다음에 글자 폭을 잰다 (중간에 레이아웃이 계산되면 애니메이션이 튄다)
    snap.rows.forEach(function (r) {
      var s = ships[r.id]; if (!s) return;
      var trapped = r.bh === 'trapped', on = lv && !trapped ? liveOn(r.id) : 0, ex = lv && !trapped ? liveLy(r.id) : 0;   // 블랙홀에 갇힌 팀은 그 자리
      var x = V ? s.lane : X(r.ly + ex), y = V ? Y(r.ly) : s.lane;
      s.g.style.transform = 'translate(' + x + 'px,' + y + 'px)';
      s.trail.style.transform = V ? 'translate(' + x + 'px,' + Y(0) + 'px) scaleY(' + Math.max(0, Y(0) - y) + ')'
                                  : 'translate(' + M.L + 'px,' + y + 'px) scaleX(' + Math.max(0, x - M.L) + ')';
      s.g.classList.toggle('trapped', trapped);
      s.g.classList.toggle('thrust', on > 0);
      if (s.fit) {   // 불꽃이 지도 왼쪽 끝에서 잘리지 않게, 출발선 근처에서는 남은 자리만큼만 길게 (가장 길어지는 순간 = 1.12배 기준)
        var fx = -M.sw * .3, fk = Math.max(.3, (x + fx - 2) / (M.sw * .8 * 1.12));
        if (fk < 1) s.fit.setAttribute('transform', 'translate(' + fx + ') scale(' + fk.toFixed(3) + ',1) translate(' + (-fx) + ')');
        else s.fit.removeAttribute('transform');
      }
      s.ring.setAttribute('opacity', trapped ? 1 : 0);
      s.tx.textContent = V ? Math.round(r.ly) : s.team.no + '팀 · ' + R.fmtLy(r.ly) + (ex >= .05 ? ' +' + R.fmtLy(ex) : '') + '광년';
      s.g.setAttribute('aria-label', R.teamFull(s.team) + ' (' + R.shipOf(s.team).name + '), ' + R.fmtLy(r.ly) + '광년, ' + r.rank + '위' +
        (ex >= .05 ? ', 검사 전 예상 +' + R.fmtLy(ex) + '광년' : '') + (on ? ', 지금 ' + on + '명 공부 중' : '') + '. 눌러서 상세 보기');
      list.push({ s: s, x: x, y: y });
    });
    // 글자 폭 측정
    list.forEach(function (o) {
      var tw = 0;
      try { tw = o.s.tx.getComputedTextLength(); } catch (e) { /* 숨겨진 상태 */ }
      o.tw = tw || o.s.tx.textContent.length * 7;
    });
    if (!V) {
      list.forEach(function (o) {
        var s = o.s, w2 = o.tw + 20, off = M.sw / 2 + 2;
        var left = (o.x + off + w2 > M.W - 4) ? -off - w2 : off;   // 오른쪽 끝에서는 꼬리표를 왼쪽으로
        s.bg.setAttribute('width', w2); s.bg.setAttribute('x', left);
        s.tx.setAttribute('x', left + 10);
      });
      return;
    }
    // 세로형: 거리 숫자는 우주선 위가 기본. 다른 우주선이나 이미 놓인 숫자와 겹치면 아래로 피한다
    var H18 = 18, placed = list.map(function (o) {
      return { own: o.s, x1: o.x - M.sw / 2, x2: o.x + M.sw / 2, y1: o.y - M.sh / 2, y2: o.y + M.sh / 2 };
    });
    list.sort(function (a, b) { return a.s.idx - b.s.idx; }).forEach(function (o) {
      var s = o.s, w = o.tw + 12;
      function box(ty) { return { own: s, x1: o.x - w / 2, x2: o.x + w / 2, y1: o.y + ty, y2: o.y + ty + H18 }; }
      function hits(r) {
        return placed.some(function (q) { return q.own !== s && r.x1 < q.x2 - 1 && q.x1 < r.x2 - 1 && r.y1 < q.y2 - 1 && q.y1 < r.y2 - 1; });
      }
      var up = -M.sh / 2 - 22, down = M.sh / 2 + 4;
      var upFits = o.y + up >= 4, downFits = o.y + down + H18 <= Y(0) + 4;
      var ty = up;
      if (!upFits) ty = down;
      else if (hits(box(up)) && downFits && !hits(box(down))) ty = down;
      placed.push(box(ty));
      s.bg.setAttribute('width', w); s.bg.setAttribute('height', H18); s.bg.setAttribute('rx', 9);
      s.bg.setAttribute('x', -w / 2); s.bg.setAttribute('y', ty);
      s.tx.setAttribute('x', 0); s.tx.setAttribute('y', ty + 13);
    });
  }

  var resizeTimer, builtW = 0;
  addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      if (Math.abs(mapBox.clientWidth - builtW) < 2) return;
      builtW = mapBox.clientWidth;
      buildMap(model.snapshots[introPending ? 0 : day]);
    }, 150);
  }, { passive: true });

  /* ============================== race panels ============================== */
  function renderTicks() {
    var html = '';
    for (var d = 0; d <= cfg.days; d++) {
      html += '<button class="tick" role="tab" data-day="' + d + '" aria-selected="' + (d === day) + '"' + (d > model.maxDay ? ' disabled' : '') + '>' +
        (d === 0 ? '<b>출발</b><span>지구</span>' : '<b>DAY ' + d + '</b><span>' + R.fmtDate(R.dayDate(cfg, d)) + '</span>') + '</button>';
    }
    $('dayTicks').innerHTML = html;
  }

  var zoneListState = null;
  function renderZones(s) {
    if (zoneListState === s.revealed) return;
    zoneListState = s.revealed;
    $('zoneList').innerHTML = model.zones.map(function (z, i) {
      var hide = z.secret && !s.revealed;
      return '<li class="' + (hide ? 'secret' : '') + '">' + (hide ? '<i class="z-unknown">?</i>' : '<img src="assets/planets/' + z.img + '.webp" alt="" loading="lazy" decoding="async">') +
        '<b>' + z.d + '</b><span>' + (hide ? '??? 미확인 신호' : esc(z.ko)) + '</span></li>';
    }).join('');
  }

  function renderStats(s) {
    var box = $('stats');
    box.hidden = !hasTeams || !day;
    if (box.hidden) return;
    var L = s.leader, top = null;
    if (day) s.rows.forEach(function (r) { if (r.deltaLy > 0 && (!top || r.deltaLy > top.deltaLy)) top = r; });
    var cells = [
      ['선두', L && L.ly > 0 ? esc(R.teamLabel(L.team)) + '<small>' + R.fmtLy(L.ly) + '광년</small>' : '—'],
      ['종강 행성까지', L && L.ly >= cfg.goal ? '도착!' : R.fmtLy(cfg.goal - Math.max(0, L ? L.ly : 0)) + '<small>광년</small>'],
      [day ? 'DAY ' + day + ' 추진왕' : '추진왕', top ? esc(R.teamLabel(top.team)) + '<small>+' + R.fmtLy(top.deltaLy) + '광년</small>' : '—']
    ];
    box.innerHTML = cells.map(function (c) { return '<div class="stat"><span>' + c[0] + '</span><b>' + c[1] + '</b></div>'; }).join('');
  }

  function zoneName(z, s) { return z.secret && !s.revealed ? '???' : z.ko; }
  function whereText(r, s) {
    if (r.bh === 'trapped') return r.bhProgress >= r.bhNeed ? '탈출 에너지 충전 완료 · 탈출 판정 대기 중'
      : '탈출 에너지 ' + R.fmtLy(r.bhProgress) + ' / ' + R.fmtLy(r.bhNeed) + '광년 · 탈출 전까지 정지';
    if (r.ly >= cfg.goal) return '종강 행성 도착' + (r.ly > cfg.goal ? ' · ' + R.fmtLy(r.ly - cfg.goal) + '광년 더 항해 중' : '');
    var next = model.zones.filter(function (z) { return z.d > r.ly; })[0];
    return next ? zoneName(next, s) + '까지 ' + R.fmtLy(next.d - Math.max(0, r.ly)) + '광년' : zoneName(r.zone, s) + ' 통과';
  }

  function badges(r) {
    var b = [];
    if (r.bh === 'trapped') b.push('<span class="badge void">🕳 블랙홀</span>');
    else if (r.bh === 'escaped') b.push('<span class="badge good">블랙홀 탈출</span>');
    else if (r.bh === 'failed') b.push('<span class="badge bad">강제 탈출</span>');
    if (r.entries.some(function (e) { return e.type === 'pvp_loot'; })) b.push('<span class="badge good">⚔️ 약탈 성공</span>');
    if (r.entries.some(function (e) { return e.type === 'pvp'; })) b.push('<span class="badge bad">💥 약탈당함</span>');
    if (r.entries.some(function (e) { return e.type.indexOf('penalty') === 0; })) b.push('<span class="badge bad">⚠ 패널티</span>');
    if (r.ly >= cfg.goal) b.push('<span class="badge goal">🏁 도착</span>');
    return b.join('');
  }

  function renderBoard(s) {
    var lv = s === model.snapshots[model.maxDay] ? liveView() : null, pre = !day;   // pre: 출발선 — 아직 순위가 없다
    var html = s.rows.map(function (r) {
      var t = r.team, pct = Math.max(0, Math.min(100, r.ly / cfg.goal * 100));
      var on = lv && r.bh !== 'trapped' ? liveOn(r.id) : 0, ex = lv && r.bh !== 'trapped' ? liveLy(r.id) : 0;
      var rd = r.rankDelta > 0 ? '<i class="up">▲' + r.rankDelta + '</i>' : (r.rankDelta < 0 ? '<i class="down">▼' + (-r.rankDelta) + '</i>' : '');
      var delta = !day ? '' : (r.deltaLy >= 0 ? '<span class="up">당일 +' + R.fmtLy(r.deltaLy) + '</span>' : '<span class="down">당일 ' + R.fmtLy(r.deltaLy) + '</span>');
      return '<li><button class="row" data-id="' + esc(t.id) + '" style="--c:' + color(t) + '">' +
        (pre ? '' : '<span class="rank r' + r.rank + '"><b>' + r.rank + '</b>' + rd + '</span>') +
        '<span class="row-main"><span class="row-name">' + shipImg(t) + '<strong>' + esc(R.teamFull(t)) + '</strong></span>' +
        '<span class="row-where">' + (on ? '<span class="badge live">🔥 ' + on + '명 공부 중</span>' : '') + badges(r) + (pre ? '' : '<span class="where-t">' + esc(whereText(r, s)) + '</span>') + '</span>' +
        (pre ? '' : '<span class="bar"><i style="--w:' + pct + '%"></i></span>') + '</span>' +
        '<span class="row-num"><b>' + R.fmtLy(r.ly) + '<small>광년</small></b>' + delta + (ex >= .05 ? '<span class="live-est">검사 전 +' + R.fmtLy(ex) + '</span>' : '') + '</span>' +
        '</button></li>';
    }).join('');
    if (html === renderBoard.html) return;   // 그대로면 건드리지 않는다 (실시간 갱신 때 누르던 줄·초점 유지)
    $('board').classList.toggle('pre', pre);
    $('board').innerHTML = renderBoard.html = html;
  }

  var ICON = { zone: '🪐', goal: '🏁', bonus: '✨', minus: '💥', blackhole: '🕳️', note: '📡' };
  function renderLog(s) {
    var html;
    if (day === 0) html = '<li class="quiet"><span class="ic">🚀</span><span>모든 탐사선이 지구에서 발사 대기 중. 목적지는 ' + cfg.goal + '광년 너머 종강 행성.</span></li>';
    else if (!s.events.length) html = '<li class="quiet"><span class="ic">📡</span><span>고요한 우주… 특이사항 없음</span></li>';
    else html = s.events.map(function (e) {
      return '<li class="' + e.kind + '"><span class="ic">' + (ICON[e.kind] || '•') + '</span><span>' + esc(e.text) + '</span></li>';
    }).join('');
    $('log').innerHTML = html;
  }

  function render() {
    var s = model.snapshots[day];
    $('dayDate').innerHTML = !hasTeams ? R.fmtDate(R.dayDate(cfg, 1), true) + startLabel + ' 출발 · 매일 자정에 탐사선 위치가 갱신됩니다.'
      : day === 0 && phase === 'race' && model.maxDay === 0 ? '<b>첫 항해 중</b> · ' + (Date.now() < kstMs(isoAdd(cfg.startDate, 1), 0)
        ? '첫 탐사 현황은 ' + R.fmtDate(R.dayDate(cfg, 1), true) + ' 자정에 공개' : '첫 탐사 현황을 곧 공개해요')
      : day === 0 ? '<b>출발 전</b> · ' + R.fmtDate(R.dayDate(cfg, 1), true) + startLabel + ' 출발'
      : '<b>DAY ' + R.pad2(day) + '</b> · ' + R.fmtDate(R.dayDate(cfg, day), true) + ' 활동까지 반영';
    $('prevDay').disabled = day <= 0;
    $('nextDay').disabled = day >= model.maxDay;
    each(document.querySelectorAll('.tick'), function (b) { b.setAttribute('aria-selected', +b.dataset.day === day); });
    updateMap(introPending ? model.snapshots[0] : s);
    renderZones(s);
    renderStats(s);
    if (hasTeams) { renderBoard(s); renderLog(s); }
    liveStrip();
  }

  function go(d) {
    d = clampDay(d);
    if (d === day) return;
    day = d; introPending = false;
    var u = new URL(location.href);
    if (day === model.maxDay) u.searchParams.delete('day'); else u.searchParams.set('day', day);
    history.replaceState(null, '', u);
    render();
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
    if (e.target.closest('input,textarea,select,[data-tabs],#tplTabs') || $('teamDialog').open) return;
    if (e.key === 'ArrowLeft') go(day - 1); else if (e.key === 'ArrowRight') go(day + 1);
  });

  /* ============================== team dialog ============================== */
  function openTeam(id) {
    var s = model.snapshots[day], r = s.byId[id]; if (!r) return;
    var t = r.team, c = color(t), hist = model.history[id].slice(0, day + 1), cat = r.cats;
    var bhHtml = '';
    if (r.bh === 'trapped') {
      var pct = Math.min(100, r.bhProgress / r.bhNeed * 100);
      bhHtml = '<div class="bh-meter"><b>🚨 블랙홀 긴급 탈출 미션</b><br>' +
        '탈출 에너지 <b>' + R.fmtLy(Math.min(r.bhProgress, r.bhNeed)) + ' / ' + R.fmtLy(r.bhNeed) + '광년</b>' + (pct >= 100 ? ' · 충전 완료!' : ' · 개인 공부만 인정') +
        '<span class="bar"><i style="--w:' + pct + '%"></i></span>' +
        (r.pendingLy > 0 ? '<p class="note" style="margin-top:8px">탈출하면 +' + R.fmtLy(r.pendingLy) + '광년이 한꺼번에 반영됩니다.</p>' : '') + '</div>';
    }
    var agg = {}, entries = [];
    r.entries.forEach(function (e) {
      var ty = R.TYPES[e.type], p = R.entryPoints(e);
      if (!ty || !p) return;
      var k = e.type + '|' + (e.target || '');
      if (!agg[k]) { agg[k] = { type: e.type, target: e.target, qty: 0, pts: 0, n: 0 }; entries.push(agg[k]); }
      agg[k].qty += +e.qty || 0; agg[k].pts += p; agg[k].n++;
    });
    entries.sort(function (a, b) { return b.pts - a.pts; });
    $('tdBody').innerHTML =
      '<div class="td-head" style="--c:' + c + '"><div class="td-ship">' + shipImg(t, 'td-ship-img') + '</div>' +
      '<div><h3 id="tdTitle">' + esc(R.teamFull(t)) + '</h3><p>' + esc(t.slogan || '') + '</p><p class="td-shipname">🚀 ' + esc(R.shipOf(t).name) + '</p></div>' +
      '<button class="icon-btn td-close" aria-label="닫기">×</button></div>' +
      '<div class="td-stats"><div><span>순위</span><b>' + r.rank + '<small>위</small></b></div>' +
      '<div><span>이동 거리</span><b>' + R.fmtLy(r.ly) + '<small>광년</small></b></div>' +
      '<div><span>누적 포인트</span><b>' + r.points.toLocaleString('ko-KR') + '<small>점</small></b></div></div>' +
      (r.bh === 'trapped' ? '' : '<p class="td-where">📍 ' + esc(zoneName(r.zone, s)) + ' 통과 · ' + esc(whereText(r, s)) + '</p>') +
      bhHtml +
      '<p class="td-sec">날짜별 이동 거리</p>' + spark(hist, c) +
      (day ? '<p class="td-sec">DAY ' + R.pad2(day) + '에 얻은 점수</p>' +
        (entries.length ? '<ul class="td-entries">' + entries.map(function (e) {
          var ty = R.TYPES[e.type], p = e.pts;
          return '<li><span>' + esc(ty.label) + (ty.unit ? ' · ' + R.fmtLy(e.qty) + ty.unit : (e.n > 1 ? ' ×' + e.n : '')) + (e.target ? ' · ' + esc(e.target) : '') + '</span><b class="' + (p < 0 ? 'down' : 'up') + '">' + R.fmtPts(p) + '점</b></li>';
        }).join('') + '</ul>' : '<p class="muted">이 날의 인증 기록이 없습니다.</p>') : '') +
      '<p class="td-sec">지금까지의 활동</p>' +
      '<dl class="td-cats">' +
      '<div><dt>개인 공부</dt><dd>' + R.fmtLy(cat.soloH) + '시간</dd></div>' +
      '<div><dt>필기본 제출</dt><dd>' + cat.notes + '건</dd></div>' +
      '<div><dt>보너스·이벤트</dt><dd>' + R.fmtPts(cat.bonus) + '점</dd></div>' +
      (cat.loot ? '<div><dt>PVP 약탈</dt><dd class="up">' + R.fmtPts(cat.loot) + '점</dd></div>' : '') +
      (cat.pvp ? '<div><dt>PVP 피해</dt><dd class="down">' + R.fmtPts(cat.pvp) + '점</dd></div>' : '') +
      (cat.penalty ? '<div><dt>패널티</dt><dd class="down">' + R.fmtPts(cat.penalty) + '점</dd></div>' : '') +
      '</dl>';
    var dlg = $('teamDialog');
    dlg.querySelector('.td-close').addEventListener('click', function () { dlg.close(); });
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', '');
    dlg.scrollTop = 0;
  }
  $('teamDialog').addEventListener('click', function (e) { if (e.target === this) this.close(); });

  function spark(vals, c) {
    if (vals.length < 2) return '<p class="muted">아직 기록이 없습니다.</p>';
    var w = 500, h = 96, p = 16, max = Math.max(cfg.goal * .25, Math.max.apply(null, vals)) || 1;
    var min = Math.min(0, Math.min.apply(null, vals));
    var pts = vals.map(function (v, i) { return [p + i / (vals.length - 1) * (w - p * 2), h - 22 - (v - min) / (max - min) * (h - 34)]; });
    var line = pts.map(function (q) { return q[0].toFixed(1) + ',' + q[1].toFixed(1); }).join(' ');
    var area = 'M' + pts[0][0] + ',' + (h - 22) + ' L' + line.replace(/ /g, ' L') + ' L' + pts[pts.length - 1][0] + ',' + (h - 22) + 'Z';
    return '<svg class="spark" viewBox="0 0 ' + w + ' ' + h + '">' +
      '<path d="' + area + '" fill="' + c + '" opacity=".12"/>' +
      '<polyline points="' + line + '" fill="none" stroke="' + c + '" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>' +
      '<circle cx="' + pts[pts.length - 1][0] + '" cy="' + pts[pts.length - 1][1] + '" r="4" fill="' + c + '"/>' +
      pts.map(function (q, i) { return '<text x="' + q[0] + '" y="' + (h - 5) + '" text-anchor="middle">' + (i === 0 ? '출발' : i) + '</text>'; }).join('') +
      '</svg>';
  }

  /* ============================== mission clock (KST) ============================== */
  var KST = 9 * 3600e3;
  function kstMs(iso, h, m, s) { var p = iso.split('-').map(Number); return Date.UTC(p[0], p[1] - 1, p[2], h || 0, m || 0, s || 0) - KST; }
  function isoAdd(iso, n) { var d = R.parseISO(iso); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function md(iso) { return R.fmtDate(R.parseISO(iso)); }
  function units(ms) {
    var s = Math.floor(Math.max(0, ms) / 1000), d = Math.floor(s / 86400);
    var parts = [[R.pad2(Math.floor(s % 86400 / 3600)), '시간'], [R.pad2(Math.floor(s % 3600 / 60)), '분'], [R.pad2(s % 60), '초']];
    if (d) parts.unshift([d, '일']);
    return parts.map(function (p) { return '<span class="tu"><b>' + p[0] + '</b><i>' + p[1] + '</i></span>'; }).join('');
  }
  var endIso = isoAdd(cfg.startDate, cfg.days - 1);
  var st = String(cfg.startTime || '00:00').split(':').map(Number), startMs = kstMs(cfg.startDate, st[0] || 0, st[1] || 0);
  var startLabel = (st[0] || st[1]) ? ' ' + R.pad2(st[0] || 0) + ':' + R.pad2(st[1] || 0) : '';
  // 최종 시상: 결과 발표일부터 자동 공개 (운영 도구에서 '발표 보류'를 켜면 숨김)
  var AW = R.awards(model), resultsReady = hasTeams && model.maxDay > 0 && !AW.hold && AW.first.length > 0;
  var resultsSub = resultsReady ? '🏆 종합 우승 ' + AW.first.map(function (r) { return R.teamFull(r.team); }).join(' · ') + ' — 축하합니다!' : '';

  function tickClock() {
    var now = Date.now(), phase, label, title, target = 0, sub = '';
    if (now < kstMs(sch.recruitStart)) { phase = 'before'; label = '모집 예정'; title = '참가자 모집 시작까지'; target = kstMs(sch.recruitStart); }
    else if (now < kstMs(sch.matching)) { phase = 'recruit'; label = '탑승자 모집 중'; title = '참가 신청 마감까지'; target = kstMs(sch.recruitEnd, 23, 59, 59); }
    else if (now < startMs) { phase = 'matching'; label = '발사 준비'; title = '탐사선 발사까지'; target = startMs; sub = md(cfg.startDate) + startLabel + ' 출발 · 팀 매칭 발표와 규칙 안내는 오픈채팅방에서 진행합니다.'; }
    else if (now < kstMs(endIso, 23, 59, 59)) {
      var dn = Math.floor((now + KST - Date.parse(cfg.startDate + 'T00:00:00Z')) / 86400e3) + 1;
      var todayIso = isoAdd(cfg.startDate, dn - 1), midnight = kstMs(todayIso, 0);
      phase = 'race'; label = 'DAY ' + R.pad2(dn) + ' 항해 중'; title = '오늘 인증 마감까지'; target = kstMs(todayIso, 23, 59, 59);
      // 자정 직후 몇 분은 이 Mac이 검사·게시하는 중 (사이트 반영까지 보통 5분 안팎)
      sub = (dn > 1 && model.maxDay < dn - 1 && now - midnight < 60 * 60e3) ? '어제 탐사 현황을 공개하는 중이에요. 잠시 뒤 새로고침해 주세요.'
        : (dn < cfg.days ? '오늘 23:59 마감 · 자정에 탐사 현황이 갱신됩니다.' : '오늘이 마지막 탐사일입니다!');
    }
    else if (now < kstMs(sch.results)) { phase = 'review'; label = '최종 검수 중'; title = '최종 결과 발표까지'; target = kstMs(sch.results); sub = '점수 검수와 필기본 심사를 진행하고 있습니다.'; }
    else { phase = 'done'; label = '탐사 종료'; title = '모든 선원 여러분, 수고하셨습니다.'; sub = resultsSub || '종강을 축하합니다!'; }
    $('clockLabel').textContent = label;
    $('clockTitle').textContent = title;
    $('clockTime').innerHTML = target > now ? units(target - now) : '<span class="done">GOOD LUCK, OUTLIERS.</span>';
    $('clockSub').textContent = sub;
    if (document.body.dataset.phase !== phase) document.body.dataset.phase = phase;
    return phase;
  }
  var phase = tickClock();
  var clockTimer = setInterval(tickClock, 1000);
  document.addEventListener('visibilitychange', function () {
    clearInterval(clockTimer);
    if (!document.hidden) { tickClock(); clockTimer = setInterval(tickClock, 1000); }
  });

  /* ============================== hero: 신청 안내 · 버튼 ============================== */
  // 팀원 인증 페이지(submit.html)가 열려 있으면(인증 서버 주소가 있으면) 카톡 인증 대신 인증 페이지로 안내
  var CERT_URL = String(cfg.links.certApi || '').trim(), CERT_FROM = +cfg.certFrom || 1;
  var todayDay = Math.floor((Date.now() + KST - Date.parse(cfg.startDate + 'T00:00:00Z')) / 86400e3) + 1;
  var CERT = CERT_URL && todayDay >= CERT_FROM ? CERT_URL : '';   // 시작 DAY 전에는 지금처럼 카톡 인증 안내

  /* ============================== 실시간 (타이머 인증) ==============================
   * 인증 서버가 팀별 요약만 준다 (이름 없음): 지금 타이머를 켠 팀원 수(on), 그리고 운영진이 '실시간 위치'까지 켰을 때만
   * 아직 공개 전인 DAY의 공부 시간(분, days) · 필기본 수(notes).
   *   engine   → 공부 중인 팀의 탐사선에 엔진 불꽃, 순위표에 "n명 공부 중"
   *   position → 거기에 더해 탐사선을 '검사 전 예상 위치'로 (공식 위치 + 공개 전 공부 시간). 점수는 자정에 확정
   * 최신 DAY를 보고 있을 때만 적용한다 (지난 날짜를 넘겨 볼 때는 그날 기록 그대로). 공개 범위는 운영 도구 [자동 인증] 탭에서 바꾼다. */
  var live = null, liveTimer = 0, liveShown = false, CERTV_KEY = 'hakjeom:cert-v', certV2 = false;
  try { certV2 = !!CERT && localStorage.getItem(CERTV_KEY) === '2'; } catch (_) {}
  function liveView() {
    return live && live.mode !== 'off' && hasTeams && day === model.maxDay && Date.now() - live.got < 4 * 60e3 ? live : null;   // 4분 넘게 못 받으면 끈다
  }
  function liveOn(id) { var t = live && live.teams[id]; return t ? +t.on || 0 : 0; }
  // 공개 전 DAY의 공부·필기본을 광년으로 (팀 보너스는 자정 공개 때 더해진다). 지금 공부 중이면 요약 이후 흐른 시간만큼 이어서 (최대 3분)
  function liveLy(id) {
    var t = live && live.mode === 'position' && live.teams[id];
    if (!t) return 0;
    var T = R.TYPES, pts = 0, d;
    for (d in (t.days || {})) if (+d > model.maxDay) pts += t.days[d] / 60 * T.study_solo.per;
    for (d in (t.notes || {})) if (+d > model.maxDay) pts += t.notes[d] * T.note.per;
    pts += (+t.on || 0) * Math.min(180e3, Date.now() - live.got + live.age) / 3600e3 * T.study_solo.per;
    return pts / cfg.pointsPerLy;
  }
  // 지도 위 한 줄: "지금 n명 공부 중". 지도·순위표를 그린 뒤에 부른다 (liveShown = 지금 화면에 실시간 표시가 그려져 있는지)
  function liveStrip() {
    var lv = liveView(), strip = $('liveStrip'), n = 0, tn = 0, html = '';
    liveShown = !!lv;
    if (lv) {
      model.teams.forEach(function (t) { var on = liveOn(t.id); n += on; if (on) tn++; });
      html = (n ? '<span><i class="live-dot"></i>지금 <b>' + n + '명</b> 공부 중 <small>· ' + tn + '팀 엔진 가동</small></span>' : '<span><i class="live-dot off"></i>지금은 모든 탐사선이 쉬는 중</span>') +
        (lv.mode === 'position' ? '<small class="live-note">탐사선 위치는 <b>검사 전 예상</b>이에요 · 자정에 확정</small>' : '');
    }
    if (strip.hidden !== !lv) strip.hidden = !lv;
    if (lv && html !== liveStrip.html) strip.innerHTML = liveStrip.html = html;
  }
  function applyLive(mapOnly) {
    if (!liveView() && !liveShown) return;   // 보여 줄 것도, 지울 것도 없으면 화면을 건드리지 않는다 (끄기일 때는 평소 화면 그대로)
    if (M) updateMap(model.snapshots[introPending ? 0 : day], true);
    if (mapOnly) return;
    if (hasTeams) renderBoard(model.snapshots[day]);
    liveStrip();
  }
  function certMode(v2) {
    if (certV2 === v2) return;
    certV2 = v2;
    try { if (v2) localStorage.setItem(CERTV_KEY, '2'); else localStorage.removeItem(CERTV_KEY); } catch (_) {}
    verifyCopy();
  }
  function livePoll() {
    clearTimeout(liveTimer);
    if (document.hidden) return;   // 다시 보일 때 이어서 (visibilitychange)
    var next = 45e3;
    fetch(CERT, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'live' }), redirect: 'follow' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        var v2 = !!j && j.v >= 2;
        certMode(v2);
        if (!v2 || !j.ok) { live = null; next = 10 * 60e3; }   // 예전 인증 서버: 가끔만 다시 확인
        else {
          live = { mode: j.mode, teams: j.teams || {}, got: Date.now(), age: Math.max(0, (+j.served || +j.now) - +j.now) };
          if (j.mode === 'off') next = 5 * 60e3;               // 꺼져 있으면 5분마다 켜졌는지만 확인
        }
        applyLive();
      })
      .catch(function () { next = 2 * 60e3; try { applyLive(); } catch (_) {} })   // 못 받는 동안: 마지막 요약이 4분 넘게 오래되면 표시를 지운다
      .then(function () { liveTimer = setTimeout(livePoll, next); });
  }
  function liveStart() {
    if (!CERT) return;
    if (phase !== 'race') {   // 레이스 밖에서는 실시간 표시가 없다. 끝난 뒤 처음 온 기기에서는 인증 방식 안내(타이머 / 사진 3장)만 한 번 맞춘다
      if ((phase === 'review' || phase === 'done') && !certV2) {
        fetch(CERT, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'live' }), redirect: 'follow' })
          .then(function (r) { return r.json(); }).then(function (j) { certMode(!!j && j.v >= 2); }).catch(function () {});
      }
      return;
    }
    livePoll();
    setInterval(function () { if (!document.hidden && liveView() && live.mode === 'position') applyLive(true); }, 15e3);   // 사이사이 조금씩 전진
    document.addEventListener('visibilitychange', function () { if (!document.hidden && (!live || Date.now() - live.got > 30e3)) livePoll(); });
  }

  var APPLY_TPL = '[학점스텔라 탑승 신청]\n\n이름:\n학번:\n학년 / 분반:\n같은 팀 희망 친구 (있으면, 최대 2명):\n팀장 지원 (O/X):\n카카오톡 오픈채팅 참여 가능 여부:';
  (function hero() {
    var ig = String(cfg.links.instagram || '').replace(/^@/, '').replace(/^https?:\/\/(www\.)?instagram\.com\//, '').replace(/[/?].*$/, '').trim();
    var chat = cfg.links.openChat, h = '';
    var racing = phase === 'race' || phase === 'review' || phase === 'done';
    if (phase === 'recruit') h += '<a class="btn primary" href="#apply" id="ctaApply">📩 탑승 신청하기</a>';
    if (CERT && phase === 'race') h += '<a class="btn primary" href="submit.html">📸 인증하기</a>';
    if (chat && (phase === 'matching' || phase === 'race')) h += '<a class="btn' + (CERT && phase === 'race' ? '' : ' primary') + '" href="' + esc(chat) + '" target="_blank" rel="noopener">💬 오픈채팅방 ' + (phase === 'race' ? (CERT ? '' : '인증하러 가기') : '입장') + '</a>';
    if (phase === 'done' && resultsReady) h += '<a class="btn primary" href="#awards">🏆 최종 결과 보기</a>';
    if (!racing) {   // 레이스가 시작되면 현황이 바로 아래에 있으므로 이동 버튼은 생략
      h += '<a class="btn' + (h ? '' : ' primary') + '" href="#rules">규칙 보기</a>';
      h += '<a class="btn opt" href="#race">탐사 지도</a>';
    }
    $('heroCta').innerHTML = h;
    if (phase === 'race') {   // 휴대폰 하단 메뉴 가운데 버튼
      var dc = $('dockCert');
      dc.hidden = false;
      if (CERT) { dc.href = 'submit.html'; dc.setAttribute('aria-label', '공부 인증하러 가기'); }
    }

    if (phase === 'recruit') {
      $('statusExtra').innerHTML = '<div class="apply">' +
        '<p class="apply-how"><b>신청은 두 번만 누르면 끝.</b> 양식을 복사해서 학생회 인스타 DM으로 보내주세요.</p>' +
        '<div class="apply-btns">' +
        '<button class="btn" type="button" id="copyApply"><span class="step">1</span>양식 복사</button>' +
        (ig ? '<a class="btn primary" href="https://ig.me/m/' + encodeURIComponent(ig) + '" target="_blank" rel="noopener"><span class="step">2</span>DM 보내기</a>'
            : '<span class="btn primary" aria-disabled="true"><span class="step">2</span>인스타 DM 전송</span>') +
        '</div>' +
        '<details class="apply-tpl"><summary>신청 양식 미리보기</summary><pre class="tpl-pre">' + esc(APPLY_TPL) + '</pre></details>' +
        '<p class="status-sub">모집 ' + md(sch.recruitStart) + '–' + md(sch.recruitEnd) + ' · 학년 상관없이 팀장 1명 + 팀원 2명으로 팀을 짜서 ' + md(sch.matching) + '에 발표합니다. 같이 하고 싶은 친구가 있으면 양식에 적어주세요.' +
        (ig ? ' <a href="https://instagram.com/' + esc(ig) + '" target="_blank" rel="noopener">@' + esc(ig) + '</a>' : '') + '</p></div>';
      $('copyApply').addEventListener('click', function () { copy(APPLY_TPL, '신청 양식을 복사했어요. 인스타 DM에 붙여넣으세요!'); });
      $('ctaApply').addEventListener('click', function () {
        var card = $('apply'); card.classList.remove('flash'); void card.offsetWidth; card.classList.add('flash');
      });
    }
    if (chat) $('openChat').innerHTML = '<a class="btn primary" href="' + esc(chat) + '" target="_blank" rel="noopener">💬 공식 오픈채팅방 입장</a>';
  })();

  /* ============================== static content ============================== */
  // 탐사선 격납고: 고르는 기간에는 10대 전부와 탑승 가능 여부, 레이스가 시작되면 팀이 탄 탐사선만
  (function hangar() {
    var taken = {};
    model.teams.forEach(function (t) { if (t.ship) (taken[t.ship] = taken[t.ship] || []).push(t); });
    var flying = (phase === 'race' || phase === 'review' || phase === 'done') && Object.keys(taken).length > 0;
    var ships = flying ? R.SHIPS.filter(function (sh) { return taken[sh.id]; })
      .sort(function (a, b) { return (taken[a.id][0].no || 0) - (taken[b.id][0].no || 0); }) : R.SHIPS;   // 레이스 중에는 팀 번호순
    if (flying) {
      $('hangarSub').textContent = '각 팀이 타고 우주를 건너는 탐사선이에요.';
      $('hangarHint').textContent = '← 옆으로 넘겨서 모두 보기 →';
    }
    $('hangarGrid').innerHTML = ships.map(function (sh) {
      var crew = taken[sh.id] || [];
      return '<li class="hangar-card' + (crew.length ? ' taken' : '') + '" style="--c:' + sh.color + '">' +
        '<div class="hangar-img"><img src="assets/ships/' + sh.id + '.webp" alt="" loading="lazy" decoding="async"></div>' +
        '<b>' + esc(sh.name) + '</b><span>' + esc(sh.desc) + '</span>' +
        (crew.length ? '<em title="' + crew.map(function (t) { return esc(R.teamFull(t)); }).join(', ') + '">' + crew.map(function (t) {
          return esc(R.teamLabel(t)) + (t.name ? '<span class="full"> ' + esc(t.name) + '</span>' : '');
        }).join(', ') + ' 탑승</em>' : '<em class="free">탑승 가능</em>') +
        '</li>';
    }).join('');
  })();

  // 탭 (규칙)
  each(document.querySelectorAll('[data-tabs]'), function (bar) {
    var panels = document.querySelectorAll('[data-panels="' + bar.dataset.tabs + '"] > [data-panel]');
    function select(name, focus) {
      each(bar.children, function (b) { var on = b.dataset.tab === name; b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1; if (on && focus) b.focus(); });
      each(panels, function (p) { p.hidden = p.dataset.panel !== name; });
    }
    bar.addEventListener('click', function (e) { var b = e.target.closest('[data-tab]'); if (b) select(b.dataset.tab); });
    bar.addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      var list = Array.prototype.slice.call(bar.children), i = list.indexOf(document.activeElement);
      if (i < 0) return;
      e.preventDefault();
      select(list[(i + (e.key === 'ArrowRight' ? 1 : list.length - 1)) % list.length].dataset.tab, true);
    });
    select(bar.querySelector('[aria-selected="true"]').dataset.tab);
  });

  // 인증 양식
  (function templates() {
    // 레이스 기간이면 오늘 날짜와 DAY를 미리 채운다
    var now = Date.now(), dateLine = '날짜:';
    if (now >= startMs && now < kstMs(endIso, 23, 59, 59)) {
      var dn = Math.floor((now + KST - Date.parse(cfg.startDate + 'T00:00:00Z')) / 86400e3) + 1;
      dateLine = '날짜: ' + md(isoAdd(cfg.startDate, dn - 1)) + ' (DAY ' + R.pad2(dn) + ')';
    }
    var TEAM_TPL = '[학점스텔라 팀 일일 인증]\n' + dateLine + '\n팀명:\n\n' +
      '📚 개인 공부 (30분 = 5점 · 30분 단위 · 1인 하루 최대 8시간)\n' +
      '👑 팀장 이름 | 순공부 0시간 0분 | 0점\n' +
      '👤 팀원 이름 | 순공부 0시간 0분 | 0점\n' +
      '👤 팀원 이름 | 순공부 0시간 0분 | 0점\n' +
      '→ 개인 공부 합계: 0점\n\n' +
      '📝 전공 필기본 (1건 20점 · 전공과목당 1건)\n' +
      '- 작성자 / 과목명 / 학습 주제 → 20점\n' +
      '→ 필기본 합계: 0점\n\n' +
      '🤝 팀 보너스\n' +
      '- 팀원 전원 2시간 이상 공부 (+50점): O / X\n' +
      '- 그 밖의 미션 (미션명 · 점수):\n' +
      '→ 보너스 합계: 0점\n\n' +
      '✅ 오늘 총점: 0점 (0광년)\n\n' +
      '📷 이 글 다음에 팀원별 타임스탬프 사진(시작·중간·종료)을 이어서 올려주세요.\n' +
      '📝 필기본은 직접 쓴 필기 사진이나 PDF도 함께 올려주세요.\n' +
      '⏰ 23:59 마감 · 자정에 반영';
    // 팀원은 오픈채팅방에 따로 올리지 않고 팀장에게 보낸다 (팀장이 하루 한 번 합산해서 올림)
    var MEMBER_TPL = '[학점스텔라 팀원 공부 기록]\n' + dateLine + '\n이름:\n공부 과목:\n시작 시간:\n종료 시간:\n순공부 시간: (식사·휴식 빼고 30분 단위)\n필기본: 없음 / 과목명 · 학습 주제\n\n' +
      '📷 타임스탬프 사진(시작·중간·종료)과 필기본 사진도 함께 보내주세요.';
    // [탭 이름, 양식, 복사 후 안내]
    var T = [
      ['팀 일일 인증', TEAM_TPL, '팀 일일 인증 양식을 복사했어요. 채워서 오픈채팅방에 올려주세요!'],
      ['팀원 → 팀장', MEMBER_TPL, '팀원 기록 양식을 복사했어요. 채워서 팀장에게 보내주세요!']
    ];
    var cur = 0, bar = $('tplTabs');
    bar.innerHTML = T.map(function (t, i) { return '<button role="tab" data-i="' + i + '">' + t[0] + '</button>'; }).join('');
    function select(i) {
      cur = i;
      each(bar.children, function (b, j) { b.setAttribute('aria-selected', j === i); });
      $('tplText').textContent = T[i][1];
    }
    bar.addEventListener('click', function (e) { var b = e.target.closest('[data-i]'); if (b) select(+b.dataset.i); });
    $('tplCopy').addEventListener('click', function () { copy(T[cur][1], T[cur][2]); });
    select(0);
    if (CERT_URL && !CERT && phase !== 'done' && phase !== 'review') {   // 곧 바뀐다는 예고
      $('verifySub').innerHTML += '<br><small>📸 ' + esc(R.fmtDate(R.dayDate(cfg, CERT_FROM), true)) + '부터는 팀원 각자 인증 페이지에서 올려요. (운영진이 DM으로 개인 PIN을 보내 드려요)</small>';
    }
    verifyCopy();
  })();
  // 인증 페이지를 쓰는 동안의 안내 문구. 인증 서버가 타이머 인증(v2)이면 그 방식으로 (서버 버전은 실시간 요약 응답으로 알게 된다 — certMode)
  function verifyCopy() {
    if (!CERT) return;
    var t = certV2, keep = verifyCopy.keep || (verifyCopy.keep = { steps: $('vSteps').innerHTML, cam: $('verifyCam').innerHTML, step: $('verifyStep').innerHTML });
    var over = phase === 'review' || phase === 'done';   // 레이스가 끝난 뒤: 인증은 마감 — 방법은 기록으로 남기고 버튼만 마감 안내로
    $('verifySub').innerHTML = t ? '팀원 <b>각자</b> 📸 인증하기 페이지에서 <b>공부 시작할 때 한 장, 끝날 때 한 장</b>이면 끝! 시간은 자동으로 재요.'
      : '팀원 <b>각자</b> 📸 인증하기 페이지에 타임스탬프 사진 3장과 공부 시간을 올리면 끝! 팀장이 모을 필요 없어요.';
    $('vSteps').innerHTML = t ? '<li><b>START</b><span>[공부 시작] 누르고 찰칵</span></li><li><b>CHECK</b><span>2시간 넘으면 한 장 더</span></li><li><b>FINISH</b><span>[공부 끝] 누르고 찰칵</span></li>' : keep.steps;
    $('verifyCam').innerHTML = t ? '버튼을 누르면 <b>카메라가 바로</b> 열려요. 책·노트가 보이게 찍어 주세요. <small>타임스탬프 앱은 필요 없어요</small>' : keep.cam;
    $('verifyHow').innerHTML = t ? '본인 확인은 운영진이 DM으로 보낸 <b>개인 링크</b>(또는 PIN)로 해요. 같은 팀원이 지금 공부 중인지도 볼 수 있어요.'
      : '공부를 마칠 때마다 <b>각자</b> 올려요. 본인 확인은 운영진이 DM으로 보낸 <b>개인 PIN</b>으로 해요.';
    $('verifyStep').innerHTML = t ? '쉴 때는 <b>[공부 끝]</b>, 다시 할 때 <b>[공부 시작]</b>. 하루 합계를 <b>30분 단위</b>로 인정해요. <small>1시간 = 1광년</small>' : keep.step;
    $('verify').classList.add('cert');   // 휴대폰에서는 [인증하러 가기]를 설명보다 먼저 (css — .cert)
    $('verifyChat').hidden = over;
    var oc = $('openChat').querySelector('a'); if (oc) oc.className = 'btn';
    $('tplPanel').innerHTML = over ? '<div class="panel-head"><h3>📸 인증 마감</h3><span class="muted">수고하셨습니다</span></div>' +
      '<p class="note" style="margin:0">모든 활동 인증이 마감됐어요.<br>' + (phase === 'done' ? '최종 결과는 아래 <a href="#awards">시상</a>에서 확인하세요.'
        : '최종 결과는 <b>' + esc(R.fmtDate(R.parseISO(sch.results), true)) + '</b>에 발표해요.') + '</p>'
      : '<div class="panel-head"><h3>📸 인증하기</h3><span class="muted">팀원 각자</span></div>' +
      '<p class="note" style="margin:0 0 14px">' + (t ? '공부 시작·끝에 사진만 찍으면 시간은 타이머가 재고, 자동 검사를 거쳐 자정에 탐사선이 전진해요. 필기본도 같은 페이지에서 올려요.'
        : '시작·중간·종료 타임스탬프 사진 3장과 순공부 시간을 올리면, 자동 검사를 거쳐 자정에 탐사선이 전진해요. 필기본도 같은 페이지에서 올려요.') + '</p>' +
      '<a class="btn primary block" href="submit.html">📸 인증하러 가기</a>';
  }

  (function results() {
    if (phase !== 'done' || !hasTeams || !model.maxDay) return;
    var sub = $('awardsSub'), grid = $('awardsGrid'), pz = AW.prizes;
    if (!resultsReady) { sub.innerHTML = '🏆 최종 결과 발표를 준비하고 있어요. 조금만 기다려 주세요!'; return; }
    function won(n) { return (+n || 0).toLocaleString('ko-KR') + '원'; }
    function crew(t) {
      return (t.members || []).filter(function (m) { return m.name; }).map(function (m, i) { return (i === 0 ? '👑 ' : '') + esc(m.name); }).join(' · ');
    }
    function teamCard(cls, title, prize, rows, empty) {
      return '<div class="award result ' + cls + '"><span class="award-rank">' + title + ' · ' + won(prize) + '</span>' +
        (rows.length ? rows.map(function (r) {
          return '<b>' + esc(R.teamFull(r.team)) + '</b><small>' + crew(r.team) + ' · ' + R.fmtLy(r.ly) + '광년</small>';
        }).join('') + (rows.length > 1 ? '<em>공동 수상</em>' : '') : '<b class="tbd">' + empty + '</b>') + '</div>';
    }
    var bns = AW.bestNotes;
    grid.classList.add('results');
    grid.innerHTML = teamCard('gold', '🥇 종합 우승', pz.first, AW.first, '') +
      teamCard('silver', '🥈 종합 준우승', pz.second, AW.second, '운영진 발표 예정') +
      '<div class="award result note-award"><span class="award-rank">📝 우수 필기본 · ' + won(pz.bestNote) + (R.BEST_NOTE_N > 1 ? ' × ' + R.BEST_NOTE_N + '명' : '') + '</span>' +
      (bns.length ? bns.map(function (bn) { return '<b>' + esc(bn.member || R.teamFull(bn.team)) + '</b><small>' + esc(R.teamFull(bn.team)) + (bn.subject ? ' · ' + esc(bn.subject) : '') + '</small>'; }).join('')
          : '<b class="tbd">심사 결과 발표 예정</b>') + '</div>';
    sub.innerHTML = '🏆 <b>최종 결과 발표!</b> DAY ' + R.pad2(model.maxDay) + ' 최종 순위 기준 · 모든 선원 여러분 수고하셨습니다.';
  })();

  (function timeline() {
    var items = [
      [sch.recruitStart, sch.recruitEnd, '참가자 모집'],
      [sch.matching, sch.matching, '팀 매칭 발표 · 오픈채팅방 개설'],
      [cfg.startDate, endIso, '우주 탐사 레이스' + (startLabel ? ' (첫날' + startLabel + ' 출발)' : '') + ' · 매일 자정 현황 공개'],
      [endIso, endIso, '23:59 최종 인증 마감'],
      [sch.finalReview, sch.results > sch.finalReview ? isoAdd(sch.results, -1) : sch.finalReview, '점수 검수 · 필기본 심사'],
      [sch.results, sch.results, '최종 순위 발표 · 상금 지급']
    ];
    var today = new Date(Date.now() + KST).toISOString().slice(0, 10);
    $('timeline').innerHTML = items.map(function (it) {
      var st = today > it[1] ? 'done' : (today >= it[0] ? 'now' : '');
      var d = R.fmtDate(R.parseISO(it[0]), true) + (it[1] !== it[0] ? ' – ' + R.fmtDate(R.parseISO(it[1]), true) : '');
      return '<li class="' + st + '"><b>' + d + '</b>' + it[2] + '</li>';
    }).join('');
  })();

  if (model.data.updatedAt) {
    var u = new Date(model.data.updatedAt);
    $('updatedAt').textContent = '최종 갱신 ' + u.toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  /* nav highlight */
  if ('IntersectionObserver' in window) {
    var links = {}, navLinks = document.querySelectorAll('.nav a, .m-dock a[href^="#"]');
    each(navLinks, function (a) {   // data-also: 따로 메뉴가 없는 구역도 이 메뉴에 불을 켠다 (하단 메뉴의 규칙 ← 인증 방법)
      (a.getAttribute('href').slice(1) + ' ' + (a.dataset.also || '')).split(' ').forEach(function (id) { if (id) (links[id] = links[id] || []).push(a); });
    });
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        if (e.isIntersecting && links[e.target.id]) {
          each(navLinks, function (a) { a.classList.remove('on'); });
          links[e.target.id].forEach(function (a) { a.classList.add('on'); });
        }
      });
    }, { rootMargin: '-45% 0px -50% 0px' });
    Object.keys(links).forEach(function (id) { var s = $(id); if (s) io.observe(s); });
  }

  /* copy helper (카카오톡 인앱 브라우저 대비 fallback) */
  var toastTimer;
  function toast(msg) {
    var t = $('toast'); t.textContent = msg; t.classList.add('on');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.remove('on'); }, 2400);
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

  /* ============================== boot ============================== */
  $('dayBar').hidden = model.maxDay === 0;
  $('raceGrid').hidden = !hasTeams;
  if (!hasTeams) {
    var ne = $('raceEmpty');
    ne.hidden = false;
    ne.innerHTML = '<span>탐사선은 <b>' + R.fmtDate(R.parseISO(sch.matching), true) + ' 팀 매칭 발표</b> 후 발사대에 배치됩니다.</span>' +
      (window.RACE_DEMO ? '' : '<a class="btn small" href="?demo">데모 레이스 미리보기</a>');
  }
  renderTicks();
  builtW = mapBox.clientWidth;
  introPending = hasTeams && day > 0 && 'IntersectionObserver' in window;
  buildMap(model.snapshots[introPending ? 0 : day]);
  render();
  centerTick(false);
  if (introPending) {
    var intro = new IntersectionObserver(function (es) {
      if (!es[0].isIntersecting) return;
      intro.disconnect();
      if (!introPending) return;
      introPending = false;
      updateMap(model.snapshots[day]);
      applyLive();
    }, { threshold: .4 });
    intro.observe(mapBox);
  }
  liveStart();
})();
