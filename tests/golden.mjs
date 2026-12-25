import fs from 'node:fs';
import assert from 'node:assert/strict';
import { gpaScenario, gradeOf, rankOf, tuitionOf } from './load-logic.mjs';

const c = (n, cr, d = '', extra = {}) => ({ n, c: cr, d, k: '1', ...extra });
const sem = [
  [c('Triết học', 3, '7.3'), c('Giải tích', 3, '9.9'), c('Kỹ thuật số', 3, '8.2')],
  [c('Toán rời rạc', 3, '6.2'), c('Mạng máy tính', 3), c('Đồ án', 2), c('Tiếng Anh', 5, '4.7'), c('Môn tắt', 2, '', { off: true })],
];
const names = ['Triết học Mác-Lênin', 'Kỹ thuật lập trình', 'Tiếng Anh CNTT 1', 'Thực tập doanh nghiệp',
  'Đồ án tốt nghiệp', 'Giáo dục thể chất', 'Cơ sở dữ liệu'];

const out = {
  grades: Array.from({ length: 101 }, (_, i) => gradeOf((i / 10).toFixed(1))),
  ranks: [0, 1.99, 2, 2.49, 2.5, 3.19, 3.2, 3.59, 3.6, 4].map(rankOf),
  gpa: [], tuition: [],
};
for (const target of ['', '2.0', '2.8', '3.2', '3.6', '4', '5'])
  for (const plan of [0, 1, 2]) for (const floor of [0, 3]) for (const mode of ['ky', 'tl'])
    out.gpa.push(gpaScenario({ semesters: sem, k: 1, target, plan, floor, mode }));
for (const rule of ['k19', 'k20']) for (const n of names) for (const cr of [2, 3, 7])
  for (const th of [undefined, 0, 1]) out.tuition.push(tuitionOf(c(n, cr, '', th === undefined ? {} : { th }), rule));
for (const cat of ['general', 'foundation', 'major', 'lab'])
  for (const rule of ['k19', 'k20']) out.tuition.push(tuitionOf(c('Môn thử', 3, '', { th: 1, cat }), rule, 600000, 1.2));

const file = new URL('./golden.json', import.meta.url);
if (process.argv[2] === 'record') {
  if (fs.existsSync(file)) throw new Error('golden.json đã tồn tại, không ghi đè.');
  fs.writeFileSync(file, JSON.stringify(out));
  console.log(`Đã chụp ${out.gpa.length} kịch bản GPA, ${out.tuition.length} kịch bản học phí.`);
} else {
  assert.deepStrictEqual(JSON.parse(JSON.stringify(out)), JSON.parse(fs.readFileSync(file)));
  console.log('OK: logic giống hệt bản đã chụp.');
}
