#!/usr/bin/env node
/* 학점스텔라 자동 검사 (이 Mac에서 실행)
 *  1) check   : 인증 서버의 '검사 대기' 제출을 가져와 사진을 로컬 AI(Ollama)로 판독 → 승인 / 확인 필요
 *               타이머 인증은 시각을 서버가 기록했으므로 사진이 공부 장면인지만 본다 (진행 중인 타이머는 끝난 뒤에)
 *  2) publish : 승인된 인증을 race.js 기록에 반영하고(불인정으로 바뀐 것은 빼고) 팀 보너스를 붙여 사이트에 게시
 *               DAY n 기록은 다음 날 12:00부터 공개 (그 전에는 게시하지 않음)
 *  3) run     : check → publish (자동 실행용. launchd가 20분마다 부름)
 *  기타       : status, photo <사진> (모델 시험), install / uninstall (자동 실행 켜기·끄기)
 * 설정: tools/autocert/config.local.json (저장소에 올라가지 않음) — README.md 참고
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), os = require('os');
const { execFileSync } = require('child_process');
const ROOT = path.resolve(__dirname, '../..');
const CONF_PATH = process.env.AUTOCERT_CONFIG || path.join(__dirname, 'config.local.json');   // 시험할 때는 AUTOCERT_CONFIG로 다른 설정 파일

/* ---------------- 공통 로직 불러오기 (사이트와 같은 코드) ---------------- */
function loadLib() {
  const ctx = { console, TextEncoder, TextDecoder, btoa, atob, Uint8Array, Uint32Array };
  ctx.globalThis = ctx; ctx.window = ctx;
  vm.createContext(ctx);
  ['js/engine.js', 'js/ops.js', 'js/autocert.js'].forEach(f => vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f }));
  return { R: ctx.Race, OPS: ctx.RaceOps, C: ctx.RaceCert };
}
const plain = x => JSON.parse(JSON.stringify(x));

function loadConf() {
  let c = {};
  try { c = JSON.parse(fs.readFileSync(CONF_PATH, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw new Error('config.local.json 형식 오류: ' + e.message); }
  return Object.assign({ api: '', key: '', model: 'gemma4:26b', ollama: 'http://localhost:11434', repo: 'sanghyeon937/outlier-space-race', branch: 'main', autoReveal: true }, c);
}

/* ---------------- 인증 서버 ---------------- */
async function server(conf, body) {
  if (!conf.api || !conf.key) throw new Error('config.local.json 에 api(인증 서버 주소)와 key(관리자 키)를 넣으세요.');
  const r = await fetch(conf.api, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ key: conf.key }, body)), redirect: 'follow' });
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch (_) { throw new Error('인증 서버 응답을 읽지 못했어요 (' + r.status + '): ' + t.slice(0, 120)); }
  if (!j.ok) throw new Error('인증 서버: ' + j.error);
  return j;
}

