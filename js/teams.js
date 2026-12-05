/*!
 * OUTLIER SPACE RACE — 팀 편성 도구 (운영 도구 전용)
 *  - 미리 정해둔 팀 입력 파싱
 *  - 나머지 참가자를 학년 상관없이 3명씩 랜덤 편성 (팀장 1명 + 팀원 2명)
 *  - 팀장 표시: 이름 앞뒤에 "팀장" 또는 * ★ — 미리 정한 팀은 표시가 없으면 맨 앞 사람이 팀장
 *  - 카카오톡 공지용 팀 매칭 발표 문구
 */
(function (root) {
  'use strict';

  /* 학번·학년·괄호 메모를 걷어내고 남은 첫 단어를 이름으로 */
  function cleanName(s) {
    var tokens = String(s || '')
      .replace(/\((.*?)\)|\[(.*?)\]/g, ' ')
      .replace(/[1-4]\s*학년|[A-Za-z가-힣]?\s*분반/g, ' ')
      .replace(/[:：]/g, ' ')
      .trim().split(/\s+/);
    for (var i = 0; i < tokens.length; i++) if (tokens[i] && !/^[\d\-_.]+$/.test(tokens[i])) return tokens[i];
    return '';
  }
  var LEAD = /팀장|[*★]/;
  function isLead(s) { return LEAD.test(String(s || '')); }
  function dropLead(s) { return String(s || '').replace(/[(\[]\s*팀장\s*[)\]]|팀장|[*★]/g, ' '); }
  function stripNumbering(line) { return line.replace(/^\s*\d+\s*(팀)?\s*[.):：]\s*/, '').trim(); }

  /* 한 줄에 한 명: "이름", "3. 이름", "20251234 이름 1학년", 엑셀에서 붙여넣은 "이름<TAB>학번" */
  function parsePeople(text) {
    var people = [], seen = {}, dup = [];
    String(text || '').split(/\r?\n/).forEach(function (line) {
      line = stripNumbering(line);
      if (!line) return;
      var name = cleanName(dropLead(line).replace(/[\t,，]/g, ' '));
      if (!name) return;
      if (seen[name]) { dup.push(name); return; }
      seen[name] = true;
      people.push(isLead(line) ? { name: name, lead: true } : { name: name });
    });
    return { people: people, duplicates: dup };
  }

  /* 한 줄에 한 팀: "도윤, 하은, 지호" (쉼표·띄어쓰기 모두 가능) */
  function parseFixedTeams(text) {
    var teams = [], warnings = [];
    String(text || '').split(/\r?\n/).forEach(function (line, i) {
      line = stripNumbering(line);
      if (!line) return;
      var tokens = /[,，/·\t]/.test(line) ? line.split(/[,，/·\t]/) : line.split(/\s+/);
      var members = [], pending = false;
      tokens.forEach(function (t) {
        var name = cleanName(dropLead(t)), lead = isLead(t);
        if (!name) {   // "팀장"만 따로 떨어진 경우: 앞 사람(없으면 다음 사람)에게 붙인다
          if (lead) { if (members.length) members[members.length - 1].lead = true; else pending = true; }
          return;
        }
        members.push({ name: name, lead: lead || pending }); pending = false;
      });
      if (!members.length) return;
      if (members.length !== 3) warnings.push((i + 1) + '번째 줄은 ' + members.length + '명입니다.');
      var leads = members.filter(function (m) { return m.lead; });
      if (leads.length > 1) warnings.push((i + 1) + '번째 줄에 팀장이 ' + leads.length + '명이라 ' + leads[0].name + ' 님만 팀장으로 했어요.');
      teams.push(withLeader(members, leads[0]));
    });
    return { teams: teams, warnings: warnings };
  }

  /* 팀장을 맨 앞에 두고 role 표시 (나머지는 팀원) */
  function withLeader(list, leader) {
    leader = leader || list[0];
    return [leader].concat(list.filter(function (m) { return m !== leader; })).map(function (m, i) {
      return i === 0 ? { name: m.name, role: '팀장' } : { name: m.name };
    });
  }
  function leaderOf(team) {
    var ms = (team.members || []).filter(function (m) { return m.name; });
    return ms.filter(function (m) { return m.role === '팀장'; })[0] || ms[0] || null;
  }

  /* 공정한 난수 (crypto 우선, 모듈로 편향 제거) */
  function randInt(n) {
    var c = root.crypto;
    if (c && c.getRandomValues) {
      var u = new Uint32Array(1), lim = Math.floor(4294967296 / n) * n;
      do { c.getRandomValues(u); } while (u[0] >= lim);
      return u[0] % n;
    }
    return Math.floor(Math.random() * n);
  }
  function shuffle(list, rand) {
    var a = list.slice();
    rand = rand || randInt;
    for (var i = a.length - 1; i > 0; i--) {
      var j = rand(i + 1), t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  /*
   * makeTeams(people, { size: 3, leftover: 'hold' | 'spread' }, rand)
   *  leftover : 3으로 나누어떨어지지 않을 때 남는 인원 처리
   *             hold   = 대기 명단으로 남김 (팀 인원 동일 원칙)
   *             spread = 새로 만든 팀에 1명씩 추가 (4명 팀)
   */
  function makeTeams(people, opts, rand) {
    opts = opts || {};
    var size = opts.size || 3, T = Math.floor(people.length / size), warnings = [];
    if (T === 0) return { teams: [], hold: people.slice(), warnings: [size + '명 이상이어야 팀을 만들 수 있어요.'] };
    // 팀장 지원자를 팀마다 1명씩 먼저 배정하고, 나머지를 무작위로 채운다
    var cands = shuffle(people.filter(function (p) { return p.lead; }), rand);
    var leaders = cands.slice(0, T), extra = cands.slice(T).map(function (p) { return { name: p.name }; });
    var rest = shuffle(people.filter(function (p) { return !p.lead; }).concat(extra), rand), teams = [];
    for (var t = 0; t < T; t++) teams.push(leaders[t] ? [leaders[t]] : []);
    var k = 0;
    teams.forEach(function (tm) { while (tm.length < size) tm.push(rest[k++]); });
    var hold = rest.slice(k);
    if (cands.length && cands.length < T) warnings.push('팀장 지원자가 ' + cands.length + '명이라 ' + (T - cands.length) + '개 팀은 팀장을 무작위로 정했어요.');
    if (cands.length > T) warnings.push('팀장 지원자 중 ' + (cands.length - T) + '명은 팀원으로 들어갔어요.');
    if (hold.length && opts.leftover === 'spread') {
      var idx = shuffle(teams.map(function (_, i) { return i; }), rand);
      hold.forEach(function (p, i) { teams[idx[i % T]].push(p); });
      warnings.push(hold.length + '명이 남아 ' + Math.min(hold.length, T) + '개 팀이 ' + (size + 1) + '명이 됐어요.');
      hold = [];
    } else if (hold.length) {
      warnings.push(hold.length + '명이 남았어요. 확정 후 팀 카드에 직접 넣거나 "4명 팀" 옵션으로 다시 섞으세요.');
    }
    return { teams: teams.map(function (tm) { return withLeader(tm, tm[0]); }), hold: hold, warnings: warnings };
  }

  function announceText(teams, cfg) {
    var lines = ['📣 학점스텔라 팀 매칭 발표', ''];
    teams.slice().sort(function (a, b) { return a.no - b.no; }).forEach(function (t) {
      var ms = (t.members || []).filter(function (m) { return m.name; }), ld = leaderOf(t);
      lines.push('🚀 ' + t.no + '팀' + (t.name ? ' ' + t.name : '') + ': ' +
        (ld ? '👑 ' + ld.name + '(팀장)' : '') + ms.filter(function (m) { return m !== ld; }).map(function (m) { return ' · ' + m.name; }).join(''));
    });
    lines.push('', '팀장을 중심으로 팀원끼리 인사 나누고, 팀명과 슬로건을 정해서 오픈채팅방에 올려주세요! (+2광년)',
      '🛸 탐사선도 사이트 격납고에서 골라 함께 알려주세요. (한 팀에 한 대, 먼저 말한 팀 우선)');
    if (cfg && cfg.startDate) {
      var p = cfg.startDate.split('-').map(Number), d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
      lines.push('⏰ 출발: ' + p[1] + '.' + p[2] + '(' + '일월화수목금토'.charAt(d.getUTCDay()) + ') ' + (cfg.startTime || '00:00'));
    }
    if (cfg && cfg.links && cfg.links.site) lines.push('🛰 탐사 지도: ' + cfg.links.site);
    lines.push('', 'GOOD LUCK, OUTLIERS.');
    return lines.join('\n');
  }

  root.RaceTeams = {
    parsePeople: parsePeople, parseFixedTeams: parseFixedTeams, makeTeams: makeTeams,
    announceText: announceText, shuffle: shuffle, withLeader: withLeader, leaderOf: leaderOf
  };
})(typeof window !== 'undefined' ? window : globalThis);
