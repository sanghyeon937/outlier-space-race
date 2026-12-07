/* OUTLIER SPACE RACE — 관제 센터 (운영 도구)
 * 모든 입력은 이 브라우저의 localStorage에 작업본으로 저장되고,
 * [🚀 바로 게시]로 GitHub 저장소의 data/race.js를 고쳐 사이트에 반영한다 (또는 [race.js 내보내기]).
 *  - base   : 마지막으로 게시한(또는 공식 데이터에서 시작한) 시점의 요약 → 게시 안 된 변경 계산, 다른 기기 게시분과 합치기
 *  - history: 자동 백업 (10분 간격 + 큰 작업 직전)
 */
(function () {
  'use strict';
  var R = window.Race, T = R.TYPES, OPS = window.RaceOps;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
  var KEY = 'outlier-space-race:draft';

  var official = clone(window.RACE_DATA || {});
  var data, base = null, undoStack = [];

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function uid(p) { return (p || 'e') + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

  /* ---------------------------- load / save ---------------------------- */
  function readDraft() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return null; } }
  function load() {
    var draft = readDraft(), legacy = false;
    // 바로 게시 기능 이전 버전에서 만든 작업본(기준점 없음)은 옛 설정이 섞여 있을 수 있다(12/6 행성 사라짐 사고).
    // 공식 게시본이 있으면 옛 작업본은 자동 백업에 보관만 하고, 최신 게시본에서 시작한다.
    if (draft && draft.data && !draft.base && official.updatedAt) {
      data = R.normalize(clone(draft.data));
      snapshot('예전 버전 작업본 보관', true);
      draft = null; legacy = true;
    }
    if (draft && draft.data) {
      data = draft.data;
      base = draft.base || null;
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
      base = OPS.baseOf(official);
      if (legacy) {
        setTimeout(function () { save(true); }, 0);
        banner('이 브라우저에 예전 버전 운영 도구의 작업본이 남아 있어 <b>자동 백업에 보관</b>하고, 최신 게시본에서 시작했어요. 필요하면 <a href="#" data-goto="settings">설정·백업</a> → 자동 백업에서 복원할 수 있어요.');
      }
    }
    data = R.normalize(data);
    if (draft && draft.data) syncOfficial();
  }

  /* 공식 race.js가 이 작업본의 기준점과 다르면(다른 기기에서 게시했거나 직접 교체한 경우)
   *  - 이 작업본에 고친 게 없으면 → 최신 공식 데이터로 바로 맞춘다
   *  - 고친 게 있으면 → 합치기 버튼을 보여준다 */
  function syncOfficial() {
    var offAt = official.updatedAt || null;
    if (base && base.updatedAt === offAt) return;
    // 방금 게시해서 사이트(공식 race.js)가 아직 이전 파일인 경우 → 작업본을 그대로 둔다
    if (base && base.updatedAt && (!offAt || offAt < base.updatedAt)) return;
    var mine = OPS.diff(base, data).total;
    if (base && !mine) {
      snapshot('최신 게시본으로 맞추기 전', true);
      data = R.normalize(clone(official)); base = OPS.baseOf(official);
      setTimeout(function () { save(true); initSelects(); toast('다른 곳에서 게시한 최신 데이터로 맞췄어요'); }, 0);
      return;
    }
    var mg = OPS.merge3(base, data, official);
    if (!mg.report.total) { base = OPS.baseOf(official); setTimeout(function () { save(true); }, 0); return; }
    setTimeout(function () {
      banner('⚠ 공식 race.js에 이 작업본에 없는 변경이 있어요: <b>' + esc(OPS.describeMerge(mg.report)) + '</b>' +
        (official.updatedAt ? ' (게시 ' + esc(new Date(official.updatedAt).toLocaleString('ko-KR')) + ')' : '') +
        ' <button class="btn small primary" type="button" id="mergeOfficial">작업본에 합치기</button>');
      $('mergeOfficial').onclick = function () {
        snapshot('공식 데이터와 합치기 전', true);
        var again = OPS.merge3(base, data, official);
        data = again.data; base = OPS.baseOf(official);
        save(); initSelects(); banner('');
        toast('합쳤어요: ' + OPS.describeMerge(again.report) + (again.report.conflicts.length ? ' · 양쪽에서 바뀐 항목은 이 작업본 쪽을 남겼어요' : ''));
      };
    }, 0);
  }

  function save(silent) {
    try {
      localStorage.setItem(KEY, JSON.stringify({ savedAt: Date.now(), data: data, base: base }));
      $('saveState').textContent = '자동 저장됨 ' + new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
    } catch (e) { $('saveState').textContent = '⚠ 브라우저 저장 실패 — JSON으로 백업하세요'; }
    snapshot('자동 백업', false);
    renderPubState();
    if (!silent) renderAll();
  }

  /* ---------------------------- 자동 백업 (이 브라우저) ---------------------------- */
  var HIST_KEY = 'outlier-space-race:history', HIST_MAX = 20, HIST_BYTES = 2500000, HIST_GAP = 10 * 60e3;
  function readHist() { try { var h = JSON.parse(localStorage.getItem(HIST_KEY) || '[]'); return Array.isArray(h) ? h : []; } catch (e) { return []; } }
  function snapshot(why, force) {
    if (!data) return;
    var hist = readHist(), last = hist[hist.length - 1], str = JSON.stringify(data);
    if (last && JSON.stringify(last.data) === str) return;
    if (!force && last && Date.now() - last.at < HIST_GAP) return;
    if (!force && !data.teams.length && !data.ledger.length) return;   // 빈 작업본은 백업하지 않음
    hist.push({ at: Date.now(), why: why, n: data.ledger.length, t: data.teams.length, data: JSON.parse(str) });
    while (hist.length > HIST_MAX) hist.shift();
    while (hist.length > 1 && JSON.stringify(hist).length > HIST_BYTES) hist.shift();
    for (;;) {
      try { localStorage.setItem(HIST_KEY, JSON.stringify(hist)); break; }
      catch (e) { if (hist.length <= 1) break; hist.shift(); }
    }
  }
  function renderHist() {
    var hist = readHist().slice().reverse();
    $('histList').innerHTML = hist.length ? hist.map(function (h, i) {
      return '<li><span><b>' + esc(new Date(h.at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })) + '</b> ' + esc(h.why) +
        '<small class="muted"> · 팀 ' + h.t + ' · 기록 ' + h.n + '건</small></span><button class="btn small" type="button" data-hist="' + (hist.length - 1 - i) + '">복원</button></li>';
    }).join('') : '<li class="muted">아직 백업이 없어요. 작업을 시작하면 자동으로 쌓입니다.</li>';
  }
  $('histList').addEventListener('click', function (e) {
    var b = e.target.closest('[data-hist]'); if (!b) return;
    if (!b.classList.contains('arm')) { b.classList.add('arm'); b.textContent = '정말 복원'; setTimeout(function () { b.classList.remove('arm'); b.textContent = '복원'; }, 3000); return; }
    var h = readHist()[+b.dataset.hist]; if (!h) return;
    snapshot('복원 전', true);
    data = R.normalize(clone(h.data)); undoStack = [];
    save(); initSelects();
    toast(new Date(h.at).toLocaleString('ko-KR') + ' 백업으로 복원했어요. 사이트에 반영하려면 게시하세요.');
  });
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
        hrs.map(function (h, i) {
          var cls = h.solo > T.study_solo.cap ? ' over' : (h.solo >= 2 ? ' ok' : '');
          return '<tr><td>' + (i === 0 ? '👑 ' : '') + esc(h.name) + '</td><td class="num' + cls + '">' + h.solo + 'h</td><td class="num">' + h.notes + '건</td></tr>';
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
    copy(TM.announceText(data.teams, data.config));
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
    $('sStart').value = c.startDate; $('sTime').value = c.startTime || '00:00'; $('sDays').value = c.days; $('sGoal').value = c.goal + '광년';
    $('sInsta').value = c.links.instagram || ''; $('sChat').value = c.links.openChat || ''; $('sSite').value = c.links.site || '';
  }
  $('saveSettings').addEventListener('click', function () {
    var c = data.config;
    c.startDate = $('sStart').value || c.startDate; c.startTime = $('sTime').value || c.startTime; c.days = +$('sDays').value || c.days;
    c.links = { instagram: $('sInsta').value.trim().replace(/^@/, ''), openChat: $('sChat').value.trim(), site: $('sSite').value.trim() };
    save(); initSelects(); toast('설정을 저장했어요');
  });
  $('resetOfficial').addEventListener('click', function () {
    var b = this;
    if (!b.classList.contains('arm')) { b.classList.add('arm'); b.textContent = '작업본이 삭제됩니다. 한 번 더 클릭'; return; }
    snapshot('공식 race.js로 되돌리기 전', true);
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
  $('exportJs').addEventListener('click', function () {
    var chk = R.checkData(data);
    if (chk.errors.length) { showCheck(chk); return; }
    var out = clone(data); out.updatedAt = new Date().toISOString();
    download('race.js', OPS.toRaceJs(out), 'text/javascript');
    toast('race.js를 저장했어요. 저장소의 data/race.js 를 교체해 올리세요.');
  });
  $('importFile').addEventListener('change', function () {
    var file = this.files[0]; if (!file) return;
    var rd = new FileReader();
    rd.onload = function () {
      try {
        var obj = OPS.parseRaceJs(String(rd.result));
        if (!obj.ledger || !obj.teams) throw new Error('형식 오류');
        var chk = R.checkData(obj);
        if (chk.errors.length) throw new Error(chk.errors[0]);
        snapshot('파일 불러오기 전', true);
        data = R.normalize(obj); undoStack = []; save(); initSelects();
        toast(file.name + ' 불러오기 완료 (기록 ' + data.ledger.length + '건)');
      } catch (err) { toast('⚠ 불러오기 실패: ' + err.message); }
    };
    rd.readAsText(file);
    this.value = '';
  });

  /* ---------------------------- 대화 상자 ---------------------------- */
  var dlg = $('aDialog'), dlgResolve = null;
  function openDialog(title, html, buttons) {
    return new Promise(function (resolve) {
      if (dlgResolve) dlgResolve(null);
      dlgResolve = resolve;
      $('aDialogBody').innerHTML = '<h3 id="aDialogTitle">' + esc(title) + '</h3><div class="d-body">' + html + '</div>' +
        '<div class="f-btns d-btns">' + (buttons || [{ v: 'ok', label: '닫기', primary: true }]).map(function (b) {
          return '<button class="btn' + (b.primary ? ' primary' : '') + (b.danger ? ' danger' : '') + '" type="button" data-dv="' + esc(b.v) + '">' + esc(b.label) + '</button>';
        }).join('') + '</div>';
      if (!dlg.open) { if (dlg.showModal) dlg.showModal(); else dlg.setAttribute('open', ''); }
      var first = dlg.querySelector('.d-btns .primary') || dlg.querySelector('.d-btns button');
      if (first) first.focus();
    });
  }
  function closeDialog(v) {
    var r = dlgResolve; dlgResolve = null;
    if (dlg.open) { if (dlg.close) dlg.close(); else dlg.removeAttribute('open'); }
    if (r) r(v === undefined ? null : v);
  }
  dlg.addEventListener('click', function (e) {
    var b = e.target.closest('[data-dv]');
    if (b) { closeDialog(b.dataset.dv === 'cancel' ? null : b.dataset.dv); return; }
    if (e.target === dlg && !pubBusy) closeDialog(null);   // 바깥 클릭
  });
  dlg.addEventListener('cancel', function (e) { if (pubBusy) { e.preventDefault(); return; } e.preventDefault(); closeDialog(null); });
  function listHtml(items, cls, max) {
    max = max || 12;
    return '<ul class="d-list ' + (cls || '') + '">' + items.slice(0, max).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') +
      (items.length > max ? '<li class="muted">… 외 ' + (items.length - max) + '건</li>' : '') + '</ul>';
  }
  function showCheck(chk) {
    return openDialog('게시할 수 없어요 — 먼저 고쳐야 할 문제', '<p>아래 문제가 있으면 사이트가 깨지거나 점수가 틀어질 수 있어 게시를 막았어요.</p>' + listHtml(chk.errors, 'err', 20));
  }

  /* ---------------------------- GitHub 연결 ---------------------------- */
  var GH_KEY = 'outlier-space-race:github';
  function ghConf() {
    var c = null;
    try { c = JSON.parse(localStorage.getItem(GH_KEY) || sessionStorage.getItem(GH_KEY) || 'null'); } catch (_) {}
    var site = OPS.repoFromSite(data.config.links.site) || OPS.repoFromSite(location.href) || {};
    c = c || {};
    return { owner: c.owner || site.owner || '', repo: c.repo || site.repo || '', branch: c.branch || 'main', token: c.token || '', remember: c.remember !== false, login: c.login || '' };
  }
  function ghSaveConf(c) {
    try { localStorage.removeItem(GH_KEY); sessionStorage.removeItem(GH_KEY); } catch (_) {}
    var str = JSON.stringify(c);
    try { (c.remember ? localStorage : sessionStorage).setItem(GH_KEY, str); } catch (_) {}
  }
  function ghClient(conf) {
    var c = conf || ghConf();
    if (!c.token || !c.owner || !c.repo) return null;
    return OPS.GitHub({ owner: c.owner, repo: c.repo, branch: c.branch, token: c.token });
  }
  function siteBase() {
    if (/^https?:$/.test(location.protocol) && /\.github\.io$/.test(location.hostname)) return new URL('.', location.href).href;
    var c = ghConf(), s = data.config.links.site;
    if (s) return s.replace(/\/?$/, '/');
    return c.owner && c.repo ? 'https://' + c.owner + '.github.io/' + c.repo + '/' : '';
  }
  function renderGh() {
    var c = ghConf();
    $('ghOwner').value = c.owner; $('ghRepo').value = c.repo; $('ghBranch').value = c.branch;
    $('ghToken').value = c.token; $('ghRemember').checked = c.remember;
    $('ghRepoHint').textContent = c.repo || '저장소';
    if (!$('ghStatus').dataset.live) $('ghStatus').innerHTML = c.token ? '🔑 토큰 저장됨' + (c.login ? ' · ' + esc(c.login) + ' 계정' : '') + (c.remember ? '' : ' (이 브라우저 창을 닫으면 지워짐)') : '아직 연결하지 않았어요.';
  }
  $('ghSave').addEventListener('click', function () {
    var c = { owner: $('ghOwner').value.trim(), repo: $('ghRepo').value.trim(), branch: $('ghBranch').value.trim() || 'main',
      token: $('ghToken').value.trim(), remember: $('ghRemember').checked };
    var st = $('ghStatus'); st.dataset.live = '1';
    if (!c.owner || !c.repo || !c.token) { st.innerHTML = '⚠ 저장소 계정·이름과 토큰을 모두 넣어 주세요.'; return; }
    if (!/^(github_pat_|ghp_|gho_|ghu_|ghs_)/.test(c.token)) st.innerHTML = '⚠ 토큰은 보통 github_pat_ 로 시작해요. 확인 중…';
    else st.innerHTML = '연결 확인 중…';
    ghSaveConf(c);
    var gh = ghClient(c);
    gh.repoInfo().then(function (info) {
      return gh.readFile().then(function (f) {
        var perm = info && info.permissions ? (info.permissions.push ? ' · 쓰기 권한 있음' : ' · ⚠ 쓰기 권한이 없어 보여요') : '';
        c.login = info && info.owner ? info.owner.login : ''; ghSaveConf(c);
        var parsed = null; try { parsed = OPS.parseRaceJs(f.text); } catch (_) {}
        st.innerHTML = '✅ 연결됐어요: <b>' + esc(c.owner + '/' + c.repo) + '</b> (' + esc(c.branch) + ')' + perm +
          (parsed ? '<br><small class="muted">저장소의 race.js: 팀 ' + (parsed.teams || []).length + '개 · 기록 ' + (parsed.ledger || []).length + '건' +
            (parsed.updatedAt ? ' · 마지막 게시 ' + esc(new Date(parsed.updatedAt).toLocaleString('ko-KR')) : '') + '</small>' : '') +
          '<br><small class="muted">쓰기 권한은 첫 게시 때 최종 확인됩니다.</small>';
        renderPubState();
      });
    }).catch(function (err) { st.innerHTML = '❌ ' + esc(err.message); });
  });
  $('ghForget').addEventListener('click', function () {
    var c = ghConf(); c.token = ''; c.login = ''; ghSaveConf(c);
    $('ghStatus').dataset.live = ''; renderGh(); renderPubState(); toast('이 브라우저에서 토큰을 지웠어요');
  });

  /* ---------------------------- 🚀 바로 게시 ---------------------------- */
  var pubBusy = false;
  function renderPubState() {
    if (!data) return;
    var d = OPS.diff(base, data), el = $('pubState'), c = ghConf();
    el.className = 'pub-state' + (d.total ? ' dirty' : '');
    el.textContent = d.total ? '게시 안 된 변경 ' + d.total + '건' : '게시본과 같음';
    el.title = d.total ? OPS.describeDiff(d) : '';
    var box = $('pubBox');
    if (box) {
      box.innerHTML = '<p>' + (c.token ? '🔑 <b>' + esc(c.owner + '/' + c.repo) + '</b>에 게시합니다.' : '⚠ 아직 GitHub를 연결하지 않았어요. <a href="#" data-goto="settings">설정·백업 탭</a>에서 토큰을 넣어 주세요.') + '</p>' +
        '<p>' + (d.total ? '게시 안 된 변경: <b>' + esc(OPS.describeDiff(d)) + '</b>' : '마지막 게시본과 같아요.') +
        (base && base.updatedAt ? '<br><small class="muted">마지막 게시: ' + esc(new Date(base.updatedAt).toLocaleString('ko-KR')) + '</small>' : '') + '</p>' +
        '<div class="f-btns"><button class="btn primary" type="button" data-publish>🚀 바로 게시</button>' +
        '<a class="btn" href="index.html?preview" target="_blank" rel="noopener">👀 공개 화면 미리보기</a></div>';
    }
  }
  document.addEventListener('click', function (e) {
    if (e.target.closest('[data-publish]')) { e.preventDefault(); publish(); return; }
    var g = e.target.closest('[data-goto]');
    if (g) { e.preventDefault(); gotoTab(g.dataset.goto); }
  });
  $('publishBtn').addEventListener('click', function () { publish(); });
  function gotoTab(name) { var b = document.querySelector('.a-tabs [data-tab="' + name + '"]'); if (b) b.click(); }

  function stepHtml(steps) {
    return '<ol class="pub-steps">' + steps.map(function (st) {
      var ic = { wait: '○', run: '<span class="spin"></span>', ok: '✅', fail: '❌', skip: '–' }[st.s];
      return '<li class="' + st.s + '"><i>' + ic + '</i><span>' + st.html + '</span></li>';
    }).join('') + '</ol>';
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function elapsed(t0) { var s = Math.round((Date.now() - t0) / 1000); return (s >= 60 ? Math.floor(s / 60) + '분 ' : '') + (s % 60) + '초'; }

  async function publish() {
    if (pubBusy) return;
    var conf = ghConf(), gh = ghClient(conf);
    if (!gh) {
      gotoTab('settings'); $('ghToken').focus();
      toast('먼저 GitHub 토큰을 연결해 주세요');
      return;
    }
    var chk = R.checkData(data);
    if (chk.errors.length) { showCheck(chk); return; }
    pubBusy = true; $('publishBtn').disabled = true;
    try {
      openDialog('사이트에 게시', stepHtml([{ s: 'run', html: 'GitHub에서 최신 race.js 확인 중…' }]), []);
      var remote = await gh.readFile(), remoteData = null;
      try { remoteData = OPS.parseRaceJs(remote.text); } catch (_) { remoteData = null; }

      // 1) 다른 곳에서 게시된 변경이 있으면 합칠지 묻는다
      if (remoteData && (!base || (remoteData.updatedAt || null) !== base.updatedAt)) {
        var mg = OPS.merge3(base, data, remoteData);
        if (mg.report.total) {
          var pick = await openDialog('다른 곳에서 먼저 게시한 내용이 있어요',
            '<p>저장소의 race.js에 이 작업본에 없는 변경이 있어요' + (remoteData.updatedAt ? ' (게시 ' + esc(new Date(remoteData.updatedAt).toLocaleString('ko-KR')) + ')' : '') + ':</p>' +
            '<p><b>' + esc(OPS.describeMerge(mg.report)) + '</b></p>' +
            (mg.report.conflicts.length ? '<p class="muted">양쪽에서 바뀐 항목 — 이 작업본 쪽을 남겨요:</p>' + listHtml(mg.report.conflicts, 'warn') : '') +
            '<p class="muted">합치면 두 쪽의 기록이 모두 남습니다. 덮어쓰면 저장소에만 있던 변경은 사라져요(게시 기록에는 남음).</p>',
            [{ v: 'merge', label: '합쳐서 게시', primary: true }, { v: 'overwrite', label: '이 작업본으로 덮어쓰기', danger: true }, { v: 'cancel', label: '취소' }]);
          if (!pick) return;
          if (pick === 'merge') {
            snapshot('게시 전 합치기 직전', true);
            data = mg.data; save(true); initSelects();
          }
        }
      }

      // 2) 검사 + 게시 내용 확인
      chk = R.checkData(data);
      if (chk.errors.length) { await showCheck(chk); return; }
      var d = OPS.diff(base, data), pubDay = data.publishedThrough || 0;
      var cfgCh = remoteData ? OPS.configChanges(remoteData, data) : [];
      var ok = await openDialog('이대로 게시할까요?',
        '<dl class="d-sum"><dt>공개 범위</dt><dd>DAY ' + R.pad2(pubDay) + (pubDay ? ' (' + esc(R.fmtDate(R.dayDate(data.config, pubDay), true)) + ' 활동)까지' : ' — 출발 전') + '</dd>' +
        '<dt>팀 · 기록</dt><dd>' + data.teams.length + '팀 · ' + data.ledger.length + '건</dd>' +
        '<dt>지난 게시 대비</dt><dd>' + esc(d.total ? OPS.describeDiff(d) : '변경 없음 (그대로 다시 게시)') + '</dd>' +
        '<dt>저장소</dt><dd>' + esc(conf.owner + '/' + conf.repo) + ' · ' + esc(conf.branch) + '</dd></dl>' +
        (cfgCh.length ? '<div class="f-warn"><b>⚠ 사이트의 대회 설정이 바뀌어요.</b> 직접 바꾼 게 맞는지 확인하세요.' +
          listHtml(cfgCh.map(function (c) { return c.label + ': ' + c.from + ' → ' + c.to; }), '', 20) + '</div>' : '') +
        (looksDemo() ? '<p class="f-warn">⚠ 데모 데이터처럼 보여요. 이대로 게시하면 자동 검사에서 막힙니다. 설정·백업 탭에서 [공식 race.js로 되돌리기]나 자동 백업 복원을 먼저 하세요.</p>' : '') +
        (chk.warnings.length ? '<details class="d-warn"><summary>확인할 경고 ' + chk.warnings.length + '건 (게시는 가능)</summary>' + listHtml(chk.warnings, 'warn', 30) + '</details>' : '') +
        '<p class="muted">게시하면 자동 검사를 거쳐 1~2분 안에 사이트에 반영돼요. <a href="index.html?preview" target="_blank" rel="noopener">👀 공개 화면 미리보기</a></p>',
        [{ v: 'go', label: '🚀 게시', primary: true }, { v: 'cancel', label: '취소' }]);
      if (!ok) return;

      // 3) 커밋
      snapshot('게시 직전', true);
      var out = clone(data); out.updatedAt = new Date().toISOString();
      var msg = '운영 도구 게시: 공개 DAY ' + R.pad2(pubDay) + ' · 팀 ' + out.teams.length + ' · 기록 ' + out.ledger.length + '건' + (d.total ? ' (' + OPS.describeDiff(d) + ')' : '');
      var steps = [{ s: 'run', html: '저장소에 기록하는 중…' }, { s: 'wait', html: '자동 검사 · 배포' }, { s: 'wait', html: '사이트 반영 확인' }];
      var t0 = Date.now();
      function show(extra) { openDialog('사이트에 게시', stepHtml(steps) + (extra || ''), extra === undefined ? [] : [{ v: 'ok', label: '닫기', primary: true }]); }
      show();
      var res;
      try { res = await gh.writeFile(OPS.toRaceJs(out), remote.sha, msg); }
      catch (err) {
        steps[0] = { s: 'fail', html: esc(err.message) + (err.status === 409 ? ' — [🚀 바로 게시]를 다시 누르면 최신 내용과 합쳐서 게시해요.' : '') };
        pubBusy = false; show(''); return;
      }
      data.updatedAt = out.updatedAt;
      base = OPS.baseOf(out, { sha: res.sha });
      save(true); renderAll();
      steps[0] = { s: 'ok', html: '저장소에 기록됨' + (res.url ? ' · <a href="' + esc(res.url) + '" target="_blank" rel="noopener">변경 내용 보기</a>' : '') };
      steps[1].s = 'run'; show();

      // 4) 자동 검사(GitHub Actions) 결과 · 사이트 반영 확인 — 최대 6분
      var site = siteBase(), runKnown = true, live = false, failed = null, runUrl = '', deployHiccup = false;
      while (Date.now() - t0 < 6 * 60e3) {
        await sleep(4000);
        if (runKnown && steps[1].s === 'run') {
          try {
            var run = await gh.runFor(res.commit);
            if (run) {
              runUrl = run.url;
              if (run.status === 'completed') {
                if (run.conclusion === 'success') steps[1] = { s: 'ok', html: '자동 검사 통과 · 배포 완료 (<a href="' + esc(run.url) + '" target="_blank" rel="noopener">기록</a>)' };
                else {
                  var where = null; try { where = await gh.failedStep(run.id); } catch (_) {}
                  failed = where || run.conclusion;
                  deployHiccup = !!where && /^사이트 배포/.test(where);
                  steps[1] = { s: 'fail', html: (deployHiccup ? '자동 검사는 통과했지만 GitHub 배포 서버에 일시적인 오류가 났어요 (데이터 문제 아님)' : '자동 검사에서 막혔어요' + (where ? ': <b>' + esc(where) + '</b>' : '')) + ' (<a href="' + esc(run.url) + '" target="_blank" rel="noopener">자세히</a>)' };
                }
              } else steps[1].html = '자동 검사 · 배포 중… <small class="muted">(' + elapsed(t0) + ')</small>';
            }
          } catch (err) {
            if (err.status === 403 || err.status === 404) { runKnown = false; steps[1] = { s: 'skip', html: '자동 검사 진행 상황은 토큰 권한(Actions: Read-only)이 없어 건너뛰어요' }; }
          }
        }
        if (failed) break;
        if (site && !live) {
          try {
            var r = await fetch(site + 'data/race.js?check=' + Date.now(), { cache: 'no-store' });
            if (r.ok) { var liveData = OPS.parseRaceJs(await r.text()); live = liveData.updatedAt === out.updatedAt; }
          } catch (_) { /* 아직 반영 전이거나 네트워크 문제 */ }
          if (live) {
            if (steps[1].s === 'run') steps[1] = { s: 'ok', html: '자동 검사 통과 · 배포 완료' + (runUrl ? ' (<a href="' + esc(runUrl) + '" target="_blank" rel="noopener">기록</a>)' : '') };
            steps[2] = { s: 'ok', html: '사이트에 반영됐어요 · ' + elapsed(t0) + ' 걸림' };
            break;
          }
          steps[2] = { s: 'run', html: '사이트 반영 확인 중… <small class="muted">(' + elapsed(t0) + ')</small>' };
        }
        show();
      }
      pubBusy = false;
      if (failed) {
        steps[2] = { s: 'skip', html: '사이트는 이전 상태 그대로예요' };
        if (deployHiccup) {
          show('<p class="muted">GitHub 쪽 일시 오류라 그대로 다시 게시하면 대부분 해결돼요.</p>' +
            '<div class="f-btns"><button class="btn primary small" type="button" id="dlgRepublish">🚀 다시 게시</button></div>');
          var rp = $('dlgRepublish');
          if (rp) rp.onclick = function () { closeDialog(); setTimeout(publish, 50); };
        } else show('<p class="muted">저장소에는 이번 게시본이 기록돼 있어요. 위 문제를 고친 뒤 다시 게시하면 됩니다. 원인을 모르겠으면 이 화면을 캡처해 공유해 주세요.</p>');
      } else if (live) {
        show('<div class="f-btns" style="margin-top:6px"><a class="btn small" href="' + esc(site) + '" target="_blank" rel="noopener">사이트 열기</a>' +
          '<button class="btn small" type="button" id="dlgCopyLog">항해 일지 복사</button></div>');
        var cl = $('dlgCopyLog');
        if (cl) cl.onclick = function () { copy(R.dailyLogText(adminModelPublished(), Math.max(1, data.publishedThrough || 1))); };
        toast('🚀 사이트에 반영됐어요');
      } else {
        steps[2] = { s: 'wait', html: '6분 안에 반영을 확인하지 못했어요. 몇 분 뒤 사이트를 새로고침해 보세요.' + (runUrl ? ' (<a href="' + esc(runUrl) + '" target="_blank" rel="noopener">진행 상황</a>)' : '') };
        show('');
      }
    } catch (err) {
      pubBusy = false;
      openDialog('게시하지 못했어요', '<p>' + esc(err.message || String(err)) + '</p><p class="muted">사이트와 저장소는 바뀌지 않았어요.</p>');
    } finally {
      pubBusy = false; $('publishBtn').disabled = false; renderPubState();
    }
  }
  function adminModelPublished() { return R.compute(clone(data)); }
  // 데모 데이터(팀 id t1, 기록 id d1…)를 실수로 게시하려는지
  function looksDemo() { return data.teams.some(function (t) { return /^t\d+$/.test(t.id); }) && data.ledger.some(function (e) { return /^d\d+$/.test(e.id); }); }

  /* ---------------------------- 게시 기록 (GitHub) ---------------------------- */
  $('ghHistLoad').addEventListener('click', function () {
    var c = ghConf(), gh = OPS.GitHub({ owner: c.owner, repo: c.repo, branch: c.branch, token: c.token || undefined }), box = $('ghHist');
    if (!c.owner || !c.repo) { box.innerHTML = '<li class="muted">저장소 계정·이름을 먼저 넣어 주세요.</li>'; return; }
    box.innerHTML = '<li class="muted">불러오는 중…</li>';
    gh.history(20).then(function (list) {
      box.innerHTML = list.length ? list.map(function (h) {
        return '<li><span><b>' + esc(new Date(h.date).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })) + '</b> ' + esc(h.message) +
          ' <a class="muted" href="' + esc(h.url) + '" target="_blank" rel="noopener">보기</a></span><button class="btn small" type="button" data-ghsha="' + esc(h.sha) + '">불러오기</button></li>';
      }).join('') : '<li class="muted">게시 기록이 없어요.</li>';
    }).catch(function (err) { box.innerHTML = '<li class="muted">❌ ' + esc(err.message) + '</li>'; });
  });
  $('ghHist').addEventListener('click', function (e) {
    var b = e.target.closest('[data-ghsha]'); if (!b) return;
    if (!b.classList.contains('arm')) { b.classList.add('arm'); b.textContent = '작업본을 이 버전으로'; setTimeout(function () { b.classList.remove('arm'); b.textContent = '불러오기'; }, 3000); return; }
    var c = ghConf(), gh = OPS.GitHub({ owner: c.owner, repo: c.repo, branch: c.branch, token: c.token || undefined });
    b.disabled = true;
    gh.readFile(b.dataset.ghsha).then(function (f) {
      var obj = OPS.parseRaceJs(f.text);
      snapshot('게시본 불러오기 전', true);
      data = R.normalize(obj); undoStack = [];
      save(); initSelects();
      toast('그 버전을 작업본으로 불러왔어요. 사이트를 이 버전으로 되돌리려면 게시하세요.');
    }).catch(function (err) { toast('⚠ ' + err.message); b.disabled = false; });
  });

  /* ---------------------------- 결과·정산 ---------------------------- */
  function renderResults() {
    var cfg = data.config, aw0 = cfg.awards || {}, pubModel = adminModelPublished(), aw = R.awards(pubModel);
    $('awDate').textContent = R.fmtDate(R.parseISO(cfg.schedule.results), true) + ' 결과 발표일';
    var warn = [];
    var dupAw = aw.first.filter(function (r) { return aw.second.indexOf(r) >= 0; });
    if (dupAw.length) warn.push(R.teamFull(dupAw[0].team) + '이(가) 우승과 준우승에 모두 지정되어 있어요. 하나를 고쳐 주세요.');
    if ((data.publishedThrough || 0) < cfg.days) warn.push('공개 범위가 DAY ' + R.pad2(data.publishedThrough || 0) + '까지라 최종 순위가 아직 다 반영되지 않았어요. 결과 발표 전에 공개 범위를 DAY ' + R.pad2(cfg.days) + '로 올리고 게시하세요.');
    var bnw = aw0.bestNote;
    if (bnw && bnw.member && R.memberStudyH(data.ledger, bnw.team, bnw.member) < R.BEST_NOTE_MIN_H)
      warn.push('우수 필기본으로 고른 ' + bnw.member + '의 누적 개인 공부가 ' + R.fmtLy(R.memberStudyH(data.ledger, bnw.team, bnw.member)) + '시간이라 자격(' + R.BEST_NOTE_MIN_H + '시간 이상)에 못 미쳐요.');
    $('awWarn').hidden = !warn.length; $('awWarn').innerHTML = warn.map(esc).join('<br>');
    var snap = pubModel.snapshots[pubModel.maxDay], rows = snap ? snap.rows : [];
    function teamOpts(sel, autoLabel, cur) {
      sel.innerHTML = '<option value="">' + esc(autoLabel) + '</option>' + rows.map(function (r) {
        return '<option value="' + esc(r.id) + '">' + r.rank + '위 · ' + esc(R.teamFull(r.team)) + ' (' + R.fmtLy(r.ly) + '광년)</option>';
      }).join('');
      sel.value = cur || '';
    }
    var autoFirst = rows.filter(function (r) { return r.rank === 1; });
    teamOpts($('awFirst'), '자동 — ' + (autoFirst.length ? autoFirst.map(function (r) { return R.teamFull(r.team); }).join(', ') + (autoFirst.length > 1 ? ' (공동 1위)' : '') : '순위 공개 후 결정'), (aw0.first || [])[0]);
    teamOpts($('awSecond'), '자동 — ' + (aw.manual.second ? '최종 순위 2위' : (aw.second.length ? aw.second.map(function (r) { return R.teamFull(r.team); }).join(', ') : (autoFirst.length > 1 ? '공동 1위라 자동 지정 없음' : '순위 공개 후 결정'))), (aw0.second || [])[0]);
    var notes = [], seen = {};
    data.ledger.filter(function (e) { return e.type === 'note'; }).forEach(function (e) {
      var k = e.team + '|' + (e.member || '') + '|' + (e.target || '');
      if (seen[k]) return; seen[k] = 1;
      notes.push({ team: e.team, member: e.member || '', subject: e.target || '', day: e.day });
    });
    notes.sort(function (a, b) { return ((teamById(a.team) || {}).no - (teamById(b.team) || {}).no) || a.member.localeCompare(b.member); });
    var bn = aw0.bestNote, curNote = '', MIN_H = R.BEST_NOTE_MIN_H;
    // 자격: 누적 개인 공부 MIN_H시간 이상 — 못 미치는 필기본은 목록에 보이되 고를 수 없게 (이미 지정된 것은 그대로 두고 경고)
    $('awNote').innerHTML = '<option value="">심사 전 (미정)</option>' + notes.map(function (n, i) {
      var h = R.memberStudyH(data.ledger, n.team, n.member), cur = bn && bn.team === n.team && (bn.member || '') === n.member && (bn.subject || '') === n.subject;
      if (cur) curNote = String(i);
      return '<option value="' + i + '"' + (h < MIN_H && !cur ? ' disabled' : '') + '>' + esc(R.teamLabel(teamById(n.team))) + ' · ' + esc(n.member || '?') + ' · ' + esc(n.subject || '과목 미기재') + ' (DAY ' + R.pad2(n.day) + ') · 공부 ' + R.fmtLy(h) + '시간' + (h < MIN_H ? ' — ' + MIN_H + '시간 미만' : ' ✓') + '</option>';
    }).join('');
    if (bn && bn.team && !curNote) { $('awNote').insertAdjacentHTML('beforeend', '<option value="keep">' + esc(R.teamLabel(teamById(bn.team)) + ' · ' + (bn.member || '') + ' · ' + (bn.subject || '')) + ' (지정됨)</option>'); curNote = 'keep'; }
    $('awNote').value = curNote;
    $('awNote')._notes = notes;
    $('awHold').checked = !!aw0.hold;
    var prizes = cfg.prizes || {};
    function names(r) { return (r.team.members || []).filter(function (m) { return m.name; }).map(function (m, i) { return (i === 0 ? '👑 ' : '') + m.name; }).join(' · '); }
    var today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10), live = today >= cfg.schedule.results;
    $('awPreview').innerHTML = '<p class="aw-when">' + (aw0.hold ? '⏸ 발표 보류 중 — 사이트에 결과가 나타나지 않아요.' : (live ? '📢 결과 발표일이에요. 게시된 결과가 사이트에 표시됩니다.' : '🗓 ' + esc(R.fmtDate(R.parseISO(cfg.schedule.results), true)) + ' 0시부터 사이트에 아래처럼 표시돼요.')) + '</p>' +
      '<ul class="aw-list">' +
      '<li><span>🥇 종합 우승 · ' + (prizes.first || 0).toLocaleString('ko-KR') + '원</span><b>' + (aw.first.length ? aw.first.map(function (r) { return esc(R.teamFull(r.team)) + ' <small>' + esc(names(r)) + '</small>'; }).join('<br>') : '—') + '</b></li>' +
      '<li><span>🥈 종합 준우승 · ' + (prizes.second || 0).toLocaleString('ko-KR') + '원</span><b>' + (aw.second.length ? aw.second.map(function (r) { return esc(R.teamFull(r.team)) + ' <small>' + esc(names(r)) + '</small>'; }).join('<br>') : '—') + '</b></li>' +
      '<li><span>📝 우수 필기본 · ' + (prizes.bestNote || 0).toLocaleString('ko-KR') + '원</span><b>' + (aw.bestNote ? esc(aw.bestNote.member || R.teamFull(aw.bestNote.team)) + ' <small>' + esc(R.teamFull(aw.bestNote.team) + (aw.bestNote.subject ? ' · ' + aw.bestNote.subject : '')) + '</small>' : '심사 전') + '</b></li></ul>';
  }
  function setAwards(fn) {
    var a = data.config.awards = clone(data.config.awards || { first: [], second: [], bestNote: null, hold: false });
    fn(a); save(true); renderResults();
  }
  $('awFirst').addEventListener('change', function () { var v = this.value; setAwards(function (a) { a.first = v ? [v] : []; }); });
  $('awSecond').addEventListener('change', function () { var v = this.value; setAwards(function (a) { a.second = v ? [v] : []; }); });
  $('awNote').addEventListener('change', function () {
    var v = this.value, n = this._notes || [];
    if (v === 'keep') return;
    setAwards(function (a) { a.bestNote = v === '' ? null : { team: n[+v].team, member: n[+v].member, subject: n[+v].subject }; });
  });
  $('awHold').addEventListener('change', function () { var v = this.checked; setAwards(function (a) { a.hold = v; }); });
  $('exportXlsx').addEventListener('click', function () {
    try {
      var d = clone(data); d.publishedThrough = d.config.days;
      var bytes = OPS.reportXlsx(d), now = new Date(Date.now() + 9 * 3600e3);
      download('학점스텔라_정산_' + now.toISOString().slice(0, 10).replace(/-/g, '') + '_' + now.toISOString().slice(11, 16).replace(':', '') + '.xlsx', bytes,
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      toast('엑셀 파일을 저장했어요');
    } catch (err) { toast('⚠ 엑셀을 만들지 못했어요: ' + err.message); }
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
    // 팀 관리 탭에서 팀을 만들거나 고친 뒤에도 입력 칸의 팀·팀원 목록이 최신이 되도록
    if (tab === 'entry') { fillTeamSelect(f.team); syncForm(); renderEntrySide(); }
    else if (tab === 'ledger') { fillTeamSelect($('lTeam'), true); renderLedger(); }
    else if (tab === 'teams') renderTeams();
    else if (tab === 'publish') { renderPublish(); renderPubState(); }
    else if (tab === 'results') renderResults();
    else if (tab === 'settings') { renderSettings(); renderGh(); renderHist(); }
    else if (tab === 'autocert' && window.RaceCertAdmin) window.RaceCertAdmin.render();
  }

  // 자동 인증 탭(js/autocert-admin.js)이 작업본을 읽고 고칠 수 있게 최소한만 내보낸다
  window.RaceAdmin = {
    data: function () { return data; },
    save: save, toast: toast, copy: copy, openDialog: openDialog, esc: esc, snapshot: snapshot
  };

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
  renderPubState();
})();