/* ---------------- 로컬 AI (Ollama) ---------------- */
const PROMPT = {
  study: 'This photo is a student\'s proof of studying, taken with a "timestamp camera" app that prints the date and time onto the image ' +
    '(usually in a corner, sometimes small). Formats vary, e.g. "2026.12.08 14:03", "2026-12-08 PM 2:03", "12/08(월) 14:03", "2026년 12월 8일 오후 2:03" ' +
    '(오후 = PM, 오전 = AM). Look carefully for that printed overlay. Reply with JSON only:\n' +
    '- timestamp_visible: true only if you can actually read a printed date/time overlay on the photo\n' +
    '- date: "YYYY-MM-DD" of the printed timestamp (assume year 2026 if missing), or null\n' +
    '- time: printed time as 24-hour "HH:MM", or null\n' +
    '- studying: true if the photo shows studying (books, notes, worksheets, laptop/tablet with study material, desk), false if clearly unrelated\n' +
    '- note: very short reason in Korean',
  // 타이머 인증: 시각은 서버가 기록했으므로 사진이 공부 장면인지만 본다
  timer: 'This photo was taken by a student as proof that they are studying right now (at the start, middle or end of a study session). ' +
    'Reply with JSON only:\n' +
    '- studying: true if the photo plausibly shows a study scene (books, notes, worksheets, a laptop/tablet/monitor with study material, a desk, a library or study room); ' +
    'false only if it is clearly unrelated (for example a game, a video, a selfie with nothing to study, food, a street, or a black/blank image)\n' +
    '- note: very short reason in Korean',
  note: 'Is this a photo of study notes written by a student (handwriting on paper/notebook, or handwriting on a tablet)? ' +
    'Printed textbooks, slides or typed documents alone do not count. Reply with JSON only:\n' +
    '- notes: true if it shows handwritten study notes\n- note: very short reason in Korean'
};
const SCHEMA = {
  study: { type: 'object', properties: { timestamp_visible: { type: 'boolean' }, date: { type: ['string', 'null'] }, time: { type: ['string', 'null'] }, studying: { type: 'boolean' }, note: { type: 'string' } }, required: ['timestamp_visible', 'date', 'time', 'studying', 'note'] },
  timer: { type: 'object', properties: { studying: { type: 'boolean' }, note: { type: 'string' } }, required: ['studying', 'note'] },
  note: { type: 'object', properties: { notes: { type: 'boolean' }, note: { type: 'string' } }, required: ['notes', 'note'] }
};
async function readPhoto(conf, b64, kind) {
  const body = { model: conf.model, stream: false, think: false, format: SCHEMA[kind], options: { temperature: 0 },
    messages: [{ role: 'user', content: PROMPT[kind], images: [b64] }] };
  let r = await fetch(conf.ollama + '/api/chat', { method: 'POST', body: JSON.stringify(body) }).catch(() => null);
  if (!r) throw new Error('Ollama에 연결하지 못했어요. Ollama 앱이 켜져 있는지 확인하세요.');
  if (!r.ok) {
    const t = await r.text();
    if (/think/i.test(t)) { delete body.think; r = await fetch(conf.ollama + '/api/chat', { method: 'POST', body: JSON.stringify(body) }); }
    else throw new Error('Ollama 오류 (' + r.status + '): ' + t.slice(0, 200));
    if (!r.ok) throw new Error('Ollama 오류 (' + r.status + '): ' + (await r.text()).slice(0, 200));
  }
  const j = await r.json();
  let o; try { o = JSON.parse(String(j.message && j.message.content || '').replace(/^```(json)?|```$/g, '').trim()); } catch (_) { return { ok: false }; }
  if (kind === 'note') return { ok: true, notes: !!o.notes, note: o.note || '' };
  if (kind === 'timer') return { ok: true, studying: o.studying !== false, note: o.note || '' };
  const date = /^\d{4}-\d{2}-\d{2}$/.test(o.date || '') ? o.date : null;
  const tm = /^(\d{1,2}):(\d{2})/.exec(o.time || '');
  return { ok: true, timestamp: !!o.timestamp_visible, date, time: tm ? tm[1].padStart(2, '0') + ':' + tm[2] : null, studying: o.studying !== false, note: o.note || '' };
}
async function modelReady(conf) {
  const r = await fetch(conf.ollama + '/api/tags').catch(() => null);
  if (!r || !r.ok) return 'Ollama가 꺼져 있어요';
  const j = await r.json();
  return (j.models || []).some(m => m.name === conf.model || m.model === conf.model || m.name === conf.model + ':latest') ? '' : '모델 ' + conf.model + ' 이 설치되어 있지 않아요 (ollama pull ' + conf.model + ')';
}

