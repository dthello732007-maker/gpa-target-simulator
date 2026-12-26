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

// 7. Khóa học phí không còn khóa cứng k20/k19: thêm khóa mới, chặn mã sai / trùng, chặn xóa khóa mặc định / khóa cuối
const { addTuitionRule, removeTuitionRule, validateSiteConfig, validatePromptsConfig, isSafeLinkUrl, configsEqual, diffSiteConfigs, diffPromptsConfigs } = ctx.utils;
const withK21 = addTuitionRule(baseCfg, { key: 'k21', label: 'K21+', lt: 1.0, th: 2.5 });
assert.equal(validateTuitionConfig(withK21).ok, true, 'thêm khóa k21 phải hợp lệ');
assert.equal(withK21.rules.k21.label, 'K21+');
assert.deepEqual(
  JSON.parse(JSON.stringify(withK21.rules.k21.byCat)),
  JSON.parse(JSON.stringify(baseCfg.rules[baseCfg.defaultRule].byCat)),
  'khóa mới phải sao chép hệ số theo nhóm từ khóa mặc định'
);
assert.equal(baseCfg.rules.k21, undefined, 'addTuitionRule không được sửa cấu hình gốc');
assert.ok(diffTuitionConfigs(baseCfg, withK21).some(d => d.label === 'Thêm khóa k21'), 'diff phải báo "Thêm khóa k21"');
const publishedK21 = buildPublishedConfig(baseCfg, withK21);
assert.equal(publishedK21.priceVer, baseCfg.priceVer, 'thêm khóa (không đổi giá) thì giữ nguyên priceVer');
assert.throws(() => addTuitionRule(baseCfg, { key: 'k20' }), /đã tồn tại/, 'trùng mã khóa phải bị chặn');
assert.throws(() => addTuitionRule(baseCfg, { key: 'K 21' }), 'mã khóa có chữ hoa/khoảng trắng phải bị chặn');
assert.throws(() => addTuitionRule(baseCfg, { key: '<b>' }), 'mã khóa có ký tự lạ phải bị chặn');
assert.throws(() => addTuitionRule(baseCfg, { key: 'k22', lt: 0 }), 'hệ số LT = 0 của khóa mới phải bị chặn');
assert.throws(() => removeTuitionRule(baseCfg, baseCfg.defaultRule), /mặc định/, 'không được xóa khóa mặc định');
const onlyK20 = removeTuitionRule(baseCfg, 'k19');
assert.equal(validateTuitionConfig(onlyK20).ok, true, 'cấu hình chỉ còn k20 (không có k19) vẫn hợp lệ');
assert.ok(diffTuitionConfigs(baseCfg, onlyK20).some(d => d.label === 'Xóa khóa k19'), 'diff phải báo "Xóa khóa k19"');
assert.throws(() => removeTuitionRule(onlyK20, 'k20'), 'không được xóa khóa cuối cùng / khóa mặc định');
const noDefault = ctx.utils.cloneJson(baseCfg);
noDefault.defaultRule = 'k99';
assert.equal(validateTuitionConfig(noDefault).ok, false, 'defaultRule không tồn tại phải bị chặn');
const emptyRules = ctx.utils.cloneJson(baseCfg);
emptyRules.rules = {};
assert.equal(validateTuitionConfig(emptyRules).ok, false, 'rules rỗng phải bị chặn');

