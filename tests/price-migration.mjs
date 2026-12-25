import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const cfgSrc = fs.readFileSync(new URL('../public/config.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const htmlSrc = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

function grab(start) {
  const i = htmlSrc.search(start);
  if (i < 0) throw new Error('Không tìm thấy trong public/index.html: ' + start);
  const rest = htmlSrc.slice(i);
  const end = rest.search(/\n\}[ \t]*(?=\n)/) + 1;
  return rest.slice(0, end) + rest.slice(end).split('\n')[0];
}

const fnCode = grab(/^function applyTuitionPriceMigrations\(/m);
const ctx = vm.createContext({});
vm.runInContext(cfgSrc + '\n' + fnCode + '\nthis.apply=applyTuitionPriceMigrations;this.cfg=TUITION_CONFIG;', ctx);

const { apply, cfg } = ctx;

// 1. Dữ liệu cũ (chưa có priceVer hoặc priceVer=1) có giá 700000 -> 770000
assert.equal(apply(700000, undefined), 770000, 'missing priceVer: 700000 -> 770000');
assert.equal(apply(700000, 1), 770000, 'priceVer=1: 700000 -> 770000');

// 2. Giá tự nhập 600000 luôn giữ nguyên
assert.equal(apply(600000, undefined), 600000, 'custom price 600000 (no priceVer) must stay');
assert.equal(apply(600000, 1), 600000, 'custom price 600000 (priceVer=1) must stay');
assert.equal(apply(600000, cfg.priceVer), 600000, 'custom price 600000 (current priceVer) must stay');

// 3. Đã ở priceVer >= beforePriceVer thì không migrate nữa
assert.equal(apply(700000, 2), 700000, 'priceVer=2 must not migrate 700000');

// 4. Thử migration giả 770000 -> 800000 (và chuỗi 700000 -> 770000 -> 800000)
const mockCfg = {
  priceVer: 3,
  legacyPriceMigrations: [
    ...cfg.legacyPriceMigrations,
    { from: 770000, to: 800000, beforePriceVer: 3 },
  ],
};
assert.equal(apply(770000, 2, mockCfg), 800000, 'mock migration priceVer=2: 770000 -> 800000');
assert.equal(apply(700000, 1, mockCfg), 800000, 'chained migration priceVer=1: 700000 -> 770000 -> 800000');
assert.equal(apply(770000, 3, mockCfg), 770000, 'mock migration priceVer=3 must not migrate 770000');
assert.equal(apply(600000, 2, mockCfg), 600000, 'custom price 600000 unaffected by mock migration');

console.log('OK: tất cả test price migration đều pass.');