/* ---------------- 1) 검사 ---------------- */
async function check(conf, lib, opts) {
  const { C } = lib;
  const ping = await server(conf, { action: 'admin.getMembers' });
  const race = ping.race;
  if (!race) { log('인증 서버에 대회 일정이 없어요. 운영 도구 [자동 인증] 탭에서 [서버에 팀·PIN 등록]을 먼저 하세요.'); return { checked: 0 }; }
  const all = (await server(conf, { action: 'admin.list' })).items;
  const todo = all.filter(s => s.status === 'pending');
  if (!todo.length) { log('검사할 제출 없음'); return { checked: 0 }; }
  const why = await modelReady(conf);
  if (why) { log('⚠ ' + why + ' — 검사를 건너뜀 (' + todo.length + '건 대기)'); return { checked: 0, waiting: todo.length }; }
  const cfg = Object.assign({}, race);
  let n = 0;
  for (const s of todo) {
    const t0 = Date.now(), readings = [];
    for (const p of s.photos || []) {
      try {
        const ph = await server(conf, { action: 'admin.photo', fileId: p.fileId });
        readings.push(await readPhoto(conf, ph.data, s.kind === 'note' ? 'note' : C.isTimer(s) ? 'timer' : 'study'));
      } catch (e) { log('  사진 판독 실패: ' + e.message); readings.push({ ok: false }); }
    }
    const d = C.decide(s, readings, { cfg, dupes: C.findDupes(s, all) });
    const reasons = plain(d.reasons);
    const extra = [];   // 운영진 참고용 (승인되어도 남긴다)
    if (C.isTimer(s)) extra.push('AI 판독: ' + readings.map((r, i) => C.shotLabel(s, i) + ' ' + (r.ok ? (r.studying ? '공부 장면' : '공부 장면 아님') : '실패')).join(' · '), ...plain(d.notes || []));
    else if (s.kind !== 'note') extra.push('AI 판독: ' + readings.map((r, i) => C.PHOTO_LABEL[i] + ' ' + (r.ok ? (r.time || '시각 없음') + (r.date && r.date !== C.dayISO(cfg, s.day) ? '(' + r.date + ')' : '') : '실패')).join(' · '));
    reasons.push(...extra);
    log((d.status === 'approved' ? '✓ 승인' : '⚠ 확인 필요') + '  DAY ' + s.day + ' ' + s.teamNo + '팀 ' + s.member + ' ' + (s.kind === 'note' ? '필기본 ' + s.subject : (C.isTimer(s) ? '타이머 ' : '') + s.start + '~' + s.end + ' (' + C.fmtDur(s.minutes) + ')') +
      '  [' + ((Date.now() - t0) / 1000).toFixed(1) + '초]' + (d.status === 'approved' ? '' : '\n      ' + reasons.join('\n      ')));
    if (!opts.dry) await server(conf, { action: 'admin.update', id: s.id, status: d.status, reasons: d.status === 'approved' ? extra : reasons, reviewer: 'auto:' + conf.model });
    s.status = d.status; n++;
  }
  return { checked: n };
}

