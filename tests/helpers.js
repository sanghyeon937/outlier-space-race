/* 테스트 도우미: 브라우저용 스크립트를 Node의 격리된 vm에서 실행하고, 결과를 ✓/✗로 출력한다 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const ROOT = path.resolve(__dirname, '..');

function read(file) { return fs.readFileSync(path.join(ROOT, file), 'utf8'); }
function load(files, extra) {
  const ctx = Object.assign({
    TextEncoder, TextDecoder, btoa, atob, console, Uint32Array, Uint8Array,
    crypto: require('crypto').webcrypto
  }, extra || {});
  ctx.globalThis = ctx;
  ctx.window = ctx;
  vm.createContext(ctx);
  files.forEach(function (f) { vm.runInContext(read(f), ctx, { filename: f }); });
  return ctx;
}
// vm 안에서 만든 객체를 assert.deepStrictEqual로 비교할 수 있게 일반 객체로
function plain(x) { return JSON.parse(JSON.stringify(x)); }

let passed = 0, failed = 0;
const queue = [];
function test(name, fn) { queue.push([name, fn]); }
async function run() {
  for (const [name, fn] of queue) {
    try { await fn(); passed++; console.log('  ✓ ' + name); }
    catch (e) {
      failed++;
      console.log('  ✗ ' + name + '\n      ' + String(e && e.stack || e).split('\n').slice(0, 5).join('\n      '));
    }
  }
  console.log('  ' + passed + '개 통과' + (failed ? ', ' + failed + '개 실패' : ''));
  if (failed) process.exitCode = 1;
}
setImmediate(run);

module.exports = { ROOT, read, load, plain, test };
