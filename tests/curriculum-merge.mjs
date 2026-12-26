import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const cfgSrc = fs.readFileSync(new URL('../public/config.js', import.meta.url), 'utf8');
const utilsSrc = fs.readFileSync(new URL('../public/config-utils.js', import.meta.url), 'utf8');

const ctx = vm.createContext({});
vm.runInContext(cfgSrc + '\n' + utilsSrc + '\nthis.U=TUITION_CONFIG_UTILS;this.CC=CURRICULUM_CONFIG;', ctx);
const U = ctx.U;
const baseCfg = ctx.CC;

// 1. CURRICULUM_CONFIG mặc định trong config.js hợp lệ
assert.equal(U.validateCurriculumConfig(baseCfg).ok, true, 'CURRICULUM_CONFIG gốc phải hợp lệ');
assert.equal(baseCfg.semesters.length, 8, 'phải có 8 học kỳ');

// 2. Chặn id trùng, id sai, tên trống, TC <= 0 / > 15, th > c, nhãn sai, nhóm sai, semesters rỗng
const badDup = U.cloneJson(baseCfg);
badDup.semesters[1][0].id = badDup.semesters[0][0].id;
assert.equal(U.validateCurriculumConfig(badDup).ok, false, 'id trùng phải bị chặn');

const badId = U.cloneJson(baseCfg);
badId.semesters[0][0].id = 'BAD ID!';
assert.equal(U.validateCurriculumConfig(badId).ok, false, 'id sai định dạng phải bị chặn');

const badTc = U.cloneJson(baseCfg);
badTc.semesters[0][0].c = 0;
assert.equal(U.validateCurriculumConfig(badTc).ok, false, 'TC = 0 phải bị chặn');

const badTh = U.cloneJson(baseCfg);
badTh.semesters[0][0].th = badTh.semesters[0][0].c + 1;
assert.equal(U.validateCurriculumConfig(badTh).ok, false, 'TH > TC phải bị chặn');

const badTag = U.cloneJson(baseCfg);
badTag.semesters[0][0].t = 'Không tồn tại';
assert.equal(U.validateCurriculumConfig(badTag).ok, false, 'nhãn lạ phải bị chặn');

const badCat = U.cloneJson(baseCfg);
badCat.semesters[0][0].cat = 'unknown';
assert.equal(U.validateCurriculumConfig(badCat).ok, false, 'nhóm học phí lạ phải bị chặn');

assert.equal(U.validateCurriculumConfig({ schemaVer: 1, semesters: [] }).ok, false, 'semesters rỗng phải bị chặn');

// 3. mergeCurriculumWithUserData: đổi tên, chuyển kỳ, xóa môn có điểm, xóa môn chưa có điểm, thêm môn mới
const userData = [
  [
    { cid: 'c1_a', n: 'Giải tích cũ', c: 3, d: '8.5', k: '1', t: 'Bắt buộc', cat: 'general' },
    { cid: 'c1_b', n: 'Môn xóa có điểm', c: 2, d: '7.5', k: '1', t: 'Tự chọn', off: true },
    { cid: 'c1_c', n: 'Môn xóa chưa có điểm', c: 2, d: '', k: '1', t: 'Bắt buộc' },
  ],
  [
    { n: 'Kỹ thuật lập trình', c: 3, d: '9.0', k: '1', t: 'Bắt buộc' }, // dữ liệu cũ chưa có cid
  ],
];

const nextCfg = {
  schemaVer: 1,
  semesters: [
    [
      // Đổi tên c1_a -> Giải tích mới (giữ nguyên id)
      { id: 'c1_a', n: 'Giải tích mới', c: 3, th: 0, t: 'Bắt buộc', cat: 'general' },
      // Thêm môn mới
      { id: 'c1_new', n: 'Môn hoàn toàn mới', c: 2, th: 1, t: 'Tự chọn', cat: 'lab' },
    ],
    [
      // Chuyển Kỹ thuật lập trình sang kỳ 2 (khớp tên không cần cid)
      { id: 'c2_ktlt', n: 'Kỹ thuật lập trình', c: 3, th: 1, t: 'Bắt buộc' },
    ],
    [
      // Chuyển Giải tích mới? không, thử chuyển 1 môn có cid từ kỳ 1 sang kỳ 3
      { id: 'c1_moved', n: 'Môn chuyển kỳ', c: 3, th: 0, t: 'Bắt buộc' },
    ],
  ],
};

// Thêm 1 môn có cid ở kỳ 1 để test chuyển sang kỳ 3
userData[0].push({ cid: 'c1_moved', n: 'Môn chuyển kỳ (cũ)', c: 3, d: '8.0', k: '0', t: 'Bắt buộc' });