/* ---------------- 2) 게시 ---------------- */
function gh(args, input) {
  return execFileSync('gh', args, { input, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] });
}
async function getRaceJs(conf) {
  const j = JSON.parse(gh(['api', 'repos/' + conf.repo + '/contents/data/race.js?ref=' + encodeURIComponent(conf.branch)]));
  return { sha: j.sha, text: Buffer.from(j.content, 'base64').toString('utf8') };
}
async function putRaceJs(conf, text, sha, message) {
  const body = JSON.stringify({ message, content: Buffer.from(text, 'utf8').toString('base64'), sha, branch: conf.branch });
  return JSON.parse(gh(['api', '-X', 'PUT', 'repos/' + conf.repo + '/contents/data/race.js', '--input', '-'], body));
}
async function publish(conf, lib, opts) {
  const { R, OPS, C } = lib;
  for (let attempt = 0; attempt < 2; attempt++) {
    const remote = await getRaceJs(conf);
    const data = R.normalize(OPS.parseRaceJs(remote.text));
    const upto = C.revealDay(data.config, opts.now || Date.now());
    if (upto < 1) { log('아직 공개할 DAY가 없어요 (DAY 01 기록은 다음 날 12:00부터 공개)'); return { changed: false }; }
    const items = (await server(conf, { action: 'admin.list' })).items;
    const synced = C.syncLedger(data, items, upto);
    const bon = C.autoBonuses(Object.assign({}, data, { ledger: synced.ledger }), upto);
    const next = plain(data);
    next.ledger = plain(bon.ledger);
    // 공개 범위는 이 인증 페이지를 쓰기 시작한 DAY부터만 자동으로 올린다 (그 전 DAY는 운영진이 카톡 기록을 입력하고 직접 공개)
    const firstAuto = items.reduce((m, s) => Math.min(m, +s.day || Infinity), Infinity);
    const reveal = conf.autoReveal && upto >= Math.max(firstAuto, +data.config.certFrom || 1) && (data.publishedThrough || 0) < upto;
    if (reveal) next.publishedThrough = upto;
    const rep = synced.report;
    rep.skipped.forEach(x => log('  ⚠ 반영 못 함: DAY ' + x.sub.day + ' ' + x.sub.teamNo + '팀 ' + x.sub.member + ' — ' + x.why));
    const updated = rep.updated || [];   // 타이머 인증: 같은 날 승인이 늘거나 줄어 시간이 바뀐 줄
    if (!rep.added.length && !rep.removed.length && !updated.length && !bon.added.length && !reveal) { log('게시할 변경 없음 (공개 DAY ' + R.pad2(data.publishedThrough || 0) + ')'); return { changed: false }; }
    const chk = R.checkData(next);
    if (chk.errors.length) { log('❌ 데이터 오류로 게시하지 않음:\n  ' + chk.errors.join('\n  ')); return { changed: false, error: true }; }
    next.updatedAt = new Date().toISOString();
    const msg = '자동 인증 반영: 공개 DAY ' + R.pad2(next.publishedThrough || 0) + ' · 인증 +' + rep.added.length + (updated.length ? ' ~' + updated.length : '') + (rep.removed.length ? ' −' + rep.removed.length : '') + (bon.added.length ? ' · 팀 보너스 +' + bon.added.length : '');
    log(msg);
    rep.added.forEach(x => log('  + DAY ' + x.entry.day + ' ' + x.sub.teamNo + '팀 ' + x.sub.member + ' ' + R.TYPES[x.entry.type].label + ' ' + R.fmtPts(x.entry.pts) + '점'));
    updated.forEach(x => log('  ~ DAY ' + x.entry.day + ' ' + x.sub.teamNo + '팀 ' + x.sub.member + ' ' + R.TYPES[x.entry.type].label + ' → ' + R.fmtPts(x.entry.pts) + '점'));
    rep.removed.forEach(x => log('  − DAY ' + x.sub.day + ' ' + x.sub.teamNo + '팀 ' + x.sub.member + ' (상태: ' + x.sub.status + ')'));
    bon.added.forEach(e => log('  + DAY ' + e.day + ' ' + R.teamLabel(data.teams.find(t => t.id === e.team)) + ' ' + R.TYPES[e.type].label + ' ' + R.fmtPts(e.pts) + '점'));
    if (opts.dry) { log('(시험 실행 — 게시하지 않음)'); return { changed: true, dry: true }; }
    try {
      await putRaceJs(conf, OPS.toRaceJs(next), remote.sha, msg);
      log('🚀 게시 완료 — 1~2분 뒤 사이트에 반영돼요');
      return { changed: true };
    } catch (e) {
      if (attempt === 0 && /409|does not match|sha/i.test(String(e.stderr || e.message))) { log('운영 도구 게시와 겹쳐서 다시 시도해요'); continue; }
      throw new Error('GitHub 게시 실패: ' + String(e.stderr || e.message).slice(0, 300));
    }
  }
}

/* ---------------- 기타 ---------------- */
async function status(conf, lib) {
  const { C } = lib;
  log('인증 서버: ' + (conf.api ? conf.api.slice(0, 60) + '…' : '설정 안 됨'));
  log('AI 모델  : ' + conf.model + ' — ' + ((await modelReady(conf)) || '준비됨'));
  if (!conf.api) return;
  const m = await server(conf, { action: 'admin.getMembers' });
  log('팀원 PIN : ' + m.members.length + '명 등록' + (m.race ? ' · 일정 ' + m.race.startDate + ' ' + m.race.startTime + ' · ' + m.race.days + '일' : ' · 일정 없음'));
  const items = (await server(conf, { action: 'admin.list' })).items, by = {};
  items.forEach(s => { const k = 'DAY ' + C.pad2(s.day); by[k] = by[k] || { open: 0, pending: 0, approved: 0, flagged: 0, rejected: 0 }; by[k][s.status] = (by[k][s.status] || 0) + 1; });
  Object.keys(by).sort().forEach(k => log('  ' + k + '  ' + (by[k].open ? '타이머 진행 중 ' + by[k].open + ' · ' : '') + '검사 대기 ' + by[k].pending + ' · 승인 ' + by[k].approved + ' · 확인 필요 ' + by[k].flagged + ' · 불인정 ' + by[k].rejected));
  if (m.race) log('지금 공개 가능한 DAY: ' + C.revealDay(m.race, Date.now()));
}
async function photoTest(conf, file, kind) {
  const b64 = fs.readFileSync(file).toString('base64'), t0 = Date.now();
  const r = await readPhoto(conf, b64, kind);
  log(JSON.stringify(r, null, 2) + '\n(' + conf.model + ', ' + ((Date.now() - t0) / 1000).toFixed(1) + '초)');
}