// 8. key `site`
const siteDefault = vm.runInContext('SITE_CONFIG', ctx);
assert.equal(validateSiteConfig(siteDefault).ok, true, 'SITE_CONFIG mặc định trong config.js phải hợp lệ');
const site = o => {
  const s = JSON.parse(JSON.stringify(siteDefault));
  Object.assign(s.banner, o.banner || {});
  Object.assign(s.features, o.features || {});
  return s;
};
assert.equal(validateSiteConfig(site({ banner: { enabled: true, message: 'Lịch đăng ký mở 05/01', style: 'warning', linkUrl: 'https://sv.haui.edu.vn', linkLabel: 'Xem', autoHideSec: 30 } })).ok, true, 'banner hợp lệ phải qua');
assert.equal(validateSiteConfig(site({ banner: { enabled: true, linkUrl: '/#tuition', message: 'x' } })).ok, true, 'link nội bộ bắt đầu bằng / phải qua');
assert.equal(validateSiteConfig(site({ banner: { enabled: true, message: '   ' } })).ok, false, 'bật banner mà nội dung trống phải bị chặn');
assert.equal(validateSiteConfig(site({ banner: { message: 'a'.repeat(501) } })).ok, false, 'nội dung > 500 ký tự phải bị chặn');
assert.equal(validateSiteConfig(site({ banner: { style: 'danger' } })).ok, false, 'kiểu màu lạ phải bị chặn');
assert.equal(validateSiteConfig(site({ banner: { autoHideSec: -1 } })).ok, false, 'autoHideSec âm phải bị chặn');
assert.equal(validateSiteConfig(site({ banner: { autoHideSec: 3601 } })).ok, false, 'autoHideSec > 3600 phải bị chặn');
assert.equal(validateSiteConfig(site({ banner: { autoHideSec: 1.5 } })).ok, false, 'autoHideSec lẻ phải bị chặn');
assert.equal(validateSiteConfig(site({ banner: { enabled: 'true' } })).ok, false, 'enabled phải là boolean');
assert.equal(validateSiteConfig(site({ banner: { linkLabel: 'x'.repeat(61) } })).ok, false, 'linkLabel > 60 ký tự phải bị chặn');
for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', '//evil.example', '/\\evil.example', 'data:text/html,x', 'http://a b', 'evil.example']) {
  assert.equal(isSafeLinkUrl(bad), false, `link "${bad}" phải bị coi là không an toàn`);
  assert.equal(validateSiteConfig(site({ banner: { linkUrl: bad } })).ok, false, `link "${bad}" phải bị chặn`);
}
assert.equal(validateSiteConfig(site({ features: { aiScan: 'no' } })).ok, false, 'features phải là boolean');
const noFeatures = JSON.parse(JSON.stringify(siteDefault));
delete noFeatures.features;
assert.equal(validateSiteConfig(noFeatures).ok, false, 'thiếu features phải bị chặn');
assert.equal(validateSiteConfig(null).ok, false, 'site null phải bị chặn');
const siteOff = site({ features: { aiScan: false } });
assert.ok(diffSiteConfigs(siteDefault, siteOff).some(d => d.label === 'Tính năng: Quét ảnh AI' && d.before === 'Bật' && d.after === 'Tắt'), 'diff site phải báo tắt Quét ảnh AI');
// imageUrl (tùy chọn)
assert.equal(validateSiteConfig(site({ banner: { enabled: true, message: '', imageUrl: 'https://example.com/a.png' } })).ok, true, 'chỉ có ảnh hợp lệ vẫn bật được thông báo nổi');
assert.equal(validateSiteConfig(site({ banner: { enabled: true, message: 'hi', imageUrl: '/icons/dog-icon-512.png' } })).ok, true, 'ảnh nội bộ / phải qua');
assert.equal(validateSiteConfig(site({ banner: { enabled: true, message: 'hi', imageUrl: 'javascript:alert(1)' } })).ok, false, 'ảnh javascript: phải bị chặn');
assert.equal(validateSiteConfig(site({ banner: { enabled: true, message: 'hi', imageUrl: '//evil.example/a.png' } })).ok, false, 'ảnh //evil phải bị chặn');
assert.ok(diffSiteConfigs(siteDefault, site({ banner: { imageUrl: 'https://example.com/a.png' } })).some(d => d.label === 'Banner: ảnh'), 'diff site phải báo đổi ảnh');
// targeting & schedule
assert.equal(validateSiteConfig(site({ banner: { enabled: true, message: 'Riêng', targetMode: 'selected', targetEmails: ['a@haui.edu.vn', 'b@gmail.com'] } })).ok, true, 'chỉ định email hợp lệ phải qua');
assert.equal(validateSiteConfig(site({ banner: { enabled: true, message: 'Riêng', targetMode: 'selected', targetEmails: [] } })).ok, false, 'chọn selected mà không có email phải bị chặn');
assert.equal(validateSiteConfig(site({ banner: { enabled: true, message: 'Riêng', targetMode: 'selected', targetEmails: ['not-an-email'] } })).ok, false, 'email sai định dạng phải bị chặn');
assert.equal(validateSiteConfig(site({ banner: { enabled: true, message: 'Hẹn giờ', startAt: '2026-12-26T00:00:00.000Z', endAt: '2026-12-30T23:59:00.000Z' } })).ok, true, 'lịch hợp lệ phải qua');
assert.equal(validateSiteConfig(site({ banner: { enabled: true, message: 'Sai lịch', startAt: '2026-12-30T00:00:00.000Z', endAt: '2026-12-26T00:00:00.000Z' } })).ok, false, 'endAt trước startAt phải bị chặn');
assert.equal(validateSiteConfig(site({ banner: { enabled: true, message: 'Sai ngày', startAt: 'not-a-date' } })).ok, false, 'startAt sai định dạng phải bị chặn');
assert.ok(diffSiteConfigs(siteDefault, site({ banner: { targetMode: 'selected', targetEmails: ['a@gmail.com'] } })).some(d => d.label === 'Banner: đối tượng'), 'diff phải báo đổi đối tượng');

