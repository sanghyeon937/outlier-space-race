/* =====================================================================
 * 학점스텔라 자동 인증 서버 (Google Apps Script 웹 앱)
 *  - 팀원이 submit.html 에서 보낸 공부 인증·필기본을 받아
 *    사진은 내 구글 드라이브의 비공개 폴더에, 기록은 이 스프레드시트의 '인증' 시트에 저장한다.
 *  - 개인 PIN 으로 본인 확인 (PIN 은 이 스크립트 속성에만 저장, 사이트·저장소에 올라가지 않음)
 *  - 운영 도구(admin.html)와 이 Mac의 자동 검사는 관리자 키(ADMIN_KEY)로 목록·사진을 읽고 승인/불인정을 기록한다.
 * 설치 방법: tools/autocert/README.md
 * ===================================================================== */

var SHEET_NAME = '인증';
var COLS = ['id', 'receivedAt', 'day', 'teamId', 'teamNo', 'member', 'kind', 'subject', 'topic', 'start', 'end', 'minutes', 'photos', 'status', 'reasons', 'reviewer', 'updatedAt'];
var MAX_PHOTO_CHARS = 3500000;     // 사진 1장 base64 최대 약 2.6MB (페이지가 1600px로 줄여서 보내므로 보통 300KB 안팎)
var FAIL_LIMIT = 8, FAIL_WINDOW_SEC = 900;   // PIN 8번 틀리면 15분 잠금
var STATUSES = ['pending', 'approved', 'flagged', 'rejected'];

/* ------------------------- 처음 한 번: 편집기에서 setup 실행 ------------------------- */
function setup() {
  var p = PropertiesService.getScriptProperties();
  var key = p.getProperty('ADMIN_KEY');
  if (!key) { key = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 8); p.setProperty('ADMIN_KEY', key); }
  sheet_();
  folder_();
  Logger.log('관리자 키(운영 도구 [자동 인증] 탭에 붙여넣기): ' + key);
  return key;
}

/* ------------------------- 웹 앱 입구 ------------------------- */
function doGet() { return out_({ ok: true, service: 'hakjeom-autocert', v: 1 }); }
function doPost(e) {
  var req;
  try { req = JSON.parse((e && e.postData && e.postData.contents) || '{}'); }
  catch (x) { return out_({ ok: false, error: '요청 형식이 잘못되었습니다.' }); }
  var lock = LockService.getScriptLock();
  try { lock.waitLock(25000); } catch (x) { return out_({ ok: false, error: '지금 접속이 많아요. 잠시 후 다시 보내 주세요.' }); }
  try { return out_(handle_(req, gasEnv_())); }
  catch (x) { return out_({ ok: false, error: '서버 오류: ' + (x && x.message || x) }); }
  finally { lock.releaseLock(); }
}
function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

/* ------------------------- 요청 처리 (테스트에서 가짜 env 로 그대로 실행) ------------------------- */
function handle_(req, env) {
  var C = globalThis.RaceCert, a = String(req && req.action || '');
  if (a === 'ping') return { ok: true, ready: !!env.getJSON('RACE'), members: (env.getJSON('MEMBERS') || []).length };

  if (a === 'submit' || a === 'mine') {
    var me = auth_(req, env);
    if (me.error) return { ok: false, error: me.error };
    var rows = env.list().filter(function (r) { return r.teamId === me.teamId && r.member === me.name; });
    if (a === 'mine') return { ok: true, items: rows.map(publicRow_).reverse().slice(0, 60) };
    return submit_(req, env, me, rows, C);
  }

  if (a.indexOf('admin.') === 0) {
    var key = env.getProp('ADMIN_KEY');
    if (!key || String(req.key || '') !== key) return { ok: false, error: '관리자 키가 맞지 않아요.' };
    if (a === 'admin.ping') return { ok: true, ready: !!env.getJSON('RACE'), members: (env.getJSON('MEMBERS') || []).length, count: env.list().length };
    if (a === 'admin.getMembers') return { ok: true, members: env.getJSON('MEMBERS') || [], race: env.getJSON('RACE') };
    if (a === 'admin.setup') {
      var c = req.race || {}, ms = req.members;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(c.startDate) || !(c.days >= 1)) return { ok: false, error: '대회 일정이 잘못되었어요.' };
      if (!Array.isArray(ms) || ms.some(function (m) { return !m.teamId || !m.name || !/^\d{6}$/.test(String(m.pin)); })) return { ok: false, error: '팀원·PIN 목록이 잘못되었어요.' };
      env.setJSON('RACE', { startDate: c.startDate, startTime: c.startTime || '00:00', days: +c.days });
      env.setJSON('MEMBERS', ms.map(function (m) { return { teamId: m.teamId, teamNo: +m.teamNo, name: String(m.name), pin: String(m.pin) }; }));
      return { ok: true, members: ms.length };
    }
    if (a === 'admin.list') {
      var list = env.list();
      if (req.day) list = list.filter(function (r) { return +r.day === +req.day; });
      if (req.status) list = list.filter(function (r) { return [].concat(req.status).indexOf(r.status) >= 0; });
      return { ok: true, items: list };
    }
    if (a === 'admin.photo') {
      var ph = env.readPhoto(String(req.fileId || ''));
      return ph ? { ok: true, mime: ph.mime, data: ph.data } : { ok: false, error: '사진을 찾을 수 없어요.' };
    }
    if (a === 'admin.update') {
      var items = req.items || [{ id: req.id, status: req.status, reasons: req.reasons, reviewer: req.reviewer }], done = 0;
      for (var i = 0; i < items.length; i++) {
        var u = items[i];
        if (STATUSES.indexOf(u.status) < 0) return { ok: false, error: '알 수 없는 상태: ' + u.status };
        if (env.update(String(u.id), { status: u.status, reasons: u.reasons || [], reviewer: String(u.reviewer || ''), updatedAt: new Date(env.now()).toISOString() })) done++;
      }
      return { ok: true, updated: done };
    }
    return { ok: false, error: '알 수 없는 관리자 요청: ' + a };
  }
  return { ok: false, error: '알 수 없는 요청이에요.' };
}