const LABEL = 'kr.outlier.hakjeom-autocert';
const PLIST = path.join(os.homedir(), 'Library/LaunchAgents', LABEL + '.plist');
// 매시 1·21·41분에 실행한다. 달력 시각 예약(StartCalendarInterval)은 Mac이 자는 동안 놓친 차례를 깨어나자마자 한 번 실행한다.
// (전에 쓰던 StartInterval 은 깨어 있는 시간만 세어서, 잠에서 깬 뒤에도 남은 시간을 더 기다렸다)
const RUN_MINUTES = [1, 21, 41];
function install(opts) {
  const logFile = path.join(os.homedir(), 'Library/Logs/hakjeom-autocert.log');
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n' +
    '<key>Label</key><string>' + LABEL + '</string>\n' +
    '<key>ProgramArguments</key><array><string>' + process.execPath + '</string><string>' + __filename + '</string><string>run</string></array>\n' +
    '<key>EnvironmentVariables</key><dict><key>PATH</key><string>/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin</string></dict>\n' +
    '<key>StartCalendarInterval</key><array>' + RUN_MINUTES.map(m => '<dict><key>Minute</key><integer>' + m + '</integer></dict>').join('') + '</array><key>RunAtLoad</key><true/>\n' +
    '<key>StandardOutPath</key><string>' + logFile + '</string><key>StandardErrorPath</key><string>' + logFile + '</string>\n</dict></plist>\n';
  if (opts && opts.dry) { log(xml + '(시험 실행 — 등록하지 않음)'); return; }
  fs.mkdirSync(path.dirname(PLIST), { recursive: true });
  fs.writeFileSync(PLIST, xml);
  const uid = process.getuid();
  try { execFileSync('launchctl', ['bootout', 'gui/' + uid, PLIST], { stdio: 'ignore' }); } catch (_) {}
  execFileSync('launchctl', ['bootstrap', 'gui/' + uid, PLIST]);
  log('✓ 자동 실행 켬: 매시 ' + RUN_MINUTES.join('·') + '분에 검사·게시 · Mac이 잠들어 놓친 차례는 깨어나면 바로 (기록: ' + logFile + ')');
}
function uninstall() {
  try { execFileSync('launchctl', ['bootout', 'gui/' + process.getuid(), PLIST], { stdio: 'ignore' }); } catch (_) {}
  try { fs.unlinkSync(PLIST); } catch (_) {}
  log('✓ 자동 실행 끔');
}

function log(s) { console.log(s); }

async function main(argv) {
  const cmd = argv[0] || 'help', opts = { dry: argv.includes('--dry') };
  const conf = loadConf();
  const mi = argv.indexOf('--model'); if (mi >= 0) conf.model = argv[mi + 1];
  const ni = argv.indexOf('--now'); if (ni >= 0) opts.now = Date.parse(argv[ni + 1]);   // 시험용: 지금 시각 바꾸기
  const lib = loadLib();
  if (cmd === 'check') return check(conf, lib, opts);
  if (cmd === 'publish') return publish(conf, lib, opts);
  if (cmd === 'run') {
    log('— ' + new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' }) + ' 자동 검사 —');
    if (!conf.api || !conf.key) { log('설정 전 (config.local.json) — 건너뜀'); return; }
    await check(conf, lib, opts);
    return publish(conf, lib, opts);
  }
  if (cmd === 'status') return status(conf, lib);
  if (cmd === 'photo') { if (!argv[1]) throw new Error('사용: photo <사진 파일> [--timer | --note] [--model 이름]'); return photoTest(conf, argv[1], argv.includes('--note') ? 'note' : argv.includes('--timer') ? 'timer' : 'study'); }
  if (cmd === 'install') return install(opts);
  if (cmd === 'uninstall') return uninstall();
  log('사용: node tools/autocert/autocert.js <check|publish|run|status|photo 파일|install|uninstall> [--dry] [--model 이름]');
}

module.exports = { loadLib, readPhoto, check, publish, server };
if (require.main === module) main(process.argv.slice(2)).catch(e => { console.error('❌ ' + e.message); process.exitCode = 1; });
