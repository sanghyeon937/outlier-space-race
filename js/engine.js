/*!
 * OUTLIER SPACE RACE — rules engine
 * 공개 페이지(app.js)와 운영 도구(admin.js)가 함께 사용하는 계산 로직.
 * 데이터 원본은 "원장(ledger)" 하나뿐이며, 날짜별 순위·위치·항해 일지는 모두 여기서 파생된다.
 */
(function (root) {
  'use strict';

  /* ------------------------------------------------------------------ *
   * 활동 유형 (기획안 기준 점수)
   *  per    : 단위당 포인트 (qty 곱)
   *  step   : 입력 단위 (0.5시간 = 30분 단위 인정)
   *  member : 개인별 한도 체크를 위해 팀원 지정 필요
   *  cap    : 1인당 하루 한도
   *  subject: 같은 팀원이 같은 과목(target)으로는 대회 기간 1회만 인정
   *  once   : 'event' 대회 기간 1회 · 'day' 하루 1회 · 'target' 대상(행성)별 1회
   *  max    : 대회 기간 최대 횟수
   *  study  : 블랙홀 탈출 에너지로 인정되는 순수 학습
   *  log    : 공개 항해 일지에 기록
   *  secret : 참가자에게 사전 비공개 (운영 도구에서만 노출)
   * ------------------------------------------------------------------ */
  var TYPES = {
    study_solo:     { label: '개인 공부', group: '개인 활동', unit: '시간', per: 10, step: 0.5, member: true, study: true, cap: 8 },
    note:           { label: '전공 필기본 제출', group: '개인 활동', unit: '건', per: 20, step: 1, member: true, target: true, subject: true },
    daily2h:        { label: '팀원 전원 하루 2시간 이상 공부', group: '팀 보너스', per: 50, once: 'day' },
    meal:           { label: '팀원 전원 함께 밥 먹기', group: '팀 보너스', per: 200, once: 'event', log: '팀 전원 우주식 식사 완료' },
    teamname:       { label: '팀명 및 팀 슬로건 제작', group: '팀 보너스', per: 20, once: 'event', log: '탐사선 명명식 완료' },
    streak3:        { label: '팀원 전원 3일 연속 학습 인증', group: '팀 보너스', per: 100, once: 'event', log: '3일 연속 학습 인증 달성' },
    streak_all:     { label: '팀원 전원 탐사 기간 매일 공부 인증', group: '팀 보너스', per: 350, once: 'event', log: '탐사 기간 매일 공부 인증 달성' },
    planet_first:   { label: '특별 행성 최초 도달', group: '특별 이벤트', per: 100, once: 'target', target: true, log: '특별 행성 최초 도달', logT: '최초 도달' },
    planet_mission: { label: '행성 특별 미션 달성', group: '특별 이벤트', per: 50, once: 'target', target: true, log: '행성 특별 미션 달성', logT: '특별 미션 달성' },
    event:          { label: '특별 이벤트 보너스', group: '특별 이벤트', custom: true, target: true, log: '특별 이벤트' },
    underdog:       { label: '긴급 보급선 (최하위 지원)', group: '특별 이벤트', per: 50, max: 3, secret: true, log: '긴급 보급선 도착' },
    pvp:            { label: 'PVP 약탈당함 (적발)', group: 'PVP·패널티', per: -50, target: true, log: 'PVP 약탈당함' },
    pvp_loot:       { label: 'PVP 약탈 성공 (신고)', group: 'PVP·패널티', per: 50, target: true, log: 'PVP 약탈 성공' },
    penalty_drink:  { label: '패널티: 팀원들과 함께 술 마시기', group: 'PVP·패널티', per: -999, log: '패널티 — 팀원들과 함께 술 마시기' },
    penalty_pc:     { label: '패널티: 공부하자고 만나서 PC방 가기', group: 'PVP·패널티', per: -999, log: '패널티 — 공부하자더니 PC방' },
    adjust:         { label: '점수 정정', group: '운영', custom: true },
    bh_enter:       { label: '블랙홀 진입', group: '블랙홀', per: 0, once: 'event', secret: true, log: '블랙홀에 빨려 들어감' },
    bh_escape:      { label: '블랙홀 탈출 성공', group: '블랙홀', per: 0, once: 'event', secret: true, log: '블랙홀 탈출 성공 — 정상 항해 재개' },
    bh_fail:        { label: '블랙홀 탈출 실패 (5광년 차감)', group: '블랙홀', per: -50, once: 'event', secret: true, log: '블랙홀 탈출 실패 — 5광년 잃고 강제 탈출' }
  };

  /* 탐사 구역 (300광년 항로, 25광년 간격) — img: assets/planets/*.webp */
  var ZONES = [   // d 오름차순 · 모든 행성에 img 필수 (자동 검사가 그림 파일까지 확인)
    { d: 0,   en: 'EARTH',            ko: '지구',           desc: '지구 출발',      img: 'earth' },
    { d: 25,  en: 'LUNAR BASE',       ko: '달 탐사 기지',   desc: '달 탐사 기지',   img: 'moon' },
    { d: 50,  en: 'CAFFEINE PLANET',  ko: '카페인 행성',    desc: '카페인 행성',    img: 'caffeine' },
    { d: 75,  en: 'ASTEROID BELT',    ko: '소행성 지대',    desc: '소행성 지대',    img: 'asteroid', wide: true },
    { d: 100, en: 'KNOWLEDGE PLANET', ko: '지식의 행성',    desc: '지식의 행성',    img: 'knowledge' },
    { d: 125, en: 'WORMHOLE ZONE',    ko: '웜홀 지대',      desc: '웜홀 지대',      img: 'wormhole', wide: true },
    { d: 150, en: 'OUTLIER STATION',  ko: '중간 우주정거장', desc: '중간 우주정거장', img: 'station', wide: true },
    { d: 175, en: 'BLACK HOLE',       ko: '블랙홀',         desc: '미확인 위험 구역', img: 'blackhole', wide: true, secret: true },
    { d: 200, en: 'GUARDIAN PLANET',  ko: '학점 수호 행성', desc: '학점 수호 행성', img: 'guardian', wide: true },
    { d: 225, en: 'UNKNOWN GALAXY',   ko: '미지의 은하',    desc: '미지의 은하',    img: 'galaxy', wide: true },
    { d: 250, en: 'A+ PLANET',        ko: 'A+ 행성',        desc: 'A+ 행성',        img: 'aplus' },
    { d: 275, en: 'FINAL NEBULA',     ko: '최후의 성운',    desc: '최후의 성운',    img: 'nebula', wide: true },
    { d: 300, en: 'VACATION PLANET',  ko: '종강 행성',      desc: '최종 목적지',    img: 'vacation' }
  ];

  /* 팀이 고르는 탐사선 — img: assets/ships/*.webp (모두 오른쪽을 향함), color: 팀 기본 색 */
  var SHIPS = [
    { id: 'thunder', name: '썬더볼트',     color: '#ffe066', desc: '번개처럼 빠른 노란 전투기' },
    { id: 'blue',    name: '블루 버블',    color: '#4dabf7', desc: '동글동글 하늘색 탐사정' },
    { id: 'pink',    name: '핑크 버블',    color: '#ff8cc6', desc: '귀여움으로 무장한 분홍 탐사정' },
    { id: 'retro',   name: '레트로 로켓',  color: '#3ccf91', desc: '창문 셋 달린 클래식 로켓' },
    { id: 'phantom', name: '레드 팬텀',    color: '#ff4d6d', desc: '검붉은 스텔스 전투기' },
    { id: 'cruiser', name: '스타 크루저',  color: '#5ee7ff', desc: '고리 엔진을 단 은빛 순양함' },
    { id: 'smile',   name: '스마일 포드',  color: '#ffa94d', desc: '웃는 얼굴의 주황 탐사정' },
    { id: 'scanner', name: '딥 스캐너',    color: '#b197fc', desc: '안테나로 우주를 훑는 정찰선' },
    { id: 'cargo',   name: '헤비 카고',    color: '#ff6b35', desc: '필기본을 가득 실은 화물선' },
    { id: 'stinger', name: '보이드 스팅어', color: '#da77f2', desc: '보랏빛 외계 생체선' }
  ];
  function shipOf(team) {
    if (!team) return SHIPS[0];
    for (var i = 0; i < SHIPS.length; i++) if (SHIPS[i].id === team.ship) return SHIPS[i];
    return SHIPS[((team.no || 1) - 1) % SHIPS.length];
  }


  var DEFAULT_CONFIG = {
    startDate: '2026-12-06',  // DAY 01 활동일
    startTime: '12:00',       // DAY 01 출발 시각 (KST). 이 시각부터 레이스 시작
    days: 11,                 // 12/6(일) 12:00 ~ 12/16(수) 23:59
    goal: 300,                // 종강 행성 — ZONES 마지막 행성 위치와 같아야 한다 (아래 FIXED 참고)
    pointsPerLy: 10,
    blackhole: { at: 175, escapePoints: 50, hours: 48 },
    schedule: {
      recruitStart: '2026-12-04', recruitEnd: '2026-12-05',
      matching: '2026-12-06', finalReview: '2026-12-17', results: '2026-12-18'
    },
    links: { instagram: '', openChat: '', site: '' },   // links.certApi(팀원 인증 서버 주소)는 운영 도구에서 넣을 때만 생긴다 — 기본값에 넣으면 기존 작업본의 설정 지문이 달라져 '게시 안 된 변경'이 생김
    prizes: { first: 100000, second: 50000, bestNote: 50000 },
    // 최종 시상: 비워 두면 최종 순위로 자동 결정. 운영 도구 [결과·정산] 탭에서 직접 지정하거나 발표를 보류할 수 있다
    awards: { first: [], second: [], bestNote: null, hold: false }
  };

  /* 게임 규칙(항로 길이·블랙홀·점수→광년 환산)과 행성 지도(ZONES)는 코드에 고정한다.
   * race.js나 브라우저에 남은 오래된 작업본에 다른 값이 들어 있어도 무시한다.
   * (2026-12-06: 옛 작업본의 600광년 지도·그림 없는 행성 목록이 게시돼 사이트에서 행성이 사라진 일이 있었다)
   * 규칙을 바꾸려면 이 파일의 ZONES·DEFAULT_CONFIG를 고치고 자동 검사를 통과시켜야 한다. */
  var FIXED = ['goal', 'pointsPerLy', 'blackhole'];
  DEFAULT_CONFIG.goal = ZONES[ZONES.length - 1].d;
  DEFAULT_CONFIG.blackhole.at = ZONES.filter(function (z) { return z.en === 'BLACK HOLE'; })[0].d;

  /* ------------------------------ utils ------------------------------ */
  function round1(n) { return Math.round(n * 10) / 10; }
  function fmtLy(n) {
    var r = round1(n);
    return (r % 1 === 0 ? r.toFixed(0) : r.toFixed(1));
  }
  function fmtPts(n) { return (n > 0 ? '+' : '') + n.toLocaleString('ko-KR'); }

  function merge(base, over) {
    var out = {};
    Object.keys(base).forEach(function (k) {
      var b = base[k], o = over ? over[k] : undefined;
      if (b && typeof b === 'object' && !Array.isArray(b)) out[k] = merge(b, o || {});
      else out[k] = (o === undefined || o === null || o === '') ? b : o;
    });
    if (over) Object.keys(over).forEach(function (k) { if (!(k in out)) out[k] = over[k]; });
    return out;
  }

  function normalize(data) {
    data = data || {};
    var cfg = merge(DEFAULT_CONFIG, data.config || {});
    FIXED.forEach(function (k) { cfg[k] = JSON.parse(JSON.stringify(DEFAULT_CONFIG[k])); });
    delete cfg.season; delete cfg.links.apply;   // 예전 버전이 쓰던 값(화면에 쓰이지 않음) — 옛 작업본에 남아 있어도 정리
    return {
      version: data.version || 1,
      updatedAt: data.updatedAt || null,
      publishedThrough: (data.publishedThrough === 0 || data.publishedThrough) ? +data.publishedThrough : null,
      config: cfg,
      zones: JSON.parse(JSON.stringify(ZONES)),   // 항상 코드의 행성 지도 (data.zones는 무시)
      teams: (data.teams || []).slice().sort(function (a, b) { return (a.no || 0) - (b.no || 0); }),
      ledger: (data.ledger || []).slice(),
      notes: data.notes || {}
    };
  }

  function entryPoints(e) {
    if (typeof e.pts === 'number') return e.pts;
    var t = TYPES[e.type];
    if (!t) return 0;
    if (t.custom) return +e.pts || 0;
    return Math.round(t.per * (t.unit ? (+e.qty || 0) : 1));
  }

  function teamLabel(t) { return t ? (t.no + '팀') : '?'; }
  function teamFull(t) { return t ? (t.no + '팀' + (t.name ? ' ' + t.name : '')) : '?'; }

  /* 날짜: DAY n ↔ 활동일 (KST 기준 문자열 계산) */
  function dayDate(cfg, n) {
    var p = cfg.startDate.split('-').map(Number);
    var d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n - 1));
    return d;
  }
  var WD = ['일', '월', '화', '수', '목', '금', '토'];
  function fmtDate(d, withDay) {
    return (d.getUTCMonth() + 1) + '.' + d.getUTCDate() + (withDay ? '(' + WD[d.getUTCDay()] + ')' : '');
  }

  /* ------------------------------------------------------------------ *
   * compute(data) → 날짜별 스냅샷
   *  snapshots[d] (d = 0..maxDay) : DAY d 활동까지 반영된 상태
   * ------------------------------------------------------------------ */
  function compute(raw) {
    var data = normalize(raw);
    var cfg = data.config, ppl = cfg.pointsPerLy, bhAt = cfg.blackhole.at;
    var teams = data.teams;
    var ledgerMax = data.ledger.reduce(function (m, e) { return Math.max(m, +e.day || 0); }, 0);
    var maxDay = data.publishedThrough !== null ? data.publishedThrough : ledgerMax;
    maxDay = Math.max(0, Math.min(maxDay, cfg.days + 3));

    // team → day → entries
    var byTeamDay = {};
    teams.forEach(function (t) { byTeamDay[t.id] = {}; });
    data.ledger.forEach(function (e) {
      if (!byTeamDay[e.team]) return;
      (byTeamDay[e.team][e.day] = byTeamDay[e.team][e.day] || []).push(e);
    });

    // 블랙홀 이벤트
    var bh = {};
    teams.forEach(function (t) {
      var info = { enter: null, resolve: null, outcome: null };
      data.ledger.forEach(function (e) {
        if (e.team !== t.id) return;
        if (e.type === 'bh_enter' && info.enter === null) info.enter = +e.day;
        if ((e.type === 'bh_escape' || e.type === 'bh_fail') && info.resolve === null) {
          info.resolve = +e.day; info.outcome = e.type === 'bh_escape' ? 'escaped' : 'failed';
        }
      });
      bh[t.id] = info;
    });

    var snapshots = [];
    var running = {}, study = {}, cats = {};
    teams.forEach(function (t) {
      running[t.id] = 0; study[t.id] = [];
      cats[t.id] = { soloH: 0, notes: 0, bonus: 0, pvp: 0, loot: 0, penalty: 0, other: 0 };
    });
    var goalReachedBy = null;

    for (var d = 0; d <= maxDay; d++) {
      var rows = teams.map(function (t) {
        var list = (byTeamDay[t.id][d] || []);
        var gained = 0, studyPts = 0;
        var c = cats[t.id];
        list.forEach(function (e) {
          var p = entryPoints(e), ty = TYPES[e.type] || {};
          gained += p;
          if (ty.study) studyPts += p;
          if (e.type === 'study_solo') c.soloH += +e.qty || 0;
          else if (e.type === 'note') c.notes += +e.qty || 1;
          else if (e.type === 'pvp') c.pvp += p;
          else if (e.type === 'pvp_loot') c.loot += p;
          else if (e.type.indexOf('penalty') === 0) c.penalty += p;
          else if (ty.group === '팀 보너스' || ty.group === '특별 이벤트') c.bonus += p;
          else c.other += p;
        });
        running[t.id] += gained;
        study[t.id][d] = studyPts;

        var points = running[t.id];
        var rawLy = points / ppl;
        var b = bh[t.id], state = 'none', progress = 0;
        if (b.enter !== null && d >= b.enter) {
          if (b.resolve !== null && d >= b.resolve) state = b.outcome;
          else {
            state = 'trapped';
            for (var k = b.enter + 1; k <= d; k++) progress += study[t.id][k] || 0;
          }
        }
        var display = state === 'trapped' ? Math.min(rawLy, bhAt) : rawLy;
        return {
          id: t.id, team: t, points: points, rawLy: round1(rawLy), ly: round1(display),
          gainedPts: gained, entries: list, bh: state,
          bhProgress: progress / ppl, bhNeed: cfg.blackhole.escapePoints / ppl,
          pendingLy: round1(rawLy - display),
          cats: JSON.parse(JSON.stringify(cats[t.id]))
        };
      });

      // 순위 (표시 거리 → 누적 포인트 → 팀 번호)
      var sorted = rows.slice().sort(function (a, b) {
        return (b.ly - a.ly) || (b.points - a.points) || (a.team.no - b.team.no);
      });
      sorted.forEach(function (r, i) {
        var prev = sorted[i - 1];
        r.rank = (prev && prev.ly === r.ly && prev.points === r.points) ? prev.rank : i + 1;
      });

      var prevSnap = snapshots[d - 1];
      var events = [];
      rows.forEach(function (r) {
        var p = prevSnap ? prevSnap.byId[r.id] : null;
        r.deltaLy = round1(r.ly - (p ? p.ly : 0));
        r.rankDelta = p ? p.rank - r.rank : 0;
        r.remaining = Math.max(0, round1(cfg.goal - r.ly));
        r.zone = zoneAt(data.zones, r.ly);
        if (d === 0) return;

        // 구역 통과/도착
        var from = p ? p.ly : 0, crossed = data.zones.filter(function (z) {
          return z.d > 0 && z.d > from && z.d <= r.ly && !z.secret;
        });
        var firstGoal = !goalReachedBy && r.ly >= cfg.goal;
        if (firstGoal) goalReachedBy = r.id;
        // 하루에 여러 구역을 지나도 팀당 한 줄: "1팀, 카페인 행성·소행성 지대 지나 지식의 행성 도착"
        if (crossed.length) {
          var dest = crossed[crossed.length - 1], via = crossed.slice(0, -1).map(function (z) { return z.ko; });
          var atGoal = dest.d >= cfg.goal;
          events.push({ team: r.team, kind: atGoal ? 'goal' : 'zone',
            text: teamLabel(r.team) + ', ' + (via.length ? via.join('·') + ' 지나 ' : '') + dest.ko + (atGoal && firstGoal ? ' 최초 착륙!' : ' 도착') });
        }

        // 원장 기반 이벤트
        r.entries.forEach(function (e) {
          var ty = TYPES[e.type];
          if (!ty || !ty.log) return;
          var text = teamLabel(r.team) + ', ';
          if (e.type === 'planet_first' || e.type === 'planet_mission') text += e.target ? e.target + ' ' + ty.logT : ty.log;
          else if (e.type === 'event') text += (e.target || ty.log);
          else if (e.type === 'pvp' || e.type === 'pvp_loot') text += ty.log + (e.target ? ' (' + e.target + ')' : '');
          else text += ty.log;
          var ly = entryPoints(e) / ppl;
          if (ly) text += ' (' + (ly > 0 ? '+' : '') + fmtLy(ly) + '광년)';
          events.push({ team: r.team, kind: e.type.indexOf('bh_') === 0 ? 'blackhole' : (ly < 0 ? 'minus' : 'bonus'), text: text });
        });
      });

      var notes = [].concat(data.notes[d] || data.notes[String(d)] || []).map(function (n) {
        return { team: null, kind: 'note', text: n };
      });
      events = events.concat(notes);

      var byId = {};
      rows.forEach(function (r) { byId[r.id] = r; });
      var revealed = rows.some(function (r) { return r.bh !== 'none'; });
      var leader = sorted[0] || null;

      snapshots.push({
        day: d, date: d > 0 ? dayDate(cfg, d) : dayDate(cfg, 0),
        rows: sorted, byId: byId, events: events, revealed: revealed,
        leader: leader,
        totalLy: round1(rows.reduce(function (s, r) { return s + Math.max(0, r.ly); }, 0)),
        dayLy: round1(rows.reduce(function (s, r) { return s + r.deltaLy; }, 0))
      });
    }

    // 팀별 일자 히스토리
    var history = {};
    teams.forEach(function (t) { history[t.id] = snapshots.map(function (s) { return s.byId[t.id].ly; }); });

    return { data: data, config: cfg, zones: data.zones, teams: teams, snapshots: snapshots, maxDay: maxDay, history: history, blackholes: bh };
  }

  function zoneAt(zones, ly) {
    var z = zones[0];
    for (var i = 0; i < zones.length; i++) if (zones[i].d <= ly) z = zones[i];
    return z;
  }

  /* ------------------------------------------------------------------ *
   * validate(data, entry) → 경고 메시지 배열 (운영 도구 입력 검증)
   * ------------------------------------------------------------------ */
  function norm(s) { return String(s || '').replace(/\s+/g, '').toLowerCase(); }
  function validate(raw, e) {
    var data = normalize(raw), w = [], t = TYPES[e.type];
    if (!t) return ['알 수 없는 활동 유형입니다.'];
    var team = data.teams.filter(function (x) { return x.id === e.team; })[0];
    if (!team) w.push('팀을 선택하세요.');
    if (!(e.day >= 1 && e.day <= data.config.days)) w.push('DAY는 1~' + data.config.days + ' 사이여야 합니다.');
    if (t.unit) {
      var q = +e.qty;
      if (!(q > 0)) w.push('수량을 입력하세요.');
      else if (Math.abs(q / t.step - Math.round(q / t.step)) > 1e-9) w.push(t.unit + ' 단위는 ' + t.step + ' 단위로만 인정됩니다. (30분 단위)');
    }
    if (t.member && !e.member) w.push('팀원을 선택하세요. (1인당 하루 한도 확인용)');
    var same = data.ledger.filter(function (x) { return x.team === e.team && x.type === e.type && x.id !== e.id; });
    if (t.cap && e.member) {
      var used = same.filter(function (x) { return x.member === e.member && +x.day === +e.day; })
        .reduce(function (s, x) { return s + (+x.qty || 0); }, 0);
      if (used + (+e.qty || 0) > t.cap) w.push(e.member + ' 님의 DAY ' + e.day + ' ' + t.label + ' 한도 초과: 기존 ' + used + t.unit + ' + ' + (e.qty || 0) + t.unit + ' > ' + t.cap + t.unit);
    }
    if (t.once === 'event' && same.length) w.push(t.label + '은(는) 대회 기간 1회만 인정됩니다. (이미 DAY ' + same[0].day + '에 지급)');
    if (t.once === 'day' && same.some(function (x) { return +x.day === +e.day; })) w.push(t.label + '은(는) 하루 1회만 인정됩니다.');
    if (t.subject && e.member) {
      var subj = norm(e.target);
      if (!subj) w.push('과목명을 입력하세요. (필기본은 전공과목당 1건만 인정)');
      else {
        var dupNote = same.filter(function (x) { return x.member === e.member && norm(x.target) === subj; })[0];
        if (dupNote) w.push(e.member + ' 님은 ' + e.target.trim() + ' 필기본을 이미 DAY ' + dupNote.day + '에 제출했습니다. (같은 과목은 1건만 인정)');
      }
    }
    if (t.once === 'target') {
      if (!e.target) w.push('행성 이름을 입력하세요.');
      else if (same.some(function (x) { return (x.target || '').trim() === e.target.trim(); })) w.push(e.target + ' — 동일 행성 보상은 팀당 1회만 지급됩니다.');
    }
    if (t.max && same.length >= t.max) w.push(t.label + '은(는) 팀당 최대 ' + t.max + '회입니다. (현재 ' + same.length + '회)');
    if (t.custom && !(+e.pts)) w.push('포인트를 입력하세요. (감점은 음수)');
    if (e.type === 'bh_escape' || e.type === 'bh_fail') {
      var enter = data.ledger.filter(function (x) { return x.team === e.team && x.type === 'bh_enter'; })[0];
      if (!enter) w.push('블랙홀 진입 기록이 없습니다.');
      else if (+e.day < +enter.day) w.push('탈출일이 진입일보다 빠릅니다.');
      var other = data.ledger.some(function (x) { return x.team === e.team && (x.type === 'bh_escape' || x.type === 'bh_fail') && x.id !== e.id; });
      if (other) w.push('이미 블랙홀 결과가 기록되어 있습니다.');
    }
    if (e.type === 'pvp') {
      if (!e.from) w.push('신고한 팀을 선택하세요. (신고한 팀에 +50점이 함께 들어갑니다)');
      else if (e.from === e.team) w.push('적발된 팀과 신고한 팀이 같습니다.');
    }
    return w;
  }

  /* ------------------------------------------------------------------ *
   * checkData(data) → { errors, warnings }
   *  게시 전 데이터 검사 (운영 도구 [바로 게시]와 자동 검사(tests/)가 함께 사용)
   *  errors   : 사이트가 깨지거나 점수가 틀어지는 문제 → 게시를 막는다
   *  warnings : 규칙상 확인이 필요한 항목 (운영자가 경고를 무시하고 넣은 기록 등) → 알리기만 한다
   * ------------------------------------------------------------------ */
  function isISO(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var d = new Date(s + 'T00:00:00Z');
    return !isNaN(d) && d.toISOString().slice(0, 10) === s;
  }
  function isoAddDays(iso, n) { var d = parseISO(iso); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  function uniq(list) { var seen = {}; return list.filter(function (x) { if (seen[x]) return false; seen[x] = 1; return true; }); }

  function checkData(raw) {
    var errors = [], warnings = [];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { errors: ['데이터가 비어 있거나 형식이 잘못되었습니다.'], warnings: [] };
    ['teams', 'ledger'].forEach(function (k) { if (raw[k] !== undefined && !Array.isArray(raw[k])) errors.push(k + ' 항목은 목록이어야 합니다.'); });
    if (raw.config !== undefined && (typeof raw.config !== 'object' || Array.isArray(raw.config))) errors.push('config 항목 형식이 잘못되었습니다.');
    if (errors.length) return { errors: errors, warnings: warnings };
    var data = normalize(raw), c = data.config;

    // 대회 설정
    if (!isISO(c.startDate)) errors.push('DAY 01 날짜 형식이 잘못되었습니다: ' + c.startDate);
    if (c.startTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(c.startTime)) errors.push('출발 시각은 HH:MM 형식이어야 합니다: ' + c.startTime);
    if (!(c.days >= 1 && c.days <= 30 && c.days % 1 === 0)) errors.push('활동 일수는 1~30 사이 정수여야 합니다: ' + c.days);
    if (!(c.goal > 0)) errors.push('목적지 광년이 잘못되었습니다: ' + c.goal);
    if (!(c.pointsPerLy > 0)) errors.push('광년 환산 기준(pointsPerLy)이 잘못되었습니다.');
    var sch = c.schedule || {}, keys = ['recruitStart', 'recruitEnd', 'matching', 'finalReview', 'results'];
    var LBL = { recruitStart: '모집 시작', recruitEnd: '모집 마감', matching: '팀 매칭 발표', finalReview: '최종 검수', results: '결과 발표' };
    var badDate = false;
    keys.forEach(function (k) { if (!isISO(sch[k])) { errors.push('일정(' + LBL[k] + ') 날짜 형식이 잘못되었습니다: ' + sch[k]); badDate = true; } });
    if (!badDate && isISO(c.startDate) && c.days >= 1) {
      var end = isoAddDays(c.startDate, c.days - 1);
      if (sch.recruitStart > sch.recruitEnd) warnings.push('모집 시작일이 모집 마감일보다 늦습니다.');
      if (sch.matching > c.startDate) warnings.push('팀 매칭 발표가 레이스 시작보다 늦습니다.');
      if (sch.finalReview <= end) warnings.push('최종 검수일(' + sch.finalReview + ')이 레이스 마지막 날(' + end + ')보다 빠르거나 같습니다.');
      if (sch.results < sch.finalReview) warnings.push('결과 발표일이 최종 검수일보다 빠릅니다.');
    }
    if (data.publishedThrough !== null && !(data.publishedThrough >= 0 && data.publishedThrough <= c.days && data.publishedThrough % 1 === 0))
      errors.push('공개 범위(DAY ' + data.publishedThrough + ')가 0~' + c.days + ' 범위를 벗어났습니다.');

    // 팀
    var ids = {}, nos = {}, names = {};
    data.teams.forEach(function (t, i) {
      if (!t || typeof t !== 'object') { errors.push((i + 1) + '번째 팀 형식이 잘못되었습니다.'); return; }
      var lbl = t.no ? t.no + '팀' : (i + 1) + '번째 팀';
      if (!t.id) errors.push(lbl + ': 팀 id가 없습니다.');
      else if (ids[t.id]) errors.push(lbl + ': 팀 id가 다른 팀과 겹칩니다 (' + t.id + ').');
      else ids[t.id] = t;
      if (!(t.no >= 1 && t.no % 1 === 0)) errors.push(lbl + ': 팀 번호가 잘못되었습니다 (' + t.no + ').');
      else if (nos[t.no]) warnings.push(t.no + '팀 번호를 두 팀이 같이 쓰고 있습니다.');
      else nos[t.no] = 1;
      if (t.members !== undefined && !Array.isArray(t.members)) { errors.push(lbl + ': 팀원 목록 형식이 잘못되었습니다.'); return; }
      var ms = (t.members || []).filter(function (m) { return m && m.name; });
      if (!ms.length) warnings.push(lbl + ': 팀원이 없습니다.');
      ms.forEach(function (m) {
        if (names[m.name]) warnings.push(m.name + ' 님이 ' + names[m.name] + '과 ' + lbl + '에 모두 있습니다.');
        else names[m.name] = lbl;
      });
      if (t.ship && !SHIPS.some(function (sh) { return sh.id === t.ship; })) warnings.push(lbl + ': 알 수 없는 탐사선입니다 (' + t.ship + ').');
      if (t.color && !/^#[0-9a-f]{6}$/i.test(t.color)) warnings.push(lbl + ': 팀 색 형식이 잘못되었습니다 (' + t.color + ').');
    });

    // 원장
    var eids = {}, pairs = {};
    data.ledger.forEach(function (e, i) {
      if (!e || typeof e !== 'object') { errors.push('기록 #' + (i + 1) + ': 형식이 잘못되었습니다.'); return; }
      var ty = TYPES[e.type], team = ids[e.team];
      var at = 'DAY ' + e.day + ' ' + (team ? teamLabel(team) : (e.team || '?')) + ' ' + (ty ? ty.label : (e.type || '?'));
      if (!e.id) errors.push(at + ': 기록 id가 없습니다.');
      else if (eids[e.id]) errors.push(at + ': 기록 id가 겹칩니다 (' + e.id + ').');
      else eids[e.id] = 1;
      if (!ty) { errors.push(at + ': 알 수 없는 활동 유형입니다.'); return; }
      if (!team) errors.push(at + ': 등록되지 않은 팀의 기록입니다 (' + e.team + ').');
      if (!(+e.day >= 1 && +e.day <= c.days && +e.day % 1 === 0)) errors.push(at + ': 활동일이 DAY 1~' + c.days + ' 범위를 벗어났습니다.');
      if (ty.unit && !(+e.qty > 0)) errors.push(at + ': 수량이 없습니다.');
      if (e.pts !== undefined && (typeof e.pts !== 'number' || !isFinite(e.pts))) errors.push(at + ': 점수 형식이 잘못되었습니다 (' + e.pts + ').');
      else if (!ty.custom && typeof e.pts === 'number') {
        var expect = Math.round(ty.per * (ty.unit ? (+e.qty || 0) : 1));
        if (e.pts !== expect) warnings.push(at + ': 저장된 점수(' + e.pts + '점)가 현재 규칙(' + expect + '점)과 다릅니다.');
      }
      if (e.pair) (pairs[e.pair] = pairs[e.pair] || []).push(e.type);
      if (team) validate(data, e).forEach(function (w) { warnings.push(at + ': ' + w); });
    });
    Object.keys(pairs).forEach(function (k) {
      var p = pairs[k];
      if (p.length !== 2 || p.indexOf('pvp') < 0 || p.indexOf('pvp_loot') < 0) warnings.push('PVP 적발·신고 기록의 짝이 맞지 않습니다 (' + k + ').');
    });

    // 시상 설정
    var aw = c.awards || {};
    [].concat(aw.first || [], aw.second || []).forEach(function (id) { if (!ids[id]) errors.push('시상 설정에 등록되지 않은 팀이 있습니다 (' + id + ').'); });
    if (aw.bestNote && aw.bestNote.team && !ids[aw.bestNote.team]) errors.push('우수 필기본 수상 팀이 등록되어 있지 않습니다.');
    else if (aw.bestNote && aw.bestNote.member && memberStudyH(raw.ledger, aw.bestNote.team, aw.bestNote.member) < BEST_NOTE_MIN_H)
      warnings.push('우수 필기본 수상자(' + aw.bestNote.member + ')의 누적 개인 공부가 ' + BEST_NOTE_MIN_H + '시간 미만입니다.');
    [].concat(aw.first || []).forEach(function (id) { if ([].concat(aw.second || []).indexOf(id) >= 0 && ids[id]) warnings.push(teamLabel(ids[id]) + '이(가) 우승과 준우승에 모두 지정되어 있습니다.'); });

    // 실제로 순위를 계산해 본다
    if (!errors.length) {
      try {
        compute(raw).snapshots.forEach(function (s) {
          s.rows.forEach(function (r) { if (!isFinite(r.points) || !isFinite(r.ly)) throw new Error(teamLabel(r.team) + ' DAY ' + s.day + ' 점수가 숫자가 아닙니다'); });
        });
      } catch (err) { errors.push('순위 계산 중 오류: ' + err.message); }
    }
    return { errors: uniq(errors), warnings: uniq(warnings) };
  }

  /* ------------------------------------------------------------------ *
   * awards(model) → 최종 시상 결과
   *  config.awards 에 운영자가 지정한 값이 있으면 그것을, 없으면 마지막 공개일의 순위를 쓴다.
   *  공동 1위가 나오면 준우승은 자동으로 정하지 않는다 (운영진이 지정)
   * ------------------------------------------------------------------ */
  // 우수 필기본 자격: 대회 기간 누적 개인 공부 BEST_NOTE_MIN_H시간 이상 (학생회 규칙, 2026-12-08)
  var BEST_NOTE_MIN_H = 30;
  function memberStudyH(ledger, team, member) {
    return [].concat(ledger || []).filter(function (e) { return e.type === 'study_solo' && e.team === team && e.member === member; })
      .reduce(function (a, e) { return a + (+e.qty || 0); }, 0);
  }
  function awards(model) {
    var cfg = model.config, a = cfg.awards || {}, snap = model.snapshots[model.maxDay];
    var out = { day: model.maxDay, first: [], second: [], bestNote: null, hold: !!a.hold, manual: { first: false, second: false },
      prizes: cfg.prizes || DEFAULT_CONFIG.prizes };
    if (!snap || !model.maxDay || !snap.rows.length) return out;
    function pick(ids) { return [].concat(ids || []).map(function (id) { return snap.byId[id]; }).filter(Boolean); }
    var mf = pick(a.first), ms = pick(a.second);
    out.manual.first = mf.length > 0; out.manual.second = ms.length > 0;
    out.first = mf.length ? mf : snap.rows.filter(function (r) { return r.rank === 1; });
    if (ms.length) out.second = ms;
    else if (out.first.length === 1) {
      var rest = snap.rows.filter(function (r) { return out.first.indexOf(r) < 0; });
      if (rest.length) out.second = rest.filter(function (r) { return r.rank === rest[0].rank; });
    }
    var bn = a.bestNote;
    if (bn && bn.team) {
      var team = model.teams.filter(function (t) { return t.id === bn.team; })[0];
      if (team) out.bestNote = { team: team, member: bn.member || '', subject: bn.subject || '' };
    }
    return out;
  }

  /* 카카오톡 오픈채팅방용 일일 항해 일지 */
  function dailyLogText(model, day) {
    var s = model.snapshots[day], cfg = model.config;
    if (!s) return '';
    var medals = ['🥇', '🥈', '🥉'];
    var lines = ['🚀 학점스텔라 — OUTLIER SPACE RACE', '', 'DAY ' + pad2(day) + ' · ' + fmtDate(dayDate(cfg, day), true) + ' — 우주 탐사 항해 일지', ''];
    s.rows.forEach(function (r) {
      // 아직 출발하지 못한 팀(0광년)에는 메달·순위를 붙이지 않는다 (첫날 모두 🥇가 되는 것 방지)
      var m = r.ly === 0 ? '·' : (r.ly > 0 && r.rank <= 3 ? medals[r.rank - 1] : r.rank + '위');
      lines.push(m + ' ' + teamFull(r.team) + ': ' + fmtLy(r.ly) + '광년' + (r.bh === 'trapped' ? ' 🕳️' : ''));
    });
    lines.push('', 'DAY ' + pad2(day) + ' 탐사 기록');
    if (s.events.length) s.events.forEach(function (e) { lines.push('- ' + e.text); });
    else lines.push('- 고요한 우주… 특이사항 없음');
    var last = day >= cfg.days;
    lines.push('');
    if (!last) lines.push('인증 마감: 오늘 23:59', '다음 탐사 현황 공개: 마감 직후 자정', '');
    else lines.push('모든 활동 인증이 마감되었습니다.', '최종 결과 발표: ' + fmtDate(parseISO(cfg.schedule.results), true), '');
    if (s.leader) {
      var rem = round1(cfg.goal - s.leader.ly);
      var tops = s.rows.filter(function (r) { return r.rank === 1; }).map(function (r) { return teamLabel(r.team); }).join('·');
      if (rem <= 0) lines.push('선두 ' + tops + ', 종강 행성 도달 완료!');
      else if (s.leader.ly > 0) lines.push('선두 ' + tops + ', 종강 행성까지 ' + fmtLy(rem) + '광년 남음.');
      else lines.push('종강 행성까지 ' + fmtLy(rem) + '광년.');
    }
    if (cfg.links.site) lines.push('', '🛰 실시간 탐사 지도: ' + cfg.links.site);
    lines.push('', 'GOOD LUCK, OUTLIERS.');
    return lines.join('\n');
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function parseISO(s) { var p = s.split('-').map(Number); return new Date(Date.UTC(p[0], p[1] - 1, p[2])); }

  root.Race = {
    TYPES: TYPES, ZONES: ZONES, SHIPS: SHIPS, shipOf: shipOf, DEFAULT_CONFIG: DEFAULT_CONFIG,
    normalize: normalize, compute: compute, validate: validate, entryPoints: entryPoints, checkData: checkData, awards: awards, memberStudyH: memberStudyH, BEST_NOTE_MIN_H: BEST_NOTE_MIN_H, isISO: isISO,
    dailyLogText: dailyLogText, teamLabel: teamLabel, teamFull: teamFull,
    fmtLy: fmtLy, fmtPts: fmtPts, fmtDate: fmtDate, dayDate: dayDate, parseISO: parseISO, pad2: pad2, round1: round1
  };
})(typeof window !== 'undefined' ? window : globalThis);
