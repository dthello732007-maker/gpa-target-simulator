import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const cfgSrc = fs.readFileSync(new URL('../public/config.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const utilsSrc = fs.readFileSync(new URL('../public/config-utils.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const htmlSrc = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

function grab(start) {
  const i = htmlSrc.search(start);
  if (i < 0) throw new Error('Không tìm thấy trong public/index.html: ' + start);
  const rest = htmlSrc.slice(i);
  const end = rest.search(/\n\}[ \t]*(?=\n)/) + 1;
  return rest.slice(0, end) + rest.slice(end).split('\n')[0];
}

const migFnCode = grab(/^function applyTuitionPriceMigrations\(/m);
const cacheConstCode = grab(/^const REMOTE_CONFIG_CACHE_KEY=/m);
const cacheFnCode = grab(/^function loadCachedRemoteConfig\(/m);

function makeCtx(storageMap = new Map()) {
  const localStorage = {
    getItem: k => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: k => storageMap.delete(k),
  };
  const ctx = vm.createContext({ localStorage });
  vm.runInContext(
    cfgSrc + '\n' + utilsSrc + '\n' + cacheConstCode + '\n' + cacheFnCode + '\n' + migFnCode +
    '\nthis.utils=TUITION_CONFIG_UTILS;this.getCfg=()=>TUITION_CONFIG;this.loadCache=loadCachedRemoteConfig;this.apply=applyTuitionPriceMigrations;this.CACHE_KEY=REMOTE_CONFIG_CACHE_KEY;',
    ctx
  );
  return ctx;
}

// 1. validateTuitionConfig chấp nhận public/config.js thật
const ctx = makeCtx();
const baseCfg = ctx.getCfg();
const { validateTuitionConfig, buildPublishedConfig, buildRestoredConfig, applyRemoteConfigSafely, diffTuitionConfigs } = ctx.utils;
assert.equal(validateTuitionConfig(baseCfg).ok, true, 'config.js gốc phải hợp lệ');

// 2. Chặn defaultPrice <= 0, presets rỗng, hệ số <= 0, priceVer < 1
assert.equal(validateTuitionConfig({ ...baseCfg, defaultPrice: 0 }).ok, false, 'defaultPrice = 0 phải bị chặn');
assert.equal(validateTuitionConfig({ ...baseCfg, defaultPrice: -5000 }).ok, false, 'defaultPrice < 0 phải bị chặn');
assert.equal(validateTuitionConfig({ ...baseCfg, presets: [] }).ok, false, 'presets rỗng phải bị chặn');
assert.equal(validateTuitionConfig({ ...baseCfg, priceVer: 0 }).ok, false, 'priceVer = 0 phải bị chặn');
const badRuleCfg = ctx.utils.cloneJson(baseCfg);
badRuleCfg.rules.k20.defaultMult.th = 0;
assert.equal(validateTuitionConfig(badRuleCfg).ok, false, 'hệ số th = 0 phải bị chặn');

// 3. buildPublishedConfig: đổi giá -> tăng priceVer & tự thêm migration
const draftPriceUp = ctx.utils.cloneJson(baseCfg);
draftPriceUp.defaultPrice = 847000;
const publishedV3 = buildPublishedConfig(baseCfg, draftPriceUp);
assert.equal(publishedV3.priceVer, 3, 'priceVer phải tăng 2 -> 3');
assert.deepEqual(
  JSON.parse(JSON.stringify(publishedV3.legacyPriceMigrations.at(-1))),
  { from: 770000, to: 847000, beforePriceVer: 3 },
  'phải tự thêm migration 770000 -> 847000 (beforePriceVer: 3)'
);
assert.ok(diffTuitionConfigs(baseCfg, publishedV3).some(d => d.label === 'Migration tự thêm'));

// Không đổi giá -> giữ nguyên priceVer và migrations
const draftSamePrice = ctx.utils.cloneJson(publishedV3);
draftSamePrice.stepPercent = 12;
const publishedSame = buildPublishedConfig(publishedV3, draftSamePrice);
assert.equal(publishedSame.priceVer, 3, 'không đổi giá thì giữ nguyên priceVer');
assert.equal(publishedSame.legacyPriceMigrations.length, publishedV3.legacyPriceMigrations.length);

// 4. buildRestoredConfig: khôi phục 847000 (v3) -> 770000 (v2) phải lên priceVer 4 & thêm migration ngược
const restoredV4 = buildRestoredConfig(publishedV3, baseCfg);
assert.equal(restoredV4.defaultPrice, 770000);
assert.equal(restoredV4.priceVer, 4, 'khôi phục đổi giá phải tăng priceVer lên 4, KHÔNG lùi về 2');
assert.deepEqual(
  JSON.parse(JSON.stringify(restoredV4.legacyPriceMigrations.at(-1))),
  { from: 847000, to: 770000, beforePriceVer: 4 },
  'khôi phục phải thêm migration 847000 -> 770000 (beforePriceVer: 4)'
);
assert.equal(ctx.apply(847000, 3, restoredV4), 770000, 'máy đang ở (847000, priceVer=3) phải chuyển về 770000');
assert.equal(ctx.apply(600000, 3, restoredV4), 600000, 'giá tự nhập 600000 vẫn giữ nguyên');

// 5. Không bao giờ hạ priceVer khi nhận config từ remote/cache
const downgradeRes = applyRemoteConfigSafely(publishedV3, baseCfg);
assert.equal(downgradeRes.applied, false, 'không được chấp nhận config có priceVer thấp hơn');
assert.equal(downgradeRes.reason, 'lower_price_ver');

// 6. Đã lên priceVer 3, người dùng tự nhập 770000, mở lại (cả khi offline) vẫn giữ 770000
const store = new Map();
// Giả lập cache localStorage đã lưu cấu hình Supabase priceVer=3 (từ lần mở online trước)
store.set(ctx.CACHE_KEY, JSON.stringify(publishedV3));
// Mở lại trang khi offline: config.js gốc vẫn là priceVer=2, nhưng loadCachedRemoteConfig nạp cache TRƯỚC
const offlineCtx = makeCtx(store);
const loaded = offlineCtx.loadCache();
assert.equal(loaded, true, 'phải nạp được cache remote config khi offline');
const activeCfg = offlineCtx.getCfg();
assert.equal(activeCfg.priceVer, 3, 'priceVer đang dùng phải là 3 (không hạ về 2)');
const savedUserPrice = 770000;
const savedUserPriceVer = Math.max(3, activeCfg.priceVer);
const restoredPrice = offlineCtx.apply(savedUserPrice, savedUserPriceVer, activeCfg);
assert.equal(restoredPrice, 770000, 'đã lên priceVer 3 và tự nhập 770000 thì mở lại offline vẫn giữ 770000');
assert.equal(savedUserPriceVer, 3, 'không bao giờ hạ priceVer đã lưu của người dùng');

console.log('OK: tất cả test admin-config đều pass.');
