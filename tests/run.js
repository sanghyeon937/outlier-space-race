#!/usr/bin/env node
/* 모든 자동 검사 실행: node tests/run.js
 * GitHub Actions(.github/workflows/deploy.yml)가 게시·푸시마다 이 파일을 돌리고, 하나라도 실패하면 사이트에 배포하지 않는다 */
'use strict';
const fs = require('fs'), path = require('path'), { spawnSync } = require('child_process');
const files = fs.readdirSync(__dirname).filter(function (f) { return /\.test\.js$/.test(f); }).sort();
let bad = [];
files.forEach(function (f) {
  console.log('\n▶ ' + f);
  const r = spawnSync(process.execPath, [path.join(__dirname, f)], { stdio: 'inherit' });
  if (r.status !== 0) bad.push(f);
});
console.log('\n' + (bad.length ? '❌ 실패: ' + bad.join(', ') : '✅ 모든 검사 통과 (' + files.length + '개 파일)'));
process.exit(bad.length ? 1 : 0);
