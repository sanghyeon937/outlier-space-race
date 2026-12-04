/*!
 * OUTLIER SPACE RACE — 팀 편성 도구 (운영 도구 전용)
 *  - 미리 정해둔 팀 입력 파싱
 *  - 나머지 참가자를 학년 상관없이 3명씩 랜덤 편성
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
  function stripNumbering(line) { return line.replace(/^\s*\d+\s*(팀)?\s*[.):：]\s*/, '').trim(); }

  /* 한 줄에 한 명: "이름", "3. 이름", "20251234 이름 1학년", 엑셀에서 붙여넣은 "이름<TAB>학번" */
  function parsePeople(text) {
    var people = [], seen = {}, dup = [];
    String(text || '').split(/\r?\n/).forEach(function (line) {
      line = stripNumbering(line);
      if (!line) return;
      var name = cleanName(line.replace(/[\t,，]/g, ' '));
      if (!name) return;
      if (seen[name]) { dup.push(name); return; }
      seen[name] = true;
      people.push({ name: name });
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
      var members = tokens.map(function (t) { return { name: cleanName(t) }; }).filter(function (m) { return m.name; });
      if (!members.length) return;
      if (members.length !== 3) warnings.push((i + 1) + '번째 줄은 ' + members.length + '명입니다.');
      teams.push(members);
    });
    return { teams: teams, warnings: warnings };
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
    var all = shuffle(people, rand), teams = [];
    for (var t = 0; t < T; t++) teams.push(all.slice(t * size, t * size + size));
    var hold = all.slice(T * size);
    if (hold.length && opts.leftover === 'spread') {
      var idx = shuffle(teams.map(function (_, i) { return i; }), rand);
      hold.forEach(function (p, i) { teams[idx[i % T]].push(p); });
      warnings.push(hold.length + '명이 남아 ' + Math.min(hold.length, T) + '개 팀이 ' + (size + 1) + '명이 됐어요.');
      hold = [];
    } else if (hold.length) {
      warnings.push(hold.length + '명이 남았어요. 확정 후 팀 카드에 직접 넣거나 "4명 팀" 옵션으로 다시 섞으세요.');
    }
    return { teams: teams, hold: hold, warnings: warnings };
  }

  function announceText(teams) {
    var lines = ['📣 학점스텔라 팀 매칭 발표', ''];
    teams.slice().sort(function (a, b) { return a.no - b.no; }).forEach(function (t) {
      var ms = (t.members || []).filter(function (m) { return m.name; });
      lines.push('🚀 ' + t.no + '팀' + (t.name ? ' ' + t.name : '') + ': ' + ms.map(function (m) { return m.name; }).join(' · '));
    });
    lines.push('', '팀원끼리 인사 나누고, 팀명과 슬로건을 정해서 오픈채팅방에 올려주세요! (+2광년)', '', 'GOOD LUCK, OUTLIERS.');
    return lines.join('\n');
  }

  root.RaceTeams = {
    parsePeople: parsePeople, parseFixedTeams: parseFixedTeams, makeTeams: makeTeams,
    announceText: announceText, shuffle: shuffle
  };
})(typeof window !== 'undefined' ? window : globalThis);