// 9. key `prompts`
const promptsDefault = vm.runInContext('PROMPTS_CONFIG', ctx);
assert.equal(validatePromptsConfig(promptsDefault).ok, true, 'PROMPTS_CONFIG mặc định trong config.js phải hợp lệ');
assert.match(promptsDefault.chatgptPrompt, /Kỳ \| Tên môn học \| TC \| TH \| Nhóm \| Nhãn \| Điểm/, 'prompt mặc định phải giữ đúng định dạng bảng');
assert.equal(validatePromptsConfig({ ...promptsDefault, chatgptPrompt: '' }).ok, false, 'prompt trống phải bị chặn');
assert.equal(validatePromptsConfig({ ...promptsDefault, aiSampleText: '   \n ' }).ok, false, 'mẫu thử chỉ có khoảng trắng phải bị chặn');
assert.equal(validatePromptsConfig({ ...promptsDefault, aiSampleText: 'x'.repeat(8001) }).ok, false, 'mẫu thử > 8000 ký tự phải bị chặn');
assert.equal(validatePromptsConfig({ chatgptPrompt: 'a' }).ok, false, 'thiếu aiSampleText phải bị chặn');
assert.equal(diffPromptsConfigs(promptsDefault, { ...promptsDefault, aiSampleText: 'Mới' }).length, 1, 'diff prompts phải báo 1 thay đổi');

// 10. So sánh ổn định bỏ qua thứ tự key (jsonb trên Postgres có thể đổi thứ tự)
assert.equal(configsEqual({ a: 1, b: { c: 2, d: 3 } }, { b: { d: 3, c: 2 }, a: 1 }), true, 'configsEqual phải bỏ qua thứ tự key');
assert.equal(configsEqual({ a: 1 }, { a: 2 }), false);

// 11. key `billing` (Gói nạp AI & lượt miễn phí mỗi ngày)
const { validateBillingConfig, diffBillingConfigs } = ctx.utils;
const billingDefault = vm.runInContext('BILLING_CONFIG', ctx);
assert.equal(validateBillingConfig(billingDefault).ok, true, 'BILLING_CONFIG mặc định phải hợp lệ');
assert.equal(validateBillingConfig({ ...billingDefault, dailyFreeLimit: 0 }).ok, true, 'dailyFreeLimit = 0 phải hợp lệ');
assert.equal(validateBillingConfig({ ...billingDefault, dailyFreeLimit: -1 }).ok, false, 'dailyFreeLimit âm phải bị chặn');
assert.equal(validateBillingConfig({ ...billingDefault, dailyFreeLimit: 51 }).ok, false, 'dailyFreeLimit > 50 phải bị chặn');
assert.equal(validateBillingConfig({ ...billingDefault, packages: [] }).ok, false, 'danh sách gói rỗng phải bị chặn');
const allDisabled = { ...billingDefault, packages: billingDefault.packages.map(p => ({ ...p, enabled: false })) };
assert.equal(validateBillingConfig(allDisabled).ok, false, 'tắt hết gói phải bị chặn');
const dupId = { ...billingDefault, packages: [billingDefault.packages[0], { ...billingDefault.packages[0] }] };
assert.equal(validateBillingConfig(dupId).ok, false, 'trùng mã gói phải bị chặn');
const badAmt = { ...billingDefault, packages: [{ ...billingDefault.packages[0], amount: 500 }] };
assert.equal(validateBillingConfig(badAmt).ok, false, 'giá < 1000đ phải bị chặn');
const badCr = { ...billingDefault, packages: [{ ...billingDefault.packages[0], credits: 0 }] };
assert.equal(validateBillingConfig(badCr).ok, false, 'số lượt <= 0 phải bị chặn');
const billingMod = {
  ...billingDefault,
  dailyFreeLimit: 5,
  packages: billingDefault.packages.map(p => (p.id === 'p3k' ? { ...p, amount: 4000, credits: 10 } : p)),
};
const bDiff = diffBillingConfigs(billingDefault, billingMod);
assert.ok(bDiff.some(d => d.label === 'Lượt miễn phí / 24h' && d.before === '3' && d.after === '5'), 'diff billing phải báo đổi lượt miễn phí');
assert.ok(bDiff.some(d => d.label === 'Gói p3k'), 'diff billing phải báo đổi gói p3k');

console.log('OK: tất cả test admin-config đều pass.');
