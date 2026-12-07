/*!
 * OUTLIER SPACE RACE — 운영 보조 로직 (운영 도구 admin.js 와 자동 검사 tests/ 가 함께 사용)
 *  1) race.js 텍스트 ↔ 데이터
 *  2) 게시 기준점(base) · 게시 안 된 변경 비교 · 다른 기기에서 게시한 내용과 합치기(3-way merge)
 *  3) 정산·보고용 엑셀(.xlsx) 만들기 — 외부 라이브러리 없이
 *  4) GitHub 저장소에 data/race.js 바로 게시 (GitHub REST API)
 */
(function (root) {
  'use strict';
  var R = root.Race;

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  /* ============================ 1) race.js ============================ */
  var HEADER = '/* OUTLIER SPACE RACE — 공식 데이터\n' +
    ' * 이 파일은 운영 도구(admin.html)의 [바로 게시] 또는 [race.js 내보내기]로 만듭니다. 직접 고치지 마세요.\n */\n';
  // race.js에는 운영 데이터만 쓴다. 행성 지도(zones)는 코드(engine.js)에 있으므로 빼서, 옛 지도가 다시 실리지 않게 한다
  function toRaceJs(data) {
    var out = clone(data || {}); delete out.zones;
    return HEADER + 'window.RACE_DATA = ' + JSON.stringify(out, null, 2) + ';\n';
  }
  function parseRaceJs(text) {
    text = String(text == null ? '' : text);
    var s = text.indexOf('{'), e = text.lastIndexOf('}');
    if (s < 0 || e < s) throw new Error('race.js 형식이 아닙니다.');
    var obj = JSON.parse(text.slice(s, e + 1));
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('race.js 형식이 아닙니다.');
    return obj;
  }

  /* ============================ 2) 기준점 · 비교 · 합치기 ============================ */
  // 키 순서와 상관없이 같은 내용이면 같은 문자열
  function stable(v) {
    if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
    if (v && typeof v === 'object') {
      return '{' + Object.keys(v).sort().filter(function (k) { return v[k] !== undefined; })
        .map(function (k) { return JSON.stringify(k) + ':' + stable(v[k]); }).join(',') + '}';
    }
    return JSON.stringify(v === undefined ? null : v);
  }
  function hash(v) {
    var s = stable(v), h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36) + '.' + s.length.toString(36);
  }

  /* 게시 기준점: 마지막으로 게시(또는 공식 데이터에서 시작)한 시점의 요약.
   * 작업본과 비교해 "게시 안 된 변경"을 세고, 다른 기기에서 게시한 데이터와 합칠 때 기준으로 쓴다 */
  function baseOf(data, extra) {
    var n = R.normalize(clone(data || {})), teams = {};
    n.teams.forEach(function (t) { teams[t.id] = hash(t); });
    return {
      updatedAt: n.updatedAt || null,
      ledger: n.ledger.map(function (e) { return e.id; }),
      teams: teams,
      config: hash(n.config), notes: hash(n.notes), pub: n.publishedThrough,
      sha: (extra && extra.sha) || null
    };
  }
  var EMPTY_BASE = { updatedAt: null, ledger: [], teams: {}, config: null, notes: null, pub: undefined, sha: null };
  function setOf(list) { var o = {}; (list || []).forEach(function (k) { o[k] = 1; }); return o; }

  function diff(base, data) {
    base = base || EMPTY_BASE;
    var n = R.normalize(clone(data || {})), inBase = setOf(base.ledger), cur = setOf(n.ledger.map(function (e) { return e.id; }));
    var added = n.ledger.filter(function (e) { return !inBase[e.id]; }).length;
    var removed = (base.ledger || []).filter(function (id) { return !cur[id]; }).length;
    var bt = base.teams || {}, teams = 0, curT = {};
    n.teams.forEach(function (t) { curT[t.id] = 1; if (bt[t.id] !== hash(t)) teams++; });
    Object.keys(bt).forEach(function (id) { if (!curT[id]) teams++; });
    var config = base.config !== hash(n.config), notes = base.notes !== hash(n.notes), pub = base.pub !== n.publishedThrough;
    return { added: added, removed: removed, teams: teams, config: config, notes: notes, pub: pub,
      total: added + removed + teams + (config ? 1 : 0) + (notes ? 1 : 0) + (pub ? 1 : 0) };
  }
  function describeDiff(d) {
    var out = [];
    if (d.added) out.push('기록 +' + d.added + '건');
    if (d.removed) out.push('기록 삭제 ' + d.removed + '건');
    if (d.teams) out.push('팀 정보 ' + d.teams + '개');
    if (d.pub) out.push('공개 범위');
    if (d.notes) out.push('운영진 코멘트');
    if (d.config) out.push('대회 설정');
    return out.join(' · ');
  }

  /* 게시 전 확인용: 사이트(게시본)와 비교해 바뀌는 대회 설정 항목 — 실수로 옛 설정이 실리는 것을 알아채게 */
  var CFG_LABEL = {
    startDate: 'DAY 01 날짜', startTime: '출발 시각', days: '활동 일수', scheduleRev: '',
    'schedule.recruitStart': '모집 시작일', 'schedule.recruitEnd': '모집 마감일', 'schedule.matching': '팀 매칭일',
    'schedule.finalReview': '최종 검수일', 'schedule.results': '결과 발표일',
    'links.instagram': '인스타그램 계정', 'links.openChat': '오픈채팅방 주소', 'links.site': '사이트 주소', 'links.certApi': '인증 서버 주소', certFrom: '인증 페이지 시작 DAY',
    'prizes.first': '우승 상금', 'prizes.second': '준우승 상금', 'prizes.bestNote': '우수 필기본 상금',
    'awards.first': '종합 우승', 'awards.second': '종합 준우승', 'awards.bestNote': '우수 필기본', 'awards.hold': '결과 발표 보류'
  };
  function flat(o, pre, out) {
    Object.keys(o || {}).forEach(function (k) {
      var v = o[k], p = pre ? pre + '.' + k : k;
      if (v && typeof v === 'object' && !Array.isArray(v) && !/^awards\./.test(p)) flat(v, p, out); else out[p] = v;
    });
    return out;
  }
  function configChanges(fromData, toData) {
    var A = R.normalize(clone(fromData || {})), B = R.normalize(clone(toData || {}));
    var a = flat(A.config, '', {}), b = flat(B.config, '', {}), names = {};
    A.teams.concat(B.teams).forEach(function (t) { names[t.id] = R.teamLabel(t); });
    function show(p, v) {
      if (v === undefined || v === null || v === '') return /^awards\./.test(p) ? '자동' : '(비어 있음)';
      if (v === true) return '켬'; if (v === false) return '끔';
      if (Array.isArray(v)) return v.length ? v.map(function (id) { return names[id] || id; }).join(', ') : '자동';
      if (typeof v === 'object') return v.member ? v.member + (v.subject ? ' · ' + v.subject : '') : JSON.stringify(v);
      if (typeof v === 'number' && /^prizes\./.test(p)) return v.toLocaleString('ko-KR') + '원';
      return String(v);
    }
    var out = [];
    Object.keys(a).concat(Object.keys(b).filter(function (k) { return !(k in a); })).forEach(function (p) {
      if (CFG_LABEL[p] === '' || stable(a[p]) === stable(b[p])) return;
      out.push({ path: p, label: CFG_LABEL[p] || p, from: show(p, a[p]), to: show(p, b[p]) });
    });
    return out;
  }

  /* 3-way merge: base(공통 기준점) · local(이 작업본) · remote(저장소의 최신 race.js)
   *  - 기록: 기록은 추가·삭제만 하므로 id 단위로 합친다
   *      remote에만 있고 base에 없던 기록 → 다른 기기에서 추가 → 가져옴
   *      base에 있었는데 remote에서 사라진 기록 → 다른 기기에서 삭제 → 여기서도 삭제
   *      base에 있었는데 local에서 지운 기록 → 이 기기에서 삭제 → 되살리지 않음
   *  - 팀·설정·코멘트·공개 범위: 한쪽만 바뀌었으면 바뀐 쪽, 양쪽 다 바뀌었으면 이 작업본 쪽(코멘트는 둘 다 남김) */
  function merge3(base, local, remote) {
    base = base || EMPTY_BASE;
    var L = R.normalize(clone(local || {})), M = R.normalize(clone(remote || {}));
    var inBase = setOf(base.ledger), inL = setOf(L.ledger.map(function (e) { return e.id; })), inM = setOf(M.ledger.map(function (e) { return e.id; }));
    var rep = { added: 0, removed: 0, teams: 0, config: false, notes: false, pub: false, conflicts: [] };

    var ledger = L.ledger.filter(function (e) {
      if (inBase[e.id] && !inM[e.id]) { rep.removed++; return false; }
      return true;
    });
    M.ledger.forEach(function (e) { if (!inL[e.id] && !inBase[e.id]) { ledger.push(e); rep.added++; } });

    var bt = base.teams || {}, teams = [], Lmap = {}, Mmap = {};
    L.teams.forEach(function (t) { Lmap[t.id] = t; });
    M.teams.forEach(function (t) { Mmap[t.id] = t; });
    L.teams.forEach(function (t) {
      var m = Mmap[t.id], lh = hash(t);
      if (!m) {
        if (bt[t.id]) {
          if (lh === bt[t.id]) { rep.teams++; return; }          // 다른 기기에서 삭제, 여기선 그대로 → 삭제 따라감
          rep.conflicts.push(R.teamLabel(t) + ': 다른 기기에서 삭제했지만 이 작업본에서 고친 내용이 있어 남겨 둠');
        }
        teams.push(t); return;
      }
      var mh = hash(m);
      if (lh === mh || mh === bt[t.id]) { teams.push(t); return; }
      if (lh === bt[t.id]) { teams.push(m); rep.teams++; return; }   // 이 작업본은 그대로 → 다른 기기 수정 채택
      teams.push(t);
      rep.conflicts.push(R.teamLabel(t) + ' 정보가 양쪽에서 바뀌어 이 작업본 쪽을 남김');
    });
    M.teams.forEach(function (m) { if (!Lmap[m.id] && !bt[m.id]) { teams.push(m); rep.teams++; } });

    function pick3(lv, mv, bh, label) {
      var lh = hash(lv), mh = hash(mv);
      if (lh === mh || mh === bh) return { v: lv, took: false };
      if (lh === bh) return { v: mv, took: true };
      if (label) rep.conflicts.push(label + '이(가) 양쪽에서 바뀌어 이 작업본 쪽을 남김');
      return { v: lv, took: false, both: true };
    }
    var cfg = pick3(L.config, M.config, base.config, '대회 설정');
    rep.config = cfg.took;
    var nt = pick3(L.notes, M.notes, base.notes, null), notes = nt.v;
    if (nt.both) {   // 코멘트는 양쪽 문장을 모두 남긴다
      notes = clone(L.notes);
      Object.keys(M.notes).forEach(function (d) {
        var cur = [].concat(notes[d] || []);
        [].concat(M.notes[d] || []).forEach(function (line) { if (cur.indexOf(line) < 0) cur.push(line); });
        notes[d] = cur;
      });
    }
    rep.notes = nt.took || !!nt.both;
    var pub = L.publishedThrough;
    if (L.publishedThrough !== M.publishedThrough) {
      if (L.publishedThrough === base.pub) { pub = M.publishedThrough; rep.pub = true; }
      else if (M.publishedThrough !== base.pub) pub = Math.max(+L.publishedThrough || 0, +M.publishedThrough || 0);
    }

    rep.total = rep.added + rep.removed + rep.teams + (rep.config ? 1 : 0) + (rep.notes ? 1 : 0) + (rep.pub ? 1 : 0);
    var out = {
      version: L.version, updatedAt: M.updatedAt || L.updatedAt || null, publishedThrough: pub,
      config: cfg.v, teams: teams, ledger: ledger, notes: notes
    };
    return { data: R.normalize(out), report: rep };
  }
  function describeMerge(r) {
    var out = [];
    if (r.added) out.push('기록 +' + r.added + '건');
    if (r.removed) out.push('다른 기기에서 지운 기록 ' + r.removed + '건 삭제');
    if (r.teams) out.push('팀 정보 ' + r.teams + '개');
    if (r.pub) out.push('공개 범위');
    if (r.notes) out.push('운영진 코멘트');
    if (r.config) out.push('대회 설정');
    return out.join(' · ');
  }

  /* ============================ 3) 엑셀(.xlsx) ============================ */
  var CRC_TABLE = (function () {
    var t = new Array(256);
    for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  function crc32(bytes) {
    var c = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  function utf8(str) { return new TextEncoder().encode(str); }

  // 압축 없는(STORE) zip — xlsx는 zip 안의 XML 묶음
  function zip(files) {
    var parts = [], central = [], offset = 0;
    var now = new Date(), dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    var dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    function u16(v) { return [v & 0xFF, (v >>> 8) & 0xFF]; }
    function u32(v) { return [v & 0xFF, (v >>> 8) & 0xFF, (v >>> 16) & 0xFF, (v >>> 24) & 0xFF]; }
    files.forEach(function (f) {
      var name = utf8(f.name), body = typeof f.data === 'string' ? utf8(f.data) : f.data, crc = crc32(body);
      var common = [].concat(u16(20), u16(0x0800), u16(0), u16(dosTime), u16(dosDate), u32(crc), u32(body.length), u32(body.length), u16(name.length), u16(0));
      var local = new Uint8Array([].concat(u32(0x04034b50), common));
      parts.push(local, name, body);
      central.push(new Uint8Array([].concat(u32(0x02014b50), u16(20), common, u16(0), u16(0), u16(0), u32(0), u32(offset))), name);
      offset += local.length + name.length + body.length;
    });
    var cdSize = central.reduce(function (s, p) { return s + p.length; }, 0);
    var end = new Uint8Array([].concat(u32(0x06054b50), u16(0), u16(0), u16(files.length), u16(files.length), u32(cdSize), u32(offset), u16(0)));
    var all = parts.concat(central, [end]), total = all.reduce(function (s, p) { return s + p.length; }, 0);
    var out = new Uint8Array(total), pos = 0;
    all.forEach(function (p) { out.set(p, pos); pos += p.length; });
    return out;
  }

  function xmlEsc(s) {
    return String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function colName(i) { var s = ''; i++; while (i > 0) { var m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
  function sheetName(name, used) {
    var n = String(name || 'Sheet').replace(/[\[\]:*?\/\\]/g, ' ').slice(0, 31) || 'Sheet', base = n, k = 2;
    while (used[n]) n = base.slice(0, 28) + ' ' + (k++);
    used[n] = 1;
    return n;
  }

  /* sheets: [{ name, cols: [너비...], rows: [[셀...]], header: true }]
   *  셀: 문자열 · 숫자 · null · { v: 값, fmt: 'int' | 'dec' } */
  var STYLE = { header: 1, dec: 2, int: 3, wrap: 4 };
  function xlsx(sheets) {
    var used = {}, names = sheets.map(function (s) { return sheetName(s.name, used); });
    var files = [];
    files.push({ name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      sheets.map(function (s, i) { return '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'; }).join('') +
      '</Types>' });
    files.push({ name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '</Relationships>' });
    var defined = [];
    sheets.forEach(function (s, i) {
      if (s.header !== false && s.rows.length > 1 && s.rows[0].length) {
        defined.push('<definedName name="_xlnm._FilterDatabase" localSheetId="' + i + '" hidden="1">\'' + xmlEsc(names[i].replace(/'/g, "''")) + '\'!$A$1:$' +
          colName(s.rows[0].length - 1) + '$' + s.rows.length + '</definedName>');
      }
    });
    files.push({ name: 'xl/workbook.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<bookViews><workbookView xWindow="0" yWindow="0" windowWidth="28800" windowHeight="16000"/></bookViews><sheets>' +
      names.map(function (n, i) { return '<sheet name="' + xmlEsc(n) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>'; }).join('') +
      '</sheets>' + (defined.length ? '<definedNames>' + defined.join('') + '</definedNames>' : '') + '</workbook>' });
    files.push({ name: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      sheets.map(function (s, i) { return '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>'; }).join('') +
      '<Relationship Id="rId' + (sheets.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '</Relationships>' });
    files.push({ name: 'xl/styles.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<numFmts count="1"><numFmt numFmtId="164" formatCode="0.0"/></numFmts>' +
      '<fonts count="2"><font><sz val="11"/><name val="맑은 고딕"/><family val="2"/></font><font><b/><sz val="11"/><name val="맑은 고딕"/><family val="2"/></font></fonts>' +
      '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
      '<fill><patternFill patternType="solid"><fgColor rgb="FFE7EBF7"/><bgColor indexed="64"/></patternFill></fill></fills>' +
      '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border>' +
      '<border><left/><right/><top/><bottom style="thin"><color rgb="FF9AA3C7"/></bottom><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="5">' +
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
      '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>' +
      '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
      '<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
      '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>' });

    sheets.forEach(function (s, si) {
      var head = s.header !== false, ncol = s.rows.reduce(function (m, r) { return Math.max(m, r.length); }, 0);
      var rowsXml = s.rows.map(function (row, ri) {
        var cells = row.map(function (cell, ci) {
          var ref = colName(ci) + (ri + 1), v = cell, fmt = null;
          if (cell && typeof cell === 'object') { v = cell.v; fmt = cell.fmt; }
          if (v === null || v === undefined || v === '') return '';
          var style = head && ri === 0 ? STYLE.header : (fmt ? STYLE[fmt] || 0 : 0);
          var sAttr = style ? ' s="' + style + '"' : '';
          if (typeof v === 'number' && isFinite(v)) return '<c r="' + ref + '"' + sAttr + '><v>' + v + '</v></c>';
          var str = String(v), pre = /^\s|\s$|\n/.test(str) ? ' xml:space="preserve"' : '';
          return '<c r="' + ref + '"' + sAttr + ' t="inlineStr"><is><t' + pre + '>' + xmlEsc(str) + '</t></is></c>';
        }).join('');
        return '<row r="' + (ri + 1) + '">' + cells + '</row>';
      }).join('');
      var cols = (s.cols || []).map(function (w, i) { return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>'; }).join('');
      var lastRef = colName(Math.max(ncol, 1) - 1) + Math.max(s.rows.length, 1);
      files.push({ name: 'xl/worksheets/sheet' + (si + 1) + '.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<dimension ref="A1:' + lastRef + '"/>' +
        '<sheetViews><sheetView workbookViewId="0"' + (si === 0 ? ' tabSelected="1"' : '') + '>' +
        (head && s.rows.length > 1 ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/>' : '') +
        '</sheetView></sheetViews><sheetFormatPr defaultRowHeight="16.5"/>' +
        (cols ? '<cols>' + cols + '</cols>' : '') +
        '<sheetData>' + rowsXml + '</sheetData>' +
        (head && s.rows.length > 1 && ncol ? '<autoFilter ref="A1:' + lastRef + '"/>' : '') +
        '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>' +
        '</worksheet>' });
    });
    return zip(files);
  }

  /* 정산·보고용 통합 문서 */
  function reportSheets(rawData) {
    var d = clone(rawData || {});
    var cfg0 = R.normalize(d).config;
    if (d.publishedThrough === undefined || d.publishedThrough === null) d.publishedThrough = cfg0.days;
    var model = R.compute(d), cfg = model.config, last = model.snapshots[model.maxDay], aw = R.awards(model);
    var T = R.TYPES, ppl = cfg.pointsPerLy, days = [];
    for (var k = 1; k <= cfg.days; k++) days.push(k);
    var teamsById = {}; model.teams.forEach(function (t) { teamsById[t.id] = t; });
    function members(t) { return (t.members || []).filter(function (m) { return m && m.name; }); }
    function leader(t) { var m = members(t); return m.length ? m[0].name : ''; }
    function dstr(n) { return R.fmtDate(R.dayDate(cfg, n), true); }
    function n1(v) { return { v: Math.round(v * 10) / 10, fmt: 'dec' }; }
    function int(v) { return { v: Math.round(v), fmt: 'int' }; }
    var awardOf = {};
    aw.first.forEach(function (r) { awardOf[r.id] = '🥇 종합 우승' + (aw.first.length > 1 ? ' (공동)' : ''); });
    aw.second.forEach(function (r) { awardOf[r.id] = '🥈 종합 준우승' + (aw.second.length > 1 ? ' (공동)' : ''); });
    var sheets = [];

    // 1. 최종 순위
    var rank = [['순위', '팀', '팀명', '팀장', '팀원', '탐사선', '광년', '총점', '개인 공부(시간)', '필기본(건)', '보너스 점수', 'PVP 약탈 성공', 'PVP 약탈당함', '패널티', '기타·정정', '블랙홀', '수상']];
    (last ? last.rows : []).forEach(function (r) {
      var t = r.team, c = r.cats, ms = members(t);
      rank.push([r.rank, R.teamLabel(t), t.name || '', leader(t), ms.slice(1).map(function (m) { return m.name; }).join(', '), R.shipOf(t).name,
        n1(r.ly), int(r.points), n1(c.soloH), c.notes, int(c.bonus), int(c.loot), int(c.pvp), int(c.penalty), int(c.other),
        { none: '', trapped: '체류 중', escaped: '탈출 성공', failed: '탈출 실패' }[r.bh] || '', awardOf[r.id] || '']);
    });
    sheets.push({ name: '최종 순위', cols: [6, 7, 16, 10, 18, 12, 8, 9, 13, 10, 11, 12, 12, 9, 10, 10, 16], rows: rank });

    // 2. 상금 정산
    var pay = [['부문', '팀', '수상자', '인원', '상금(원)', '1인당(참고, 원)', '비고']];
    function payRow(label, t, who, prize, note) {
      var n = who.length || 1;
      pay.push([label, t ? R.teamFull(t) : '', who.join(', '), who.length, int(prize), int(Math.floor(prize / n)), note || '']);
    }
    aw.first.forEach(function (r) { payRow('🥇 종합 우승', r.team, members(r.team).map(function (m) { return m.name; }), aw.prizes.first, (aw.first.length > 1 ? '공동 수상 — 상금 배분은 운영진 결정' : '') + (aw.manual.first ? ' 운영진 지정' : '')); });
    aw.second.forEach(function (r) { payRow('🥈 종합 준우승', r.team, members(r.team).map(function (m) { return m.name; }), aw.prizes.second, (aw.second.length > 1 ? '공동 수상 — 상금 배분은 운영진 결정' : '') + (aw.manual.second ? ' 운영진 지정' : '')); });
    if (aw.bestNote) payRow('📝 우수 필기본', aw.bestNote.team, aw.bestNote.member ? [aw.bestNote.member] : members(aw.bestNote.team).map(function (m) { return m.name; }), aw.prizes.bestNote, aw.bestNote.subject ? '과목: ' + aw.bestNote.subject : '');
    else pay.push(['📝 우수 필기본', '', '(심사 후 운영 도구 [결과·정산] 탭에서 지정)', '', int(aw.prizes.bestNote), '', '']);
    if (aw.first.length + aw.second.length === 0) pay.push(['', '', '(기록이 공개되면 최종 순위로 자동 계산됩니다)', '', '', '', '']);
    sheets.push({ name: '상금 정산', cols: [14, 16, 26, 6, 11, 15, 30], rows: pay });

    // 3. 팀원별 공부
    var mh = ['팀', '이름', '역할', '총 공부(시간)', '공부 점수', '필기본(건)', '필기본 과목'].concat(days.map(function (k) { return 'DAY ' + R.pad2(k) + ' (' + dstr(k) + ')'; }));
    var mrows = [mh];
    model.teams.forEach(function (t) {
      var list = model.data.ledger.filter(function (e) { return e.team === t.id; });
      var names = members(t).map(function (m) { return m.name; });
      list.forEach(function (e) { if (e.member && names.indexOf(e.member) < 0) names.push(e.member); });   // 팀원 명단에서 빠진 이름의 기록도 보이게
      names.forEach(function (name, i) {
        var mine = list.filter(function (e) { return e.member === name; });
        var study = mine.filter(function (e) { return e.type === 'study_solo'; });
        var notes = mine.filter(function (e) { return e.type === 'note'; });
        var hrs = study.reduce(function (s, e) { return s + (+e.qty || 0); }, 0);
        mrows.push([R.teamLabel(t), name, i === 0 && members(t)[0] && members(t)[0].name === name ? '팀장' : (members(t).some(function (m) { return m.name === name; }) ? '팀원' : '(명단 외)'),
          n1(hrs), int(study.reduce(function (s, e) { return s + R.entryPoints(e); }, 0)), notes.reduce(function (s, e) { return s + (+e.qty || 1); }, 0),
          notes.map(function (e) { return e.target || ''; }).filter(Boolean).join(', ')
        ].concat(days.map(function (k) {
          var h = study.filter(function (e) { return +e.day === k; }).reduce(function (s, e) { return s + (+e.qty || 0); }, 0);
          return h ? n1(h) : null;
        })));
      });
    });
    sheets.push({ name: '팀원별 공부', cols: [6, 10, 9, 12, 10, 10, 24].concat(days.map(function () { return 13; })), rows: mrows });

    // 4. 일별 점수 · 누적 광년
    var dh = ['팀', '팀명'].concat(days.map(function (k) { return 'DAY ' + R.pad2(k); }), ['합계']);
    var drows = [dh], lrows = [['팀', '팀명'].concat(days.map(function (k) { return 'DAY ' + R.pad2(k); }))];
    model.teams.forEach(function (t) {
      var gained = days.map(function (k) { var s = model.snapshots[k]; return s ? s.byId[t.id].gainedPts : null; });
      drows.push([R.teamLabel(t), t.name || ''].concat(gained.map(function (g) { return g === null ? null : int(g); }), [int(gained.reduce(function (s, g) { return s + (g || 0); }, 0))]));
      lrows.push([R.teamLabel(t), t.name || ''].concat(days.map(function (k) { var s = model.snapshots[k]; return s ? n1(s.byId[t.id].ly) : null; })));
    });
    sheets.push({ name: '일별 점수', cols: [6, 16].concat(days.map(function () { return 9; }), [10]), rows: drows });
    sheets.push({ name: '누적 광년', cols: [6, 16].concat(days.map(function () { return 9; })), rows: lrows });

    // 5. 필기본 목록 (우수 필기본 심사용)
    var nrows = [['DAY', '날짜', '팀', '작성자', '과목', '점수', '누적 개인 공부(시간)', '우수 필기본 자격(' + R.BEST_NOTE_MIN_H + '시간 이상)', '메모']];
    model.data.ledger.filter(function (e) { return e.type === 'note'; }).sort(function (a, b) { return (a.day - b.day) || String(a.team).localeCompare(String(b.team)); })
      .forEach(function (e) {
        var h = e.member ? R.memberStudyH(model.data.ledger, e.team, e.member) : 0;
        nrows.push([+e.day, dstr(+e.day), R.teamLabel(teamsById[e.team]), e.member || '', e.target || '', int(R.entryPoints(e)), n1(h), h >= R.BEST_NOTE_MIN_H ? '✓' : '미달', e.memo || '']);
      });
    sheets.push({ name: '필기본 목록', cols: [6, 10, 6, 10, 20, 7, 12, 14, 30], rows: nrows });

    // 6. 전체 기록 (원장)
    var erows = [['DAY', '날짜', '팀', '분류', '유형', '팀원', '수량', '단위', '점수', '광년', '대상·과목', '메모', '입력 시각', '기록 ID']];
    model.data.ledger.slice().sort(function (a, b) { return (a.day - b.day) || ((teamsById[a.team] || {}).no - (teamsById[b.team] || {}).no); }).forEach(function (e) {
      var ty = T[e.type] || {}, p = R.entryPoints(e);
      erows.push([+e.day, dstr(+e.day), R.teamLabel(teamsById[e.team]), ty.group || '', ty.label || e.type, e.member || '', e.qty ? +e.qty : null, ty.unit || '',
        int(p), n1(p / ppl), e.target || '', e.memo || '',
        e.at ? new Date(e.at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '', e.id || '']);
    });
    sheets.push({ name: '전체 기록', cols: [6, 10, 6, 11, 26, 10, 7, 6, 8, 7, 24, 28, 15, 16], rows: erows });
    return sheets;
  }
  function reportXlsx(rawData) { return xlsx(reportSheets(rawData)); }

  /* ============================ 4) GitHub 바로 게시 ============================ */
  function b64encode(str) {
    var bytes = utf8(str), bin = '', CH = 0x8000;
    for (var i = 0; i < bytes.length; i += CH) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    return btoa(bin);
  }
  function b64decode(b64) {
    var bin = atob(String(b64 || '').replace(/\s/g, '')), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }
  // 공개 사이트 주소(https://계정.github.io/저장소/)에서 저장소를 알아낸다
  function repoFromSite(url) {
    var m = /^https?:\/\/([a-z0-9-]+)\.github\.io\/([^\/?#]+)/i.exec(String(url || ''));
    return m ? { owner: m[1], repo: m[2] } : null;
  }

  function GitHub(opt) {
    var fetchFn = opt.fetch || (typeof fetch !== 'undefined' ? fetch.bind(root) : null);
    var api = 'https://api.github.com/repos/' + encodeURIComponent(opt.owner) + '/' + encodeURIComponent(opt.repo);
    var path = opt.path || 'data/race.js', branch = opt.branch || 'main';
    function req(method, url, body) {
      var headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
      if (opt.token) headers.Authorization = 'Bearer ' + opt.token;
      if (body) headers['Content-Type'] = 'application/json';
      return fetchFn(url, { method: method, headers: headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' }).then(function (res) {
        return res.text().then(function (txt) {
          var json = null; try { json = txt ? JSON.parse(txt) : null; } catch (_) { /* 본문 없음 */ }
          if (!res.ok) { var err = new Error(explain(res.status, json)); err.status = res.status; err.body = json; throw err; }
          return json;
        });
      }, function () { var err = new Error('GitHub에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.'); err.status = 0; throw err; });
    }
    function explain(status, json) {
      var msg = json && json.message ? ' (' + json.message + ')' : '';
      if (status === 401) return '토큰이 올바르지 않거나 만료되었어요. 설정 탭에서 새 토큰을 넣어 주세요.' + msg;
      if (status === 403) return '이 토큰에는 저장소에 쓸 권한이 없어요. 토큰 권한(Contents: Read and write)을 확인해 주세요.' + msg;
      if (status === 404) return '저장소나 파일을 찾지 못했어요. 저장소 이름과 토큰의 저장소 접근 범위를 확인해 주세요.' + msg;
      if (status === 409) return '그 사이 다른 곳에서 race.js가 바뀌었어요.' + msg;
      if (status === 422) return 'GitHub가 요청을 거절했어요.' + msg;
      return 'GitHub 오류 ' + status + msg;
    }
    return {
      owner: opt.owner, repo: opt.repo, branch: branch, path: path,
      repoInfo: function () { return req('GET', api); },
      readFile: function (ref) {
        return req('GET', api + '/contents/' + path + '?ref=' + encodeURIComponent(ref || branch)).then(function (j) {
          var text = j.content ? b64decode(j.content) : '';
          return { sha: j.sha, text: text };
        });
      },
      writeFile: function (text, sha, message) {
        return req('PUT', api + '/contents/' + path, { message: message, content: b64encode(text), sha: sha || undefined, branch: branch }).then(function (j) {
          return { sha: j.content && j.content.sha, commit: j.commit && j.commit.sha, url: j.commit && j.commit.html_url };
        });
      },
      history: function (n) {
        return req('GET', api + '/commits?sha=' + encodeURIComponent(branch) + '&path=' + encodeURIComponent(path) + '&per_page=' + (n || 20)).then(function (list) {
          return (list || []).map(function (c) {
            return { sha: c.sha, message: (c.commit && c.commit.message || '').split('\n')[0], date: c.commit && c.commit.committer && c.commit.committer.date, url: c.html_url };
          });
        });
      },
      runFor: function (commitSha) {
        return req('GET', api + '/actions/runs?head_sha=' + encodeURIComponent(commitSha) + '&per_page=5').then(function (j) {
          var r = j && j.workflow_runs && j.workflow_runs[0];
          return r ? { id: r.id, status: r.status, conclusion: r.conclusion, url: r.html_url } : null;
        });
      },
      failedStep: function (runId) {
        return req('GET', api + '/actions/runs/' + runId + '/jobs').then(function (j) {
          var out = null;
          (j && j.jobs || []).forEach(function (job) {
            if (out || job.conclusion !== 'failure') return;
            var st = (job.steps || []).filter(function (s) { return s.conclusion === 'failure'; })[0];
            out = job.name + (st ? ' → ' + st.name : '');
          });
          return out;
        });
      }
    };
  }

  root.RaceOps = {
    toRaceJs: toRaceJs, parseRaceJs: parseRaceJs,
    stable: stable, hash: hash, baseOf: baseOf, EMPTY_BASE: EMPTY_BASE, diff: diff, describeDiff: describeDiff, configChanges: configChanges, merge3: merge3, describeMerge: describeMerge,
    crc32: crc32, zip: zip, xlsx: xlsx, reportSheets: reportSheets, reportXlsx: reportXlsx,
    b64encode: b64encode, b64decode: b64decode, repoFromSite: repoFromSite, GitHub: GitHub
  };
})(typeof window !== 'undefined' ? window : globalThis);