function auth_(req, env) {
  var ms = env.getJSON('MEMBERS') || [];
  if (!ms.length) return { error: '인증 서버 준비 중이에요. 운영진에게 알려 주세요.' };
  var teamId = String(req.teamId || ''), name = String(req.member || '').trim(), pin = String(req.pin || '').trim();
  var fk = 'fail:' + teamId + ':' + name, fails = +(env.cacheGet(fk) || 0);
  if (fails >= FAIL_LIMIT) return { error: 'PIN을 여러 번 틀려서 15분 동안 잠겼어요. 잠시 후 다시 시도하세요.' };
  var me = ms.filter(function (m) { return m.teamId === teamId && m.name === name; })[0];
  if (!me || me.pin !== pin) {
    env.cachePut(fk, String(fails + 1), FAIL_WINDOW_SEC);
    return { error: me ? 'PIN이 맞지 않아요. (운영진에게 받은 6자리 숫자)' : '명단에 없는 이름이에요. 팀과 이름을 확인하세요.' };
  }
  return me;
}

function submit_(req, env, me, rows, C) {
  var race = env.getJSON('RACE');
  if (!race) return { ok: false, error: '인증 서버 준비 중이에요.' };
  var now = env.now(), day = C.dayOf(race, now);
  if (!day) return { ok: false, error: now < C.raceWindow(race).start ? '아직 레이스 시작 전이에요.' : '레이스 인증 기간이 끝났어요.' };
  var kind = req.kind === 'note' ? 'note' : 'study', live = rows.filter(function (r) { return r.status !== 'rejected'; });
  var photos = Array.isArray(req.photos) ? req.photos : [];
  var errs;
  if (kind === 'study') {
    var k = C.kst(now);
    errs = C.checkStudy({ start: req.start, end: req.end, minutes: req.minutes },
      { nowMin: k.min, minStart: C.minStart(race, day), others: live.filter(function (r) { return r.kind === 'study' && +r.day === day; }) });
    if (photos.length !== 3) errs.push('타임스탬프 사진 3장(시작·중간·종료)을 모두 올려 주세요.');
  } else {
    errs = C.checkNote({ subject: req.subject }, { subjects: live.filter(function (r) { return r.kind === 'note'; }).map(function (r) { return r.subject; }) });
    if (photos.length < 1 || photos.length > 4) errs.push('필기 사진을 1~4장 올려 주세요.');
  }
  photos.forEach(function (p, i) {
    if (!p || typeof p.data !== 'string' || !p.data.length) errs.push((i + 1) + '번째 사진이 비어 있어요.');
    else if (p.data.length > MAX_PHOTO_CHARS) errs.push((i + 1) + '번째 사진이 너무 커요.');
  });
  if (errs.length) return { ok: false, error: errs[0], errors: errs };

  var id = uid_(env, now);
  var saved = photos.map(function (p, i) {
    return { fileId: env.savePhoto(day, id + '-' + (i + 1) + '.jpg', p.data, p.mime || 'image/jpeg'), dhash: String(p.dhash || '').slice(0, 16), shotAt: p.shotAt || null };
  });
  var row = {
    id: id, receivedAt: new Date(now).toISOString(), day: day, teamId: me.teamId, teamNo: me.teamNo, member: me.name, kind: kind,
    subject: String(req.subject || '').trim().slice(0, 40), topic: String(req.topic || '').trim().slice(0, 60),
    start: kind === 'study' ? req.start : '', end: kind === 'study' ? req.end : '', minutes: kind === 'study' ? +req.minutes : 0,
    photos: saved, status: 'pending', reasons: [], reviewer: '', updatedAt: new Date(now).toISOString()
  };
  env.append(row);
  return { ok: true, item: publicRow_(row) };
}
function uid_(env, now) { return now.toString(36) + Math.floor(env.random() * 1679616).toString(36); }
function publicRow_(r) {
  return { id: r.id, receivedAt: r.receivedAt, day: r.day, kind: r.kind, subject: r.subject, topic: r.topic, start: r.start, end: r.end, minutes: r.minutes,
    photos: (r.photos || []).length, status: r.status, reasons: r.status === 'rejected' || r.status === 'flagged' ? r.reasons : [] };
}

