/* 사이트 파일 — 빠진 파일, 문법 오류, 화면 요소 이름 오타 */
'use strict';
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { ROOT, read, load, test } = require('./helpers');
const exists = p => fs.existsSync(path.join(ROOT, p));

test('모든 JS 파일 문법', () => {
  fs.readdirSync(path.join(ROOT, 'js')).filter(f => f.endsWith('.js')).forEach(f => {
    new vm.Script(read('js/' + f), { filename: 'js/' + f });
  });
});
['index.html', 'admin.html', 'submit.html'].forEach(page => {
  test(page + ': 연결된 파일이 모두 있다', () => {
    const html = read(page), refs = [...html.matchAll(/(?:src|href|content)="([^"#][^"]*)"/g)].map(m => m[1])
      .filter(u => !/['+ ]/.test(u) && !/^(https?:|mailto:|data:|tel:|\/\/)/.test(u) && /\.(js|css|webp|png|jpg|svg|ico|html)(\?|$)/.test(u));
    assert(refs.length > 3, '참조가 너무 적음');
    refs.forEach(u => assert(exists(u.replace(/\?.*$/, '').replace(/^\.\//, '')), page + ' → ' + u + ' 파일 없음'));
  });
});
test('화면 요소 이름: 스크립트가 찾는 id가 HTML에 있다', () => {
  [['js/app.js', 'index.html'], ['js/admin.js', 'admin.html'], ['js/autocert-admin.js', 'admin.html'], ['js/submit.js', 'submit.html']].forEach(([js, page]) => {
    const html = read(page), ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]));
    const code = read(js), dynamic = new Set([...code.matchAll(/id="([^"]+)"/g)].map(m => m[1]));   // 스크립트가 직접 만드는 요소
    const used = [...new Set([...code.matchAll(/\$\('([A-Za-z0-9_-]+)'\)/g)].map(m => m[1]))];
    const missing = used.filter(id => !ids.has(id) && !dynamic.has(id));
    assert.deepStrictEqual(missing, [], js + ' → ' + page + '에 없는 id: ' + missing.join(', '));
  });
});
test('구역·탐사선 이미지가 모두 있다', () => {
  const R = load(['js/engine.js']).Race;
  R.ZONES.forEach(z => assert(exists('assets/planets/' + z.img + '.webp'), z.img));
  R.SHIPS.forEach(s => assert(exists('assets/ships/' + s.id + '.webp'), s.id));
});
test('스크립트 순서: 엔진 → 보조 모듈 → 데이터 → 화면', () => {
  const idx = (html, s) => html.indexOf(s);
  const a = read('admin.html');
  assert(idx(a, 'js/engine.js') < idx(a, 'js/ops.js') && idx(a, 'js/ops.js') < idx(a, 'data/race.js') && idx(a, 'data/race.js') < idx(a, 'js/admin.js'));
  const i = read('index.html');
  assert(idx(i, 'js/engine.js') < idx(i, "'race'") && idx(i, "'race'") < idx(i, 'js/app.js'));
  assert(idx(a, 'js/autocert.js') < idx(a, 'js/admin.js') && idx(a, 'js/admin.js') < idx(a, 'js/autocert-admin.js'), '자동 인증 탭은 admin.js 다음');
  const s = read('submit.html');
  assert(idx(s, 'js/engine.js') < idx(s, 'js/autocert.js') && idx(s, 'js/autocert.js') < idx(s, 'data/race.js') && idx(s, 'data/race.js') < idx(s, 'js/submit.js'));
});
test('배포에 인증 페이지가 포함된다', () => {
  assert(/cp -R [^\n]*submit\.html/.test(read('.github/workflows/deploy.yml')), 'deploy.yml cp 목록에 submit.html 없음');
});
test('저장소 맨 위에 테스트 스크린샷 같은 잡파일이 없다', () => {
  const stray = fs.readdirSync(ROOT).filter(f => /\.(png|jpe?g|gif|webp|mov|mp4|zip|xlsx)$/i.test(f));
  assert.deepStrictEqual(stray, []);
});
