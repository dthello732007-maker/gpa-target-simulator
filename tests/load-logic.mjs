// Adapter: file test DUY NHẤT được phép sửa khi logic chuyển sang module khác.
import fs from 'node:fs';
import vm from 'node:vm';

const cfgSrc = fs.readFileSync(new URL('../public/config.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const src = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

function grab(start) {
  const i = src.search(start);
  if (i < 0) throw new Error('Không tìm thấy trong index.html: ' + start);
  const rest = src.slice(i);
  const first = rest.slice(0, rest.indexOf('\n'));
  if (/(;|\})\s*$/.test(first)) return first;
  return rest.slice(0, rest.search(/\n(\}|\]\)|\}\));?[ \t]*(?=\n)/) + 1) + rest.slice(rest.search(/\n(\}|\]\)|\}\));?[ \t]*(?=\n)/) + 1).split('\n')[0];
}
const fn = n => grab(new RegExp('^function ' + n + '\\(', 'm'));
const co = n => grab(new RegExp('^const ' + n + '\\b', 'm'));

const code = [
  co('L'), co('MIN'), co('r2'), co('normalizeName'), co('grade'),
  co('DEFAULT_PRACTICE_NAMES'), co('TU_CAT_LABELS'),
  ...['gpaRankLabel', 'solve', 'calc', 'tuitionCourseKey', 'detectTuitionCat',
      'getCoursePracticeCr', 'computeCourseTuition'].map(fn),
].join('\n');

function sandbox(extra) {
  const ctx = vm.createContext({ ...extra });
  vm.runInContext(cfgSrc + '\n' + code + '\nthis.api={grade,L,P,gpaRankLabel,calc,computeCourseTuition};', ctx);
  return ctx.api;
}

export function gpaScenario({ semesters, k = 0, target = '3.2', floor = 0, plan = 0, mode = 'ky' }) {
  const els = {}, shown = {};
  const el = id => els[id] ||= { value: '', textContent: '', innerHTML: '', className: '', classList: { toggle() {} } };
  Object.assign(el('ky'), { value: k }); el('floor').value = floor; el('plan').value = plan; el('mode').value = mode;
  const noop = () => {};
  const D = structuredClone(semesters);
  const api = sandbox({
    D, $: el, targetInput: { value: target }, targetNumber: () => target === '' ? NaN : Number(target.replace(',', '.')),
    has: x => x.d !== '', renderRollingNumber: (e, v) => { for (const id in els) if (els[id] === e) shown[id] = v; },
    syncCustomSelect: noop, getStorageScope: () => null, updateSyncStatusUI: noop, updateAccountSummary: noop,
    activeTab: '', renderCurriculum: noop, renderTuition: noop, curriculumDirty: false, tuitionDirty: false,
  });
  api.calc();
  return { ...shown, msg: el('msg').innerHTML, goiY: D[k].map((_, j) => el('r' + j).textContent) };
}

export const gradeOf = score => { const a = sandbox({}); const i = a.grade(String(score)); return [a.L[i], a.P[i]]; };
export const rankOf = g => sandbox({}).gpaRankLabel(g);
export function tuitionOf(course, rule, price = 770000, hlhp = 1) {
  const r = sandbox({ tuitionState: { rule, price, hlhp, overrides: {} } }).computeCourseTuition(0, course);
  return { cat: r.cat, tchp: r.tchp, amount: r.amount };
}