/* ------------------------- 구글 서비스 연결 ------------------------- */
function sheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet(), sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) { sh = ss.insertSheet(SHEET_NAME); sh.appendRow(COLS); sh.setFrozenRows(1); }
  return sh;
}
function folder_() {
  var p = PropertiesService.getScriptProperties(), id = p.getProperty('FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (x) { /* 지워졌으면 새로 만든다 */ } }
  var f = DriveApp.createFolder('학점스텔라 인증 사진 (비공개)');
  p.setProperty('FOLDER_ID', f.getId());
  return f;
}
function gasEnv_() {
  var P = PropertiesService.getScriptProperties(), cache = CacheService.getScriptCache();
  function rows() {
    var sh = sheet_(), v = sh.getDataRange().getValues(), head = v[0], out = [];
    for (var i = 1; i < v.length; i++) {
      var o = { _row: i + 1 };
      head.forEach(function (h, j) { o[h] = v[i][j]; });
      ['photos', 'reasons'].forEach(function (k) { try { o[k] = o[k] ? JSON.parse(o[k]) : []; } catch (x) { o[k] = []; } });
      o.day = +o.day; o.teamNo = +o.teamNo; o.minutes = +o.minutes || 0;
      ['start', 'end'].forEach(function (k) { o[k] = String(o[k] || ''); });
      out.push(o);
    }
    return out;
  }
  function cells(o) { return COLS.map(function (k) { var x = o[k]; return (k === 'photos' || k === 'reasons') ? JSON.stringify(x || []) : (x == null ? '' : x); }); }
  var dayFolders = {};
  return {
    now: function () { return Date.now(); },
    random: Math.random,
    getProp: function (k) { return P.getProperty(k); },
    getJSON: function (k) { try { return JSON.parse(P.getProperty(k) || 'null'); } catch (x) { return null; } },
    setJSON: function (k, v) { P.setProperty(k, JSON.stringify(v)); },
    cacheGet: function (k) { return cache.get(k); },
    cachePut: function (k, v, sec) { cache.put(k, v, sec); },
    list: function () { return rows().map(function (o) { delete o._row; return o; }); },
    append: function (o) {
      var sh = sheet_();
      sh.getRange(sh.getLastRow() + 1, 1, 1, COLS.length).setNumberFormat('@').setValues([cells(o)]);   // 시각을 글자 그대로 (시트가 날짜로 바꾸지 않게)
    },
    update: function (id, patch) {
      var all = rows(), o = all.filter(function (r) { return r.id === id; })[0];
      if (!o) return false;
      Object.keys(patch).forEach(function (k) { o[k] = patch[k]; });
      sheet_().getRange(o._row, 1, 1, COLS.length).setNumberFormat('@').setValues([cells(o)]);
      return true;
    },
    savePhoto: function (day, name, b64, mime) {
      var key = 'DAY ' + (day < 10 ? '0' : '') + day;
      if (!dayFolders[key]) {
        var root = folder_(), it = root.getFoldersByName(key);
        dayFolders[key] = it.hasNext() ? it.next() : root.createFolder(key);
      }
      return dayFolders[key].createFile(Utilities.newBlob(Utilities.base64Decode(b64), /^image\/(jpeg|png|webp)$/.test(mime) ? mime : 'image/jpeg', name)).getId();
    },
    readPhoto: function (fileId) {
      try {
        var f = DriveApp.getFileById(fileId), parents = f.getParents(), ok = false, root = folder_().getId();
        while (parents.hasNext()) { var p = parents.next(); if (p.getId() === root) ok = true; var gp = p.getParents(); while (gp.hasNext()) if (gp.next().getId() === root) ok = true; }
        if (!ok) return null;   // 인증 사진 폴더 밖의 파일은 읽지 않는다
        var b = f.getBlob();
        return { mime: b.getContentType(), data: Utilities.base64Encode(b.getBytes()) };
      } catch (x) { return null; }
    }
  };
}
