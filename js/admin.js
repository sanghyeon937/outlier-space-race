/* OUTLIER SPACE RACE — 관제 센터 (운영 도구)
 * 모든 입력은 이 브라우저의 localStorage에 작업본으로 저장되고,
 * [race.js 내보내기]로 공개 사이트용 데이터 파일을 만든다.
 */
(function () {
  'use strict';
  var R = window.Race, T = R.TYPES;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  var KEY = 'outlier-space-race:draft';

  var official = clone(window.RACE_DATA || {});
  var data, undoStack = [];

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function uid(p) { return (p || 'e') + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

  /* ---------------------------- load / save ---------------------------- */
  function readDraft() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return null; } }
  function load() {
    var draft = readDraft();
    if (draft && draft.data) {
      data = draft.data;
      // 공식 일정이 바뀌었으면(scheduleRev) 작업본의 날짜도 공식 일정으로 맞춘다 — 팀·기록은 그대로
      var oc = R.normalize(official).config, dc = data.config || {};
      if (official.config && official.config.scheduleRev && dc.scheduleRev !== official.config.scheduleRev) {
        ['startDate', 'startTime', 'days', 'schedule', 'scheduleRev'].forEach(function (k) { dc[k] = clone(oc[k]); });
        data.config = dc;
        setTimeout(function () { save(true); toast('공식 일정(' + oc.startDate + ' ' + oc.startTime + ' 출발)으로 작업본 날짜를 맞췄어요'); }, 0);
      }
      // 작업본에 비어 있는 링크(오픈채팅방 등)는 공식 값으로 채운다
      dc.links = dc.links || {};
      Object.keys(oc.links || {}).forEach(function (k) { if (!dc.links[k] && oc.links[k]) dc.links[k] = oc.links[k]; });
      banner('브라우저에 저장된 작업본(' + new Date(draft.savedAt).toLocaleString('ko-KR') + ')으로 작업 중입니다.' +
        (official.updatedAt ? ' · 공식 race.js 갱신: ' + new Date(official.updatedAt).toLocaleString('ko-KR') : ''));
    } else {
      data = clone(official);
    }
    data = R.normalize(data);
  }
  function save(silent) {
    try {
      localStorage.setItem(KEY, JSON.stringify({ savedAt: Date.now(), data: data }));
      $('saveState').textContent = '자동 저장됨 ' + new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
    } catch (e) { $('saveState').textContent = '⚠ 브라우저 저장 실패 — 내보내기로 백업하세요'; }
    if (!silent) renderAll();
  }
  function banner(html) { var b = $('banner'); b.innerHTML = html; b.hidden = !html; }

  /* ---------------------------- model ---------------------------- */
  function adminModel() {
    var d = clone(data); d.publishedThrough = d.config.days;
    return R.compute(d);
  }
  function teamById(id) { return data.teams.filter(function (t) { return t.id === id; })[0]; }
  function members(team) { return (team && team.members || []).filter(function (m) { return m.name; }); }

  var KST = 9 * 3600e3;
  function defaultDay() {
    var now = new Date(Date.now() + KST);
    var dn = Math.floor((now - Date.parse(data.config.startDate + 'T00:00:00Z')) / 86400e3) + 1;
    if (now.getUTCHours() < 12) dn -= 1;  // 오전에는 전날 인증을 검수
    return Math.max(1, Math.min(data.config.days, dn));
  }

  /* ---------------------------- tabs ---------------------------- */
  document.querySelector('.a-tabs').addEventListener('click', function (e) {
    var b = e.target.closest('[data-tab]'); if (!b) return;
    Array.prototype.forEach.call(this.children, function (x) { x.setAttribute('aria-selected', x === b); });
    Array.prototype.forEach.call(document.querySelectorAll('.a-tab'), function (s) { s.hidden = s.id !== 'tab-' + b.dataset.tab; });
    try { sessionStorage.setItem('outlier-tab', b.dataset.tab); } catch (_) {}
    renderAll();
  });

  /* ---------------------------- entry form ---------------------------- */
  var f = { day: $('fDay'), team: $('fTeam'), type: $('fType'), member: $('fMember'), qty: $('fQty'), target: $('fTarget'), from: $('fFrom'), pts: $('fPts'), memo: $('fMemo') };

  function fillDaySelect(sel, from, withAll, value) {
    var h = withAll ? '<option value="">전체 일자</option>' : '';
    for (var d = from; d <= data.config.days; d++) h += '<option value="' + d + '">' + (d === 0 ? 'DAY 00 (발사 전)' : 'DAY ' + R.pad2(d) + ' · ' + R.fmtDate(R.dayDate(data.config, d), true)) + '</option>';
    sel.innerHTML = h;
    if (value !== undefined) sel.value = value;
  }

  function fillTypeSelect(sel, withAll) {
    var groups = {}, order = [];
    Object.keys(T).forEach(function (k) { var g = T[k].group; if (!groups[g]) { groups[g] = []; order.push(g); } groups[g].push(k); });
    sel.innerHTML = (withAll ? '<option value="">전체 유형</option>' : '') + order.map(function (g) {
      return '<optgroup label="' + g + '">' + groups[g].map(function (k) {
        var t = T[k], pts = t.custom ? '직접 입력' : (t.unit ? t.per + '점/' + t.unit : R.fmtPts(t.per) + '점');
        return '<option value="' + k + '">' + (t.secret ? '🔒 ' : '') + t.label + ' (' + pts + ')</option>';
      }).join('') + '</optgroup>';
    }).join('');
  }

  function fillTeamSelect(sel, withAll) {
    var cur = sel.value;
    sel.innerHTML = (withAll ? '<option value="">전체 팀</option>' : (data.teams.length ? '' : '<option value="">먼저 팀을 등록하세요</option>')) +
      data.teams.map(function (t) { return '<option value="' + esc(t.id) + '">' + esc(R.teamFull(t)) + '</option>'; }).join('');
    if (cur && teamById(cur)) sel.value = cur;
  }

  function syncForm() {
    var t = T[f.type.value] || {}, team = teamById(f.team.value);
    $('wMember').hidden = !t.member;
    $('wQty').hidden = !t.unit;
    $('wTarget').hidden = !t.target;
    $('wPts').hidden = !t.custom;
    $('wFrom').hidden = f.type.value !== 'pvp';
    var curFrom = f.from.value;
    f.from.innerHTML = '<option value="">선택</option>' + data.teams.filter(function (x) { return x.id !== f.team.value; })
      .map(function (x) { return '<option value="' + esc(x.id) + '">' + esc(R.teamFull(x)) + '</option>'; }).join('');
    if (curFrom && curFrom !== f.team.value) f.from.value = curFrom;
    $('qtyLabel').textContent = (t.unit || '') + (t.step ? ' (' + t.step + ' 단위' + (t.cap ? ', 1인 하루 ' + t.cap + t.unit + ' 한도' : '') + ')' : '');
    f.qty.step = t.step || 1;
    var labels = { planet_first: ['행성 이름', 'zone'], planet_mission: ['행성 이름', 'zone'], event: ['이벤트 이름', '예: 특별 웜홀 보너스'], pvp: ['사유', '예: PC방 이용 인증'], note: ['과목명', '예: 회계원리'] };
    var lb = labels[f.type.value] || ['대상', ''];
    $('targetLabel').textContent = lb[0];
    f.target.placeholder = lb[1] === 'zone' ? '예: 카페인 행성' : lb[1];
    f.target.setAttribute('list', lb[1] === 'zone' ? 'zoneNames' : '');
    var cur = f.member.value;
    f.member.innerHTML = '<option value="">선택</option>' + members(team).map(function (m) {
      return '<option value="' + esc(m.name) + '">' + esc(m.name) + (m.role ? ' · ' + esc(m.role) : '') + '</option>';
    }).join('');
    if (cur) f.member.value = cur;
    preview();
  }

  function formEntry() {
    var t = T[f.type.value] || {};
    var e = { id: uid(), day: +f.day.value, team: f.team.value, type: f.type.value };
    if (t.unit) e.qty = +f.qty.value || 0;
    if (t.member) e.member = f.member.value;
    if (t.target) e.target = f.target.value.trim();
    if (e.type === 'pvp' && f.from.value) e.from = f.from.value;
    if (t.custom) e.pts = Math.round(+f.pts.value || 0);
    else e.pts = R.entryPoints(e);
    if (f.memo.value.trim()) e.memo = f.memo.value.trim();
    e.at = new Date().toISOString();
    return e;
  }

  function preview() {
    var e = formEntry(), ly = e.pts / data.config.pointsPerLy;
    $('fPreview').innerHTML = R.fmtPts(e.pts) + '점<small>' + (ly >= 0 ? '+' : '') + R.fmtLy(ly) + '광년</small>';
    $('fWarn').hidden = true; $('fForce').hidden = true;
  }

  function addEntry(e, force) {
    var w = R.validate(data, e);
    if (w.length && !force) {
      $('fWarn').innerHTML = '<ul>' + w.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>';
      $('fWarn').hidden = false;
      var hard = !e.team || !T[e.type] || (T[e.type].unit && !(e.qty > 0)) || (T[e.type].custom && !e.pts);
      $('fForce').hidden = hard;
      return false;
    }
    var group = [e];
    if (e.type === 'pvp' && teamById(e.from)) {   // 적발된 팀 -50점과 신고한 팀 +50점을 한 쌍으로 기록
      var reason = e.target, from = teamById(e.from);
      e.pair = e.id;
      e.target = R.teamLabel(from) + ' 신고' + (reason ? ' · ' + reason : '');
      group.push({ id: uid(), day: e.day, team: from.id, type: 'pvp_loot', pair: e.id, pts: R.entryPoints({ type: 'pvp_loot' }),
        target: R.teamLabel(teamById(e.team)) + ' 적발' + (reason ? ' · ' + reason : ''), memo: e.memo, at: e.at });
    }
    group.forEach(function (x) { data.ledger.push(x); });
    undoStack.push(e.id);
    save();
    toast(R.teamLabel(teamById(e.team)) + ' · ' + T[e.type].label + ' ' + R.fmtPts(e.pts) + '점 추가' +
      (group[1] ? ' / ' + R.teamLabel(teamById(group[1].team)) + ' +' + group[1].pts + '점' : ''));
    return true;
  }

  $('entryForm').addEventListener('submit', function (ev) {
    ev.preventDefault();
    if (addEntry(formEntry(), false)) { f.qty.value = ''; f.target.value = ''; f.memo.value = ''; f.pts.value = ''; preview(); f.qty.focus(); }
  });
  $('fForce').addEventListener('click', function () {
    if (addEntry(formEntry(), true)) { f.qty.value = ''; f.target.value = ''; f.memo.value = ''; preview(); }
  });
  ['day', 'team', 'type', 'member'].forEach(function (k) { f[k].addEventListener('change', function () { if (k === 'day') renderEntrySide(); syncForm(); }); });
  ['qty', 'target', 'pts'].forEach(function (k) { f[k].addEventListener('input', preview); });

  $('undo').addEventListener('click', function () {
    var id = undoStack.pop(); if (!id) return;
    data.ledger = data.ledger.filter(function (e) { return e.id !== id && e.pair !== id; });
    save(); toast('마지막 입력을 취소했어요');
  });

  /* ---------------------------- suggestions ---------------------------- */
  function hoursOn(team, day) {
    var list = data.ledger.filter(function (e) { return e.team === team.id && +e.day === day; });
    var res = members(team).map(function (m) {
      var solo = list.filter(function (e) { return e.type === 'study_solo' && e.member === m.name; }).reduce(function (s, e) { return s + (+e.qty || 0); }, 0);
      var notes = list.filter(function (e) { return e.type === 'note' && e.member === m.name; }).reduce(function (s, e) { return s + (+e.qty || 1); }, 0);
      return { name: m.name, solo: solo, total: solo, notes: notes };
    });
    return res;
  }
  function has(team, type, pred) { return data.ledger.some(function (e) { return e.team === team.id && e.type === type && (!pred || pred(e)); }); }

  function suggestions(model, d) {
    var out = [], snap = model.snapshots[d], cfg = data.config;
    if (!data.teams.length) return [{ cls: 'info', text: '팀 관리 탭에서 팀을 먼저 등록하세요.' }];
    data.teams.forEach(function (t) {
      var lbl = R.teamLabel(t), ms = members(t), r = snap && snap.byId[t.id];
      if (ms.length) {
        var hrs = hoursOn(t, d);
        if (hrs.every(function (h) { return h.total >= 2; }) && !has(t, 'daily2h', function (e) { return +e.day === d; }))
          out.push({ text: lbl + ' — 팀원 전원 2시간 이상 공부 달성', add: { team: t.id, type: 'daily2h', day: d } });
        var streak = 0;
        for (var k = d; k >= 1; k--) { if (hoursOn(t, k).every(function (h) { return h.total > 0; })) streak++; else break; }
        if (streak >= 3 && !has(t, 'streak3')) out.push({ text: lbl + ' — 전원 ' + streak + '일 연속 학습 인증', add: { team: t.id, type: 'streak3', day: d } });
        if (d === cfg.days && streak >= cfg.days && !has(t, 'streak_all')) out.push({ text: lbl + ' — 전원 탐사 기간 ' + cfg.days + '일 매일 공부 인증', add: { team: t.id, type: 'streak_all', day: d } });
      }
      if (t.name && t.slogan && !has(t, 'teamname')) out.push({ text: lbl + ' — 팀명·슬로건 등록됨', add: { team: t.id, type: 'teamname', day: d } });
      if (!r) return;
      if (r.bh === 'none' && r.rawLy >= cfg.blackhole.at && !has(t, 'bh_enter'))
        out.push({ cls: 'warn', text: '🕳 ' + lbl + ' — ' + cfg.blackhole.at + '광년 도달! 블랙홀 이벤트 발동 대상 (공지 후 ' + cfg.blackhole.hours + '시간)', add: { team: t.id, type: 'bh_enter', day: d }, btn: '진입 기록' });
      if (r.bh === 'trapped') {
        var ok = r.bhProgress >= r.bhNeed;
        out.push({ cls: 'warn', text: '🕳 ' + lbl + ' 블랙홀 체류 중 · 탈출 에너지 ' + R.fmtLy(r.bhProgress) + '/' + R.fmtLy(r.bhNeed) + '광년' + (ok ? ' ✅ 조건 충족' : '') + ' · 진입 DAY ' + R.pad2(model.blackholes[t.id].enter),
          add: { team: t.id, type: ok ? 'bh_escape' : 'bh_fail', day: d }, btn: ok ? '탈출 성공' : '탈출 실패(-5)' });
      }
      if (r.entries.length === 0) out.push({ cls: 'info', text: lbl + ' — DAY ' + R.pad2(d) + ' 인증 기록 없음' });
    });
    if (snap && snap.rows.length > 1) {
      var last = snap.rows[snap.rows.length - 1], lt = last.team;
      var used = data.ledger.filter(function (e) { return e.team === lt.id && e.type === 'underdog'; }).length;
      var studied = last.entries.some(function (e) { return T[e.type] && T[e.type].study; });
      if (used < 3 && studied && !has(lt, 'underdog', function (e) { return +e.day === d; }))
        out.push({ cls: 'info', text: '최하위 ' + R.teamLabel(lt) + ' — 긴급 보급선 대상 (사용 ' + used + '/3, 학생회 공지 시)', add: { team: lt.id, type: 'underdog', day: d }, btn: '+5광년' });
    }
    return out;
  }

  /* ---------------------------- render: entry tab ---------------------------- */
  function renderEntrySide() {
    var d = +f.day.value || 1, model = adminModel(), snap = model.snapshots[d];
    $('sugDay').textContent = 'DAY ' + R.pad2(d);
    $('prevMeta').textContent = 'DAY ' + R.pad2(d) + ' 활동까지 · 공개 범위 DAY ' + R.pad2(data.publishedThrough || 0);
    var sug = suggestions(model, d);
    $('suggestions').innerHTML = sug.length ? sug.map(function (s, i) {
      return '<li class="' + (s.cls || '') + '"><span>' + esc(s.text) + '</span>' + (s.add ? '<button class="btn small" data-sug="' + i + '">' + (s.btn || '지급') + '</button>' : '') + '</li>';
    }).join('') : '<li class="info">특이사항 없음</li>';
    $('suggestions').onclick = function (e) {
      var b = e.target.closest('[data-sug]'); if (!b) return;
      var s = sug[+b.dataset.sug].add, en = { id: uid(), day: s.day, team: s.team, type: s.type, at: new Date().toISOString(), memo: '자동 제안' };
      en.pts = R.entryPoints(en);
      var w = R.validate(data, en);
      if (w.length) { toast('⚠ ' + w[0]); return; }
      data.ledger.push(en); undoStack.push(en.id); save();
      toast(R.teamLabel(teamById(en.team)) + ' · ' + T[en.type].label + ' 기록');
    };

    $('standings').innerHTML = '<thead><tr><th>순위</th><th>팀</th><th class="num">광년</th><th class="num">포인트</th><th class="num">당일</th></tr></thead><tbody>' +
      (snap ? snap.rows.map(function (r) {
        return '<tr><td>' + r.rank + '</td><td>' + esc(R.teamFull(r.team)) + (r.bh === 'trapped' ? ' 🕳' : '') + '</td><td class="num">' + R.fmtLy(r.ly) +
          (r.pendingLy > 0 ? ' <small class="muted">(+' + R.fmtLy(r.pendingLy) + ' 보류)</small>' : '') + '</td><td class="num">' + r.points.toLocaleString('ko-KR') +
          '</td><td class="num">' + R.fmtPts(r.gainedPts) + '</td></tr>';
      }).join('') : '') + '</tbody>';

    $('matrix').innerHTML = data.teams.map(function (t) {
      var hrs = hoursOn(t, d);
      if (!hrs.length) return '<p class="muted">' + esc(R.teamFull(t)) + ' — 팀원 미등록</p>';
      return '<table class="mx"><caption>' + esc(R.teamFull(t)) + '</caption><thead><tr><th>팀원</th><th class="num">개인 공부</th><th class="num">필기본</th></tr></thead><tbody>' +
        hrs.map(function (h) {
          return '<tr><td>' + esc(h.name) + (h.role ? ' <small class="muted">' + esc(h.role) + '</small>' : '') + '</td><td class="num' + (h.solo > 8 ? ' over' : '') + '">' + h.solo + 'h</td><td class="num">' + h.team + 'h</td>' +
            '<td class="num ' + (h.total >= 2 ? 'ok' : '') + '">' + h.total + 'h</td><td class="num' + (h.notes > 2 ? ' over' : '') + '">' + h.notes + '</td></tr>';
        }).join('') + '</tbody></table>';
    }).join('') || '<p class="muted">등록된 팀이 없습니다.</p>';

    var recent = data.ledger.slice(-10).reverse();
    $('recent').innerHTML = recent.length ? recent.map(function (e) {
      return '<li><span>DAY ' + R.pad2(e.day) + ' · ' + esc(R.teamLabel(teamById(e.team))) + ' · ' + esc((T[e.type] || {}).label || e.type) +
        (e.member ? ' · ' + esc(e.member) : '') + (e.qty ? ' · ' + e.qty + ((T[e.type] || {}).unit || '') : '') + '</span><b>' + R.fmtPts(R.entryPoints(e)) + '</b></li>';
    }).join('') : '<li class="muted">아직 입력이 없습니다.</li>';
    $('undo').hidden = !undoStack.length;
  }

  /* ---------------------------- render: ledger ---------------------------- */
  function renderLedger() {
    var fd = $('lDay').value, ft = $('lTeam').value, fy = $('lType').value;
    var rows = data.ledger.map(function (e, i) { return { e: e, i: i }; }).filter(function (x) {
      return (!fd || +x.e.day === +fd) && (!ft || x.e.team === ft) && (!fy || x.e.type === fy);
    }).sort(function (a, b) { return (b.e.day - a.e.day) || (b.i - a.i); });
    var sum = rows.reduce(function (s, x) { return s + R.entryPoints(x.e); }, 0);
    $('ledgerCount').textContent = rows.length + '건 · 합계 ' + R.fmtPts(sum) + '점';
    $('ledgerTable').innerHTML = '<thead><tr><th>DAY</th><th>팀</th><th>유형</th><th>팀원</th><th class="num">수량</th><th>대상</th><th class="num">포인트</th><th>메모</th><th>입력</th><th></th></tr></thead><tbody>' +
      rows.map(function (x) {
        var e = x.e, t = T[e.type] || {};
        return '<tr class="' + (t.secret ? 'secret' : '') + '"><td>' + R.pad2(e.day) + '</td><td>' + esc(R.teamLabel(teamById(e.team))) + '</td><td>' + esc(t.label || e.type) + '</td><td>' + esc(e.member || '') +
          '</td><td class="num">' + (e.qty ? e.qty + (t.unit || '') : '') + '</td><td>' + esc(e.target || '') + '</td><td class="num">' + R.fmtPts(R.entryPoints(e)) +
          '</td><td>' + esc(e.memo || '') + '</td><td class="muted">' + (e.at ? new Date(e.at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '') +
          '</td><td><button class="del" data-del="' + esc(e.id) + '">삭제</button></td></tr>';
      }).join('') + '</tbody>';
  }
  ['lDay', 'lTeam', 'lType'].forEach(function (id) { $(id).addEventListener('change', renderLedger); });
  $('ledgerTable').addEventListener('click', function (e) {
    var b = e.target.closest('[data-del]'); if (!b) return;
    if (!b.classList.contains('arm')) { b.classList.add('arm'); b.textContent = '확인'; setTimeout(function () { b.classList.remove('arm'); b.textContent = '삭제'; }, 3000); return; }
    var del = data.ledger.filter(function (x) { return x.id === b.dataset.del; })[0], pair = del && del.pair;
    data.ledger = data.ledger.filter(function (x) { return x.id !== b.dataset.del && !(pair && x.pair === pair); });
    save(); toast(pair ? 'PVP 기록 한 쌍(적발·신고)을 삭제했어요' : '기록을 삭제했어요');
  });

  /* ---------------------------- render: teams ---------------------------- */
  function renderTeams() {
    var counts = nameCounts(), dupes = {};
    Object.keys(counts).forEach(function (n) { if (counts[n] > 1) dupes[n] = true; });
    $('teamList').innerHTML = data.teams.map(function (t, i) {
      var ms = (t.members || []).concat([{}, {}, {}]).slice(0, Math.max(3, (t.members || []).length));
      var used = data.ledger.some(function (e) { return e.team === t.id; });
      return '<div class="team-card" data-i="' + i + '">' +
        '<div class="f-row"><label>번호<input type="number" min="1" data-k="no" value="' + (t.no || '') + '"></label>' +
        '<label>팀명<input data-k="name" value="' + esc(t.name || '') + '" placeholder="미정"></label>' +
        '<label>색<input type="color" data-k="color" value="' + esc(t.color || R.shipOf(t).color) + '"></label></div>' +
        '<div class="ship-pick"><img src="assets/ships/' + R.shipOf(t).id + '.webp" alt="">' +
        '<label>탐사선<select data-k="ship">' + R.SHIPS.map(function (sh) {
          var who = data.teams.filter(function (o) { return o !== t && R.shipOf(o).id === sh.id; }).map(function (o) { return o.no + '팀'; });
          return '<option value="' + sh.id + '"' + (R.shipOf(t).id === sh.id ? ' selected' : '') + '>' + esc(sh.name) + (who.length ? ' — ' + who.join(',') + ' 사용 중' : '') + '</option>';
        }).join('') + '</select></label></div>' +
        '<label>슬로건<input data-k="slogan" value="' + esc(t.slogan || '') + '"></label>' +
        ms.map(function (m, j) {
          var inp = '<input data-m="' + j + '" value="' + esc(m.name || '') + '"' + (m.name && dupes[m.name] ? ' class="dupe" title="다른 팀에도 있는 이름입니다"' : '') + (j === 0 ? ' placeholder="팀장 이름"' : '') + '>';
          return '<div class="m-row' + (j === 0 ? ' lead' : '') + '"><label>' + (j === 0 ? '👑 팀장' : '팀원 ' + j) + inp + '</label>' +
            (j > 0 ? '<button class="mk-lead" type="button" data-lead="' + j + '"' + (m.name ? '' : ' disabled') + ' title="이 사람을 팀장으로">팀장으로</button>' : '') + '</div>';
        }).join('') +
        '<button class="add-member" type="button" data-addm="' + i + '">+ 팀원 추가</button>' +
        '<button class="del" type="button" data-rm="' + i + '"' + (used ? ' disabled title="기록이 있는 팀은 삭제할 수 없습니다"' : '') + '>팀 삭제</button></div>';
    }).join('') || '<p class="muted">아직 팀이 없습니다. 왼쪽에서 미리 정한 팀을 넣거나 랜덤 편성하세요.</p>';
    var people = data.teams.reduce(function (s, t) { return s + members(t).length; }, 0);
    $('teamCount').textContent = data.teams.length ? data.teams.length + '팀 · ' + people + '명' : '';
    var dn = Object.keys(dupes), shipUse = {}, warn = [];
    data.teams.forEach(function (t) { var id = R.shipOf(t).id; (shipUse[id] = shipUse[id] || []).push(t.no + '팀'); });
    var shipDup = R.SHIPS.filter(function (sh) { return (shipUse[sh.id] || []).length > 1; }).map(function (sh) { return sh.name + '(' + shipUse[sh.id].join(', ') + ')'; });
    if (dn.length) warn.push('두 팀 이상에 들어간 이름: ' + dn.join(', '));
    if (shipDup.length) warn.push('같은 탐사선을 고른 팀: ' + shipDup.join(' · ') + (data.teams.length > R.SHIPS.length ? ' — 팀이 탐사선보다 많으면 겹칠 수 있어요.' : ''));
    $('teamWarn').hidden = !warn.length;
    $('teamWarn').innerHTML = warn.map(esc).join('<br>');
    renderPoolInfo();
    renderDraft();
  }
  function nameCounts() {
    var c = {};
    data.teams.forEach(function (t) { members(t).forEach(function (m) { c[m.name] = (c[m.name] || 0) + 1; }); });
    return c;
  }
  var teamTimer;
  $('teamList').addEventListener('input', function (e) {
    var card = e.target.closest('.team-card'); if (!card) return;
    var t = data.teams[+card.dataset.i];
    if (e.target.dataset.k) t[e.target.dataset.k] = e.target.dataset.k === 'no' ? +e.target.value : e.target.value;
    if (e.target.dataset.k === 'ship') t.color = R.shipOf(t).color;   // 탐사선을 바꾸면 팀 색도 맞춰서
    if (e.target.dataset.m !== undefined) {
      var j = +e.target.dataset.m; t.members = t.members || [];
      while (t.members.length <= j) t.members.push({ name: '', role: '' });
      t.members[j] = { name: e.target.value.trim() };
      fixRoles(t);
    }
    clearTimeout(teamTimer);
    teamTimer = setTimeout(function () {
      save(true); fillTeamSelect(f.team); fillTeamSelect($('lTeam'), true); syncForm();
      var people = data.teams.reduce(function (s, t) { return s + members(t).length; }, 0);
      $('teamCount').textContent = data.teams.length + '팀 · ' + people + '명';
      renderPoolInfo();
    }, 300);
  });
  $('teamList').addEventListener('change', function () { renderTeams(); });
  /* 팀장 = 첫 번째 칸. 이름이 바뀌거나 순서가 바뀔 때마다 role을 다시 맞춘다 */
  function fixRoles(t) {
    (t.members || []).forEach(function (m, i) { if (i === 0 && m.name) m.role = '팀장'; else delete m.role; });
  }
  $('teamList').addEventListener('click', function (e) {
    var lb = e.target.closest('[data-lead]');
    if (lb && !lb.disabled) {
      var lt = data.teams[+lb.closest('.team-card').dataset.i], j = +lb.dataset.lead, pick = lt.members[j];
      lt.members = [pick].concat(lt.members.filter(function (m, i) { return i !== j; })); fixRoles(lt);
      save(true); renderTeams(); syncForm();
      toast(R.teamLabel(lt) + ' 팀장: ' + lt.members[0].name);
      return;
    }
    var am = e.target.closest('[data-addm]');
    if (am) {
      var tm = data.teams[+am.dataset.addm]; tm.members = (tm.members || []).filter(function (m) { return m.name; });
      while (tm.members.length < 3) tm.members.push({ name: '' });
      tm.members.push({ name: '' }); save(true); renderTeams();
      var ins = document.querySelectorAll('.team-card[data-i="' + am.dataset.addm + '"] [data-m]');
      if (ins.length) ins[ins.length - 1].focus();
      return;
    }
    var b = e.target.closest('[data-rm]'); if (!b || b.disabled) return;
    if (!b.classList.contains('arm')) { b.classList.add('arm'); b.textContent = '정말 삭제'; return; }
    data.teams.splice(+b.dataset.rm, 1); save();
  });
  function newTeam(list) {
    var no = data.teams.reduce(function (m, t) { return Math.max(m, t.no || 0); }, 0) + 1;
    var ms = list && list.length ? TM.withLeader(list, list.filter(function (p) { return p.role === '팀장' || p.lead; })[0]) : [];
    while (ms.length < 3) ms.push({ name: '' });
    // 아직 아무 팀도 고르지 않은 탐사선을 먼저 배정 (팀이 원하면 카드에서 변경)
    var used = data.teams.map(function (o) { return R.shipOf(o).id; });
    var ship = R.SHIPS.filter(function (sh) { return used.indexOf(sh.id) < 0; })[0] || R.SHIPS[(no - 1) % R.SHIPS.length];
    data.teams.push({ id: uid('t'), no: no, name: '', slogan: '', ship: ship.id, color: ship.color, members: ms });
  }
  $('addTeam').addEventListener('click', function () { newTeam(); save(); });

  /* ---------------------------- 팀 편성: 미리 정한 팀 + 랜덤 ---------------------------- */
  var TM = window.RaceTeams, POOL_KEY = 'outlier-space-race:pool', draft = null;
  try { $('poolText').value = localStorage.getItem(POOL_KEY) || ''; } catch (_) {}

  $('addFixed').addEventListener('click', function () {
    var res = TM.parseFixedTeams($('fixedText').value), counts = nameCounts(), skipped = [];
    if (!res.teams.length) { toast('팀을 한 줄에 하나씩 입력하세요. 예: 도윤, 하은, 지호'); return; }
    res.teams.forEach(function (list) {
      var keep = list.filter(function (p) { if (counts[p.name]) { skipped.push(p.name); return false; } counts[p.name] = 1; return true; });
      if (keep.length) newTeam(keep);
    });
    save();
    $('fixedText').value = '';
    var msg = res.teams.length + '개 팀을 추가했어요.';
    if (skipped.length) msg += ' 이미 다른 팀에 있는 ' + skipped.join(', ') + ' 님은 뺐어요.';
    if (res.warnings.length) msg += ' (' + res.warnings.join(' ') + ')';
    toast(msg);
  });

  function poolPeople() {
    var res = TM.parsePeople($('poolText').value), counts = nameCounts();
    var already = res.people.filter(function (p) { return counts[p.name]; });
    return { people: res.people.filter(function (p) { return !counts[p.name]; }), already: already, dup: res.duplicates };
  }
  function renderPoolInfo() {
    var p = poolPeople(), n = p.people.length;
    var leads = p.people.filter(function (x) { return x.lead; }).length;
    var html = n ? '편성할 인원 <b>' + n + '명</b> → <b>' + Math.floor(n / 3) + '팀</b>' + (n % 3 ? ', ' + (n % 3) + '명 남음' : '') + ' · 팀장 지원 ' + leads + '명' : '참가자 이름을 입력하세요.';
    if (p.already.length) html += ' · 이미 팀에 있는 ' + p.already.length + '명 제외';
    if (p.dup.length) html += ' · 중복 이름 ' + p.dup.length + '개 제외';
    $('poolInfo').innerHTML = html;
  }
  $('poolText').addEventListener('input', function () {
    try { localStorage.setItem(POOL_KEY, this.value); } catch (_) {}
    draft = null; renderDraft(); renderPoolInfo();
  });

  function shuffleDraft() {
    var p = poolPeople();
    draft = TM.makeTeams(p.people, { size: 3, leftover: $('leftover').value });
    renderDraft();
  }
  $('shuffle').addEventListener('click', shuffleDraft);
  $('leftover').addEventListener('change', function () { if (draft) shuffleDraft(); });

  function renderDraft() {
    var box = $('draft');
    if (!draft) { box.innerHTML = ''; return; }
    var base = data.teams.reduce(function (m, t) { return Math.max(m, t.no || 0); }, 0);
    box.innerHTML = '<div class="draft">' +
      '<div class="draft-head"><span>미리보기 · ' + draft.teams.length + '팀</span><span class="muted">아직 저장 전</span></div>' +
      (draft.teams.length ? '<div class="draft-grid">' + draft.teams.map(function (tm, i) {
        return '<div class="draft-team"><b>' + (base + i + 1) + '팀</b><ul>' + tm.map(function (p) { return '<li>' + (p.role === '팀장' ? '👑 ' + esc(p.name) + ' <small class="muted">팀장</small>' : esc(p.name)) + '</li>'; }).join('') + '</ul></div>';
      }).join('') + '</div>' : '') +
      (draft.hold.length ? '<p class="draft-hold">대기: ' + draft.hold.map(function (p) { return esc(p.name); }).join(', ') + '</p>' : '') +
      (draft.warnings.length ? '<p class="note" style="margin:0">' + draft.warnings.map(esc).join('<br>') + '</p>' : '') +
      '<div class="f-btns">' + (draft.teams.length ? '<button class="btn primary" type="button" id="confirmDraft">이 편성으로 확정</button>' : '') +
      '<button class="btn" type="button" id="reshuffle">🎲 다시 섞기</button><button class="btn" type="button" id="cancelDraft">취소</button></div></div>';
    var c = $('confirmDraft');
    if (c) c.onclick = function () {
      var n = draft.teams.length, hold = draft.hold.map(function (p) { return p.name; });
      draft.teams.forEach(function (tm) { newTeam(tm); });
      draft = null; save();
      toast(n + '개 팀을 확정했어요.' + (hold.length ? ' 대기: ' + hold.join(', ') : ''));
    };
    $('reshuffle').onclick = shuffleDraft;
    $('cancelDraft').onclick = function () { draft = null; renderDraft(); };
  }

  $('copyAnnounce').addEventListener('click', function () {
    if (!data.teams.length) { toast('먼저 팀을 만들어 주세요'); return; }
    copy(TM.announceText(data.teams));
  });
  $('clearTeams').addEventListener('click', function () {
    var b = this, free = data.teams.filter(function (t) { return !data.ledger.some(function (e) { return e.team === t.id; }); });
    if (!free.length) { toast('삭제할 수 있는 팀이 없어요 (모두 점수 기록이 있음)'); return; }
    if (!b.classList.contains('arm')) { b.classList.add('arm'); b.textContent = free.length + '개 팀 삭제 — 한 번 더 누르세요'; setTimeout(function () { b.classList.remove('arm'); b.textContent = '기록 없는 팀 모두 삭제 (다시 편성)'; }, 4000); return; }
    data.teams = data.teams.filter(function (t) { return free.indexOf(t) < 0; });
    b.classList.remove('arm'); b.textContent = '기록 없는 팀 모두 삭제 (다시 편성)';
    save(); toast(free.length + '개 팀을 삭제했어요');
  });

  /* ---------------------------- render: publish ---------------------------- */
  function renderPublish() {
    var model = adminModel(), nd = +$('nDay').value || 1;
    $('pThrough').value = data.publishedThrough || 0;
    $('nText').value = [].concat(data.notes[nd] || []).join('\n');
    $('noteDayLbl').textContent = 'DAY ' + R.pad2(nd);
    $('logText').textContent = R.dailyLogText(model, nd) || '데이터가 없습니다.';
  }
  $('pThrough').addEventListener('change', function () { data.publishedThrough = +this.value; save(); toast('공개 범위: DAY ' + R.pad2(data.publishedThrough) + '까지'); });
  $('nDay').addEventListener('change', renderPublish);
  $('nText').addEventListener('input', function () {
    var nd = +$('nDay').value, lines = this.value.split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
    if (lines.length) data.notes[nd] = lines; else delete data.notes[nd];
    save(true);
    $('logText').textContent = R.dailyLogText(adminModel(), nd);
  });
  $('copyLog').addEventListener('click', function () { copy($('logText').textContent); });

  /* ---------------------------- settings ---------------------------- */
  function renderSettings() {
    var c = data.config;
    $('sStart').value = c.startDate; $('sTime').value = c.startTime || '00:00'; $('sDays').value = c.days; $('sGoal').value = c.goal;
    $('sInsta').value = c.links.instagram || ''; $('sChat').value = c.links.openChat || ''; $('sSite').value = c.links.site || '';
  }
  $('saveSettings').addEventListener('click', function () {
    var c = data.config;
    c.startDate = $('sStart').value || c.startDate; c.startTime = $('sTime').value || c.startTime; c.days = +$('sDays').value || c.days; c.goal = +$('sGoal').value || c.goal;
    c.links = { instagram: $('sInsta').value.trim().replace(/^@/, ''), openChat: $('sChat').value.trim(), site: $('sSite').value.trim() };
    save(); initSelects(); toast('설정을 저장했어요');
  });
  $('loadDemo').addEventListener('click', function () {
    var s = document.createElement('script');
    s.src = 'data/demo.js?' + Date.now();
    s.onload = function () { data = R.normalize(clone(window.RACE_DATA)); window.RACE_DATA = official; undoStack = []; save(); initSelects(); toast('데모 데이터를 불러왔어요'); };
    document.body.appendChild(s);
  });
  $('resetOfficial').addEventListener('click', function () {
    var b = this;
    if (!b.classList.contains('arm')) { b.classList.add('arm'); b.textContent = '작업본이 삭제됩니다. 한 번 더 클릭'; return; }
    try { localStorage.removeItem(KEY); } catch (_) {}
    location.reload();
  });

  /* ---------------------------- import / export ---------------------------- */
  function download(name, text, type) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: type }));
    a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function exportData() { data.updatedAt = new Date().toISOString(); save(true); return JSON.stringify(data, null, 2); }
  $('exportJs').addEventListener('click', function () {
    download('race.js', '/* OUTLIER SPACE RACE — 공식 데이터\n * 이 파일은 운영 도구(admin.html)의 [race.js 내보내기]로 생성합니다. 직접 수정하지 마세요.\n */\nwindow.RACE_DATA = ' + exportData() + ';\n', 'text/javascript');
    toast('race.js를 저장했어요. data/race.js 를 교체해 배포하세요.');
  });
  $('exportJson').addEventListener('click', function () {
    download('outlier-race-' + new Date().toISOString().slice(0, 10) + '.json', exportData(), 'application/json');
  });
  $('importFile').addEventListener('change', function () {
    var file = this.files[0]; if (!file) return;
    var rd = new FileReader();
    rd.onload = function () {
      try {
        var txt = String(rd.result), obj = JSON.parse(txt.slice(txt.indexOf('{'), txt.lastIndexOf('}') + 1));
        if (!obj.ledger || !obj.teams) throw new Error('형식 오류');
        data = R.normalize(obj); undoStack = []; save(); initSelects();
        toast(file.name + ' 불러오기 완료 (기록 ' + data.ledger.length + '건)');
      } catch (err) { toast('⚠ 불러오기 실패: ' + err.message); }
    };
    rd.readAsText(file);
    this.value = '';
  });

  /* ---------------------------- utils ---------------------------- */
  var toastTimer;
  function toast(msg) {
    var t = $('toast'); t.textContent = msg; t.classList.add('on');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.remove('on'); }, 2600);
  }
  function copy(text) {
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(function () { toast('복사했어요'); });
    else { var ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); toast('복사했어요'); }
  }

  function initSelects() {
    var keepDay = +f.day.value || defaultDay();
    fillDaySelect(f.day, 1, false, Math.min(keepDay, data.config.days));
    fillDaySelect($('lDay'), 1, true, $('lDay').value);
    fillDaySelect($('pThrough'), 0, false, data.publishedThrough || 0);
    fillDaySelect($('nDay'), 1, false, $('nDay').value || Math.max(1, data.publishedThrough || defaultDay()));
    fillTeamSelect(f.team); fillTeamSelect($('lTeam'), true);
    $('zoneNames').innerHTML = data.zones.map(function (z) { return '<option value="' + esc(z.ko) + '">'; }).join('');
    syncForm();
    renderAll();
  }

  function renderAll() {
    var tab = (document.querySelector('.a-tabs [aria-selected="true"]') || {}).dataset;
    tab = tab ? tab.tab : 'entry';
    if (tab === 'entry') renderEntrySide();
    else if (tab === 'ledger') renderLedger();
    else if (tab === 'teams') renderTeams();
    else if (tab === 'publish') renderPublish();
    else if (tab === 'settings') renderSettings();
  }

  /* boot */
  load();
  fillTypeSelect(f.type, false);
  fillTypeSelect($('lType'), true);
  initSelects();
  try {
    var st = sessionStorage.getItem('outlier-tab');
    if (st) { var b = document.querySelector('[data-tab="' + st + '"]'); if (b) b.click(); }
  } catch (_) {}
  $('saveState').textContent = readDraft() ? '작업본 불러옴' : '공식 데이터';
})();
