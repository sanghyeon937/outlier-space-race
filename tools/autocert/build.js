#!/usr/bin/env node
/* Code.gs 만들기: js/autocert.js(공통 로직) + server.gs(서버) → Code.gs (Apps Script 편집기에 통째로 붙여넣는 파일)
 * 사용: node tools/autocert/build.js   (자동 검사가 Code.gs가 최신인지 확인한다) */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '../..');

function build() {
  const shared = fs.readFileSync(path.join(ROOT, 'js/autocert.js'), 'utf8');
  const server = fs.readFileSync(path.join(__dirname, 'server.gs'), 'utf8');
  return '/* 학점스텔라 자동 인증 서버 — 이 파일 전체를 Apps Script 편집기의 Code.gs 에 붙여넣으세요.\n' +
    ' * 직접 고치지 말고 tools/autocert/server.gs · js/autocert.js 를 고친 뒤 node tools/autocert/build.js 로 다시 만드세요. */\n\n' +
    shared + '\n' + server;
}
module.exports = { build };

if (require.main === module) {
  fs.writeFileSync(path.join(__dirname, 'Code.gs'), build());
  console.log('✓ tools/autocert/Code.gs 만듦');
}