const merged = U.mergeCurriculumWithUserData(userData, nextCfg);
const s0 = merged.semesters[0];
const s1 = merged.semesters[1];
const s2 = merged.semesters[2];

// Đổi tên giữ nguyên điểm
const gA = s0.find(x => x.cid === 'c1_a');
assert.ok(gA, 'phải tìm thấy c1_a ở kỳ 1');
assert.equal(gA.n, 'Giải tích mới', 'phải cập nhật tên mới');
assert.equal(gA.d, '8.5', 'phải giữ nguyên điểm 8.5');
assert.equal(gA.k, '1', 'phải giữ nguyên k');

// Xóa môn CÓ điểm -> phải giữ lại
const gB = s0.find(x => x.cid === 'c1_b');
assert.ok(gB, 'môn xóa nhưng đã có điểm PHẢI được giữ lại');
assert.equal(gB.d, '7.5', 'phải giữ nguyên điểm 7.5');
assert.equal(gB.off, true, 'phải giữ nguyên cờ off');

// Xóa môn CHƯA có điểm -> bỏ đi
assert.equal(s0.some(x => x.cid === 'c1_c'), false, 'môn xóa chưa có điểm phải được bỏ');

// Thêm môn mới -> d rỗng
const gNew = s0.find(x => x.cid === 'c1_new');
assert.ok(gNew, 'phải thêm môn mới');
assert.equal(gNew.d, '', 'môn mới phải có điểm rỗng');
assert.equal(gNew.th, 1, 'phải giữ TC thực hành');

// Chuyển kỳ theo cid -> điểm đi theo môn, không nhân đôi
const movedCourse = s2.find(x => x.cid === 'c1_moved');
assert.ok(movedCourse, 'môn chuyển kỳ phải xuất hiện ở kỳ 3');
assert.equal(movedCourse.d, '8.0', 'điểm 8.0 phải đi theo môn sang kỳ 3');
assert.equal(movedCourse.k, '0', 'cờ k=0 phải đi theo môn');
assert.equal(movedCourse.n, 'Môn chuyển kỳ', 'phải cập nhật tên mới');
assert.equal(s0.some(x => x.cid === 'c1_moved'), false, 'không được nhân đôi ở kỳ cũ');

// Dữ liệu cũ chưa có cid -> khớp tên & gắn cid
const ktlt = s1.find(x => x.cid === 'c2_ktlt');
assert.ok(ktlt, 'dữ liệu cũ không có cid phải khớp được theo tên và gắn cid');
assert.equal(ktlt.d, '9.0', 'phải giữ nguyên điểm 9.0');

// 4. Diff phân biệt rõ thêm/xóa/chuyển kỳ/sửa
const prevDiff = { schemaVer: 1, semesters: [[{ id: 'c1_a', n: 'A', c: 3, th: 0, t: 'Bắt buộc' }, { id: 'c1_b', n: 'B', c: 2, th: 0, t: 'Bắt buộc' }], []] };
const nextDiff = { schemaVer: 1, semesters: [[{ id: 'c1_a', n: 'A2', c: 3, th: 0, t: 'Bắt buộc' }, { id: 'c1_c', n: 'C', c: 2, th: 0, t: 'Tự chọn' }], [{ id: 'c1_b', n: 'B', c: 2, th: 0, t: 'Bắt buộc' }]] };
const diffs = U.diffCurriculumConfigs(prevDiff, nextDiff);
assert.ok(diffs.some(d => d.label.includes('Thêm môn')), 'diff phải có Thêm môn');
assert.ok(diffs.some(d => d.label.includes('Sửa môn')), 'diff phải có Sửa môn');
assert.ok(diffs.some(d => d.label.includes('Chuyển kỳ')), 'diff phải có Chuyển kỳ');

// 5. Dán nhiều môn một lúc
const bulk = U.parseBulkCurriculumText(
  'Kỳ | Tên môn | TC | TH | Nhóm | Nhãn\n' +
  'Giải tích | 3 | 0 | Đại cương | Bắt buộc\n' +
  '3 | Mạng máy tính | 3 | 1 | Chuyên ngành | Bắt buộc\n' +
  'Dòng lỗi không có dấu gạch',
  0,
  8
);
assert.equal(bulk.items.length, 2, 'phải parse được 2 môn hợp lệ');
assert.equal(bulk.errors.length, 1, 'phải báo 1 dòng lỗi');
assert.equal(bulk.items[0].semIdx, 0);
assert.equal(bulk.items[1].semIdx, 2);
assert.equal(bulk.items[1].th, 1);
assert.equal(bulk.items[1].cat, 'major');

console.log('OK: tất cả test curriculum-merge đều pass.');
