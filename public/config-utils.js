/*
 * Hàm dùng chung kiểm tra, xuất bản, khôi phục và so sánh cấu hình học phí.
 * Được dùng bởi public/index.html, public/admin.html và tests/admin-config.mjs.
 */
(function (root) {
  const RULE_KEY_RE = /^[a-z0-9_-]{2,24}$/;

  function cloneJson(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function isPositiveInt(v) {
    return typeof v === 'number' && Number.isInteger(v) && v > 0;
  }

  function isNonNegInt(v) {
    return typeof v === 'number' && Number.isInteger(v) && v >= 0;
  }

  function isPositiveFinite(v) {
    return typeof v === 'number' && Number.isFinite(v) && v > 0;
  }

  function validateTuitionConfig(cfg) {
    const errors = [];
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) {
      return { ok: false, errors: ['Cấu hình phải là một đối tượng JSON.'] };
    }

    if (!isPositiveInt(cfg.defaultPrice) || cfg.defaultPrice > 100000000) {
      errors.push('defaultPrice phải là số nguyên lớn hơn 0 (tối đa 100.000.000).');
    }
    if (!isPositiveFinite(cfg.defaultHlhp) || cfg.defaultHlhp > 5) {
      errors.push('defaultHlhp phải là số lớn hơn 0 và nhỏ hơn hoặc bằng 5.');
    }
    if (!isPositiveInt(cfg.priceVer)) {
      errors.push('priceVer phải là số nguyên >= 1.');
    }
    if (!isPositiveFinite(cfg.stepPercent) || cfg.stepPercent > 100) {
      errors.push('stepPercent phải là số trong khoảng (0, 100].');
    }

    if (!Array.isArray(cfg.presets) || cfg.presets.length < 1 || cfg.presets.length > 12) {
      errors.push('presets phải có từ 1 đến 12 mức giá.');
    } else {
      cfg.presets.forEach((p, idx) => {
        if (!p || typeof p !== 'object') {
          errors.push(`presets[${idx}] không hợp lệ.`);
          return;
        }
        if (!isNonNegInt(p.price) || p.price > 100000000) {
          errors.push(`presets[${idx}].price phải là số nguyên >= 0.`);
        }
        if (typeof p.label !== 'string' || !p.label.trim()) {
          errors.push(`presets[${idx}].label không được để trống.`);
        }
      });
    }

    if (!Array.isArray(cfg.legacyPriceMigrations)) {
      errors.push('legacyPriceMigrations phải là mảng.');
    } else {
      cfg.legacyPriceMigrations.forEach((m, idx) => {
        if (!m || typeof m !== 'object') {
          errors.push(`legacyPriceMigrations[${idx}] không hợp lệ.`);
          return;
        }
        if (!isNonNegInt(m.from) || !isNonNegInt(m.to) || !isPositiveInt(m.beforePriceVer)) {
          errors.push(`legacyPriceMigrations[${idx}] phải có from, to là số nguyên >= 0 và beforePriceVer >= 1.`);
        }
      });
    }

    if (!cfg.rules || typeof cfg.rules !== 'object' || Array.isArray(cfg.rules)) {
      errors.push('rules phải là một đối tượng.');
    } else {
      const ruleKeys = Object.keys(cfg.rules);
      if (ruleKeys.length < 1) {
        errors.push('rules phải có ít nhất 1 khóa học phí.');
      }
      if (ruleKeys.length > 12) {
        errors.push('rules tối đa 12 khóa học phí.');
      }
      for (const rk of ruleKeys) {
        if (!RULE_KEY_RE.test(rk)) {
          errors.push(`Mã khóa "${rk}" chỉ gồm a-z, 0-9, "_" hoặc "-" (2–24 ký tự).`);
        }
      }
      if (typeof cfg.defaultRule !== 'string' || !Object.prototype.hasOwnProperty.call(cfg.rules, cfg.defaultRule)) {
        errors.push('defaultRule phải tồn tại trong rules.');
      }
      for (const [rKey, rVal] of Object.entries(cfg.rules)) {
        if (!rVal || typeof rVal !== 'object') {
          errors.push(`rules.${rKey} không hợp lệ.`);
          continue;
        }
        if (typeof rVal.label !== 'string' || !rVal.label.trim()) {
          errors.push(`rules.${rKey}.label không được để trống.`);
        }
        if (typeof rVal.note !== 'string' || !rVal.note.trim()) {
          errors.push(`rules.${rKey}.note không được để trống.`);
        }
        if (!rVal.defaultMult || !isPositiveFinite(rVal.defaultMult.lt) || !isPositiveFinite(rVal.defaultMult.th)) {
          errors.push(`rules.${rKey}.defaultMult phải có lt > 0 và th > 0.`);
        }
        if (!rVal.byCat || typeof rVal.byCat !== 'object' || Array.isArray(rVal.byCat)) {
          errors.push(`rules.${rKey}.byCat phải là đối tượng.`);
        } else {
          for (const [catKey, m] of Object.entries(rVal.byCat)) {
            if (!m || typeof m !== 'object') {
              errors.push(`rules.${rKey}.byCat.${catKey} không hợp lệ.`);
              continue;
            }
            if (m.flat !== undefined) {
              if (!isPositiveFinite(m.flat)) {
                errors.push(`rules.${rKey}.byCat.${catKey}.flat phải > 0.`);
              }
            } else if (!isPositiveFinite(m.lt) || !isPositiveFinite(m.th)) {
              errors.push(`rules.${rKey}.byCat.${catKey} phải có flat > 0 hoặc cả lt > 0 và th > 0.`);
            }
          }
        }
      }
    }

    return { ok: errors.length === 0, errors };
  }

  function buildPublishedConfig(currentCfg, draftCfg) {
    const next = cloneJson(draftCfg);
    const curVer = isPositiveInt(currentCfg?.priceVer) ? currentCfg.priceVer : 1;
    const curMigs = Array.isArray(currentCfg?.legacyPriceMigrations)
      ? cloneJson(currentCfg.legacyPriceMigrations)
      : [];

    if (next.defaultPrice !== currentCfg.defaultPrice) {
      const nextVer = curVer + 1;
      next.priceVer = nextVer;
      next.legacyPriceMigrations = [
        ...curMigs,
        {
          from: currentCfg.defaultPrice,
          to: next.defaultPrice,
          beforePriceVer: nextVer,
        },
      ];
    } else {
      next.priceVer = curVer;
      next.legacyPriceMigrations = curMigs;
    }

    const check = validateTuitionConfig(next);
    if (!check.ok) {
      const err = new Error(check.errors[0]);
      err.errors = check.errors;
      throw err;
    }
    return next;
  }

  function buildRestoredConfig(currentCfg, targetHistoryCfg) {
    const next = cloneJson(targetHistoryCfg);
    const curVer = isPositiveInt(currentCfg?.priceVer) ? currentCfg.priceVer : 1;
    const curMigs = Array.isArray(currentCfg?.legacyPriceMigrations)
      ? cloneJson(currentCfg.legacyPriceMigrations)
      : [];

    // Không bao giờ lùi priceVer; nếu đơn giá đổi so với bản hiện tại thì tăng priceVer và thêm migration mới.
    if (next.defaultPrice !== currentCfg.defaultPrice) {
      const nextVer = curVer + 1;
      next.priceVer = nextVer;
      next.legacyPriceMigrations = [
        ...curMigs,
        {
          from: currentCfg.defaultPrice,
          to: next.defaultPrice,
          beforePriceVer: nextVer,
        },
      ];
    } else {
      next.priceVer = curVer;
      next.legacyPriceMigrations = curMigs;
    }

    const check = validateTuitionConfig(next);
    if (!check.ok) {
      const err = new Error(check.errors[0]);
      err.errors = check.errors;
      throw err;
    }
    return next;
  }

  function diffTuitionConfigs(prevCfg, nextCfg) {
    const changes = [];
    if (!prevCfg || !nextCfg) return changes;

    const scalarFields = [
      ['defaultPrice', 'Đơn giá mặc định'],
      ['defaultHlhp', 'Hệ số lớp mặc định'],
      ['defaultRule', 'Khóa mặc định'],
      ['stepPercent', 'Bước tăng nhanh (%)'],
      ['priceVer', 'Phiên bản giá (priceVer)'],
    ];
    for (const [key, label] of scalarFields) {
      if (prevCfg[key] !== nextCfg[key]) {
        changes.push({ label, before: String(prevCfg[key]), after: String(nextCfg[key]) });
      }
    }

    const prevPresets = JSON.stringify(prevCfg.presets || []);
    const nextPresets = JSON.stringify(nextCfg.presets || []);
    if (prevPresets !== nextPresets) {
      const fmt = arr => (arr || []).map(p => `${p.label} (${p.price})`).join(', ');
      changes.push({ label: 'Nút chọn giá (presets)', before: fmt(prevCfg.presets), after: fmt(nextCfg.presets) });
    }

    const prevMigs = Array.isArray(prevCfg.legacyPriceMigrations) ? prevCfg.legacyPriceMigrations.length : 0;
    const nextMigs = Array.isArray(nextCfg.legacyPriceMigrations) ? nextCfg.legacyPriceMigrations.length : 0;
    if (nextMigs > prevMigs) {
      const added = nextCfg.legacyPriceMigrations.slice(prevMigs);
      changes.push({
        label: 'Migration tự thêm',
        before: `${prevMigs} mục`,
        after: added.map(m => `${m.from} → ${m.to} (khi priceVer < ${m.beforePriceVer})`).join('; '),
      });
    }

    const ruleKeys = Array.from(new Set([...Object.keys(prevCfg.rules || {}), ...Object.keys(nextCfg.rules || {})]));
    for (const rk of ruleKeys) {
      const pr = prevCfg.rules?.[rk];
      const nr = nextCfg.rules?.[rk];
      if (!pr && nr) {
        changes.push({ label: `Thêm khóa ${rk}`, before: '', after: `${nr.label} · ${stableStringify(nr.defaultMult)}` });
        continue;
      }
      if (pr && !nr) {
        changes.push({ label: `Xóa khóa ${rk}`, before: `${pr.label} · ${stableStringify(pr.defaultMult)}`, after: '' });
        continue;
      }
      if (stableStringify(pr) !== stableStringify(nr)) {
        if (pr?.label !== nr?.label) {
          changes.push({ label: `Nhãn khóa ${rk}`, before: String(pr?.label ?? ''), after: String(nr?.label ?? '') });
        }
        if (pr?.note !== nr?.note) {
          changes.push({ label: `Chú thích ${rk}`, before: String(pr?.note ?? ''), after: String(nr?.note ?? '') });
        }
        if (stableStringify(pr?.defaultMult) !== stableStringify(nr?.defaultMult)) {
          changes.push({
            label: `Hệ số mặc định ${rk}`,
            before: stableStringify(pr?.defaultMult),
            after: stableStringify(nr?.defaultMult),
          });
        }
        if (stableStringify(pr?.byCat) !== stableStringify(nr?.byCat)) {
          changes.push({
            label: `Hệ số theo nhóm ${rk}`,
            before: stableStringify(pr?.byCat),
            after: stableStringify(nr?.byCat),
          });
        }
      }
    }

    return changes;
  }

  function applyRemoteConfigSafely(currentCfg, candidateCfg) {
    const check = validateTuitionConfig(candidateCfg);
    if (!check.ok) return { applied: false, config: currentCfg, reason: check.errors[0] };
    const curVer = isPositiveInt(currentCfg?.priceVer) ? currentCfg.priceVer : 0;
    if (candidateCfg.priceVer < curVer) {
      return { applied: false, config: currentCfg, reason: 'lower_price_ver' };
    }
    return { applied: true, config: cloneJson(candidateCfg), reason: null };
  }

  /* ===== So sánh ổn định (Postgres jsonb có thể đổi thứ tự key) ===== */
  function stableStringify(v) {
    if (v === undefined) return 'undefined';
    if (v === null || typeof v !== 'object') return JSON.stringify(v);
    if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
    return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}';
  }

  function configsEqual(a, b) {
    return stableStringify(a) === stableStringify(b);
  }

  /* ===== Thêm / xóa khóa học phí ===== */
  function addTuitionRule(cfg, opts) {
    const o = opts || {};
    const key = String(o.key || '').trim();
    if (!RULE_KEY_RE.test(key)) {
      throw new Error('Mã khóa chỉ gồm a-z, 0-9, "_" hoặc "-" (2–24 ký tự), ví dụ: k21.');
    }
    if (cfg.rules && Object.prototype.hasOwnProperty.call(cfg.rules, key)) {
      throw new Error(`Khóa "${key}" đã tồn tại.`);
    }
    const base = cfg.rules?.[cfg.defaultRule] || Object.values(cfg.rules || {})[0] || {};
    const next = cloneJson(cfg);
    next.rules = next.rules || {};
    const lt = o.lt !== undefined ? Number(o.lt) : Number(base.defaultMult?.lt ?? 1);
    const th = o.th !== undefined ? Number(o.th) : Number(base.defaultMult?.th ?? 1);
    next.rules[key] = {
      label: String(o.label ?? key.toUpperCase()).trim() || key.toUpperCase(),
      note: String(o.note ?? `HaUI ${key.toUpperCase()}: hệ số học phí theo quy định.`).trim(),
      defaultMult: { lt, th },
      byCat: cloneJson(base.byCat || {}),
    };
    const check = validateTuitionConfig(next);
    if (!check.ok) {
      const err = new Error(check.errors[0]);
      err.errors = check.errors;
      throw err;
    }
    return next;
  }

  function removeTuitionRule(cfg, key) {
    if (!cfg.rules || !Object.prototype.hasOwnProperty.call(cfg.rules, key)) {
      throw new Error(`Không có khóa "${key}".`);
    }
    if (key === cfg.defaultRule) {
      throw new Error('Không thể xóa khóa mặc định. Hãy đổi khóa mặc định trước.');
    }
    if (Object.keys(cfg.rules).length <= 1) {
      throw new Error('Phải giữ lại ít nhất 1 khóa học phí.');
    }
    const next = cloneJson(cfg);
    delete next.rules[key];
    return next;
  }

  /* ===== key `site`: banner + công tắc tính năng ===== */
  const BANNER_STYLES = ['info', 'warning', 'success'];

  function isSafeLinkUrl(url) {
    if (typeof url !== 'string') return false;
    if (url === '') return true;
    if (url.length > 500 || /\s/.test(url)) return false;
    if (/^https?:\/\/[^\s]+$/i.test(url)) return true;
    return /^\/[^\s]*$/.test(url) && !/^\/\//.test(url) && !/^\/\\/.test(url);
  }

  function validateSiteConfig(cfg) {
    const errors = [];
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) {
      return { ok: false, errors: ['Cấu hình site phải là một đối tượng JSON.'] };
    }
    const b = cfg.banner;
    const f = cfg.features;
    if (!b || typeof b !== 'object' || Array.isArray(b)) {
      errors.push('banner phải là đối tượng.');
    } else {
      if (typeof b.enabled !== 'boolean') errors.push('banner.enabled phải là true/false.');
      if (typeof b.message !== 'string') {
        errors.push('banner.message phải là chuỗi.');
      } else {
        if (b.message.length > 500) errors.push('Nội dung banner tối đa 500 ký tự.');
        if (b.enabled === true && !b.message.trim()) errors.push('Bật banner thì phải có nội dung.');
      }
      if (!BANNER_STYLES.includes(b.style)) errors.push('Kiểu màu banner phải là info, warning hoặc success.');
      if (typeof b.linkUrl !== 'string' || !isSafeLinkUrl(b.linkUrl)) {
        errors.push('Link banner phải để trống, bắt đầu bằng http(s):// hoặc / (không dùng //, javascript:...).');
      }
      if (typeof b.linkLabel !== 'string' || b.linkLabel.length > 60) {
        errors.push('Chữ trên link tối đa 60 ký tự.');
      }
      if (!isNonNegInt(b.autoHideSec) || b.autoHideSec > 3600) {
        errors.push('Thời gian tự ẩn phải là số nguyên giây từ 0 đến 3600 (0 = không tự ẩn).');
      }
    }
    if (!f || typeof f !== 'object' || Array.isArray(f)) {
      errors.push('features phải là đối tượng.');
    } else {
      for (const k of ['aiScan', 'aiTopup', 'seasonalTheme']) {
        if (typeof f[k] !== 'boolean') errors.push(`features.${k} phải là true/false.`);
      }
    }
    return { ok: errors.length === 0, errors };
  }

  function diffSiteConfigs(prevCfg, nextCfg) {
    const changes = [];
    if (!prevCfg || !nextCfg) return changes;
    const fmtBool = v => (v === true ? 'Bật' : v === false ? 'Tắt' : String(v ?? ''));
    const bannerFields = [
      ['enabled', 'Banner: bật/tắt', fmtBool],
      ['message', 'Banner: nội dung', String],
      ['style', 'Banner: kiểu màu', String],
      ['linkUrl', 'Banner: link', String],
      ['linkLabel', 'Banner: chữ trên link', String],
      ['autoHideSec', 'Banner: tự ẩn (giây)', String],
    ];
    for (const [k, label, fmt] of bannerFields) {
      const a = prevCfg.banner?.[k];
      const b = nextCfg.banner?.[k];
      if (a !== b) changes.push({ label, before: fmt(a ?? ''), after: fmt(b ?? '') });
    }
    const featureFields = [
      ['aiScan', 'Tính năng: Quét ảnh AI'],
      ['aiTopup', 'Tính năng: Nạp lượt'],
      ['seasonalTheme', 'Tính năng: Theme sự kiện'],
    ];
    for (const [k, label] of featureFields) {
      const a = prevCfg.features?.[k];
      const b = nextCfg.features?.[k];
      if (a !== b) changes.push({ label, before: fmtBool(a), after: fmtBool(b) });
    }
    return changes;
  }

  /* ===== key `prompts`: Copy Prompt + Mẫu thử ===== */
  function validatePromptsConfig(cfg) {
    const errors = [];
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) {
      return { ok: false, errors: ['Cấu hình prompts phải là một đối tượng JSON.'] };
    }
    const fields = [
      ['chatgptPrompt', 'Nội dung Copy Prompt'],
      ['aiSampleText', 'Dữ liệu Mẫu thử'],
    ];
    for (const [k, label] of fields) {
      if (typeof cfg[k] !== 'string' || !cfg[k].trim()) {
        errors.push(`${label} không được để trống.`);
      } else if (cfg[k].length > 8000) {
        errors.push(`${label} tối đa 8000 ký tự.`);
      }
    }
    return { ok: errors.length === 0, errors };
  }

  function diffPromptsConfigs(prevCfg, nextCfg) {
    const changes = [];
    if (!prevCfg || !nextCfg) return changes;
    if (prevCfg.chatgptPrompt !== nextCfg.chatgptPrompt) {
      changes.push({ label: 'Copy Prompt', before: String(prevCfg.chatgptPrompt ?? ''), after: String(nextCfg.chatgptPrompt ?? '') });
    }
    if (prevCfg.aiSampleText !== nextCfg.aiSampleText) {
      changes.push({ label: 'Mẫu thử', before: String(prevCfg.aiSampleText ?? ''), after: String(nextCfg.aiSampleText ?? '') });
    }
    return changes;
  }

  /* ===== key `curriculum`: khung chương trình học theo học kỳ ===== */
  const COURSE_ID_RE = /^[a-z0-9_-]{3,40}$/;
  const ALLOWED_TAGS = ['Bắt buộc', 'Tự chọn', 'Kỳ xuân', 'Kỳ hè'];
  const ALLOWED_CATS = ['general', 'foundation', 'major', 'lab', 'lang', 'intern', 'project', 'pe'];
  const CAT_TEXT_MAP = {
    'dai cuong': 'general', general: 'general',
    'co so nganh': 'foundation', foundation: 'foundation',
    'chuyen nganh': 'major', major: 'major',
    'phong may': 'lab', lab: 'lab',
    'ngoai ngu': 'lang', lang: 'lang',
    'thuc tap': 'intern', intern: 'intern',
    'do an': 'project', 'do an / kltn': 'project', kltn: 'project', project: 'project',
    'gdtc': 'pe', 'gdtc / qp-an': 'pe', 'qp-an': 'pe', pe: 'pe',
  };

  function normText(s) {
    return String(s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[đĐ]/g, 'd')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  function makeCourseId(name, existingIds, semIdx = 0) {
    const slug = normText(name).replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24) || 'mon';
    const taken = existingIds instanceof Set ? existingIds : new Set(existingIds || []);
    const base = `c${Math.max(1, Number(semIdx) + 1)}_${slug}`.slice(0, 36);
    if (!taken.has(base) && COURSE_ID_RE.test(base)) return base;
    let i = 2;
    while (i < 9999) {
      const cand = `${base.slice(0, 34)}_${i}`;
      if (!taken.has(cand) && COURSE_ID_RE.test(cand)) return cand;
      i++;
    }
    return `c_${Date.now().toString(36)}`;
  }

  function validateCurriculumConfig(cfg) {
    const errors = [];
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) {
      return { ok: false, errors: ['Cấu hình khung chương trình phải là đối tượng JSON.'] };
    }
    if (!isPositiveInt(cfg.schemaVer)) {
      errors.push('schemaVer phải là số nguyên >= 1.');
    }
    if (!Array.isArray(cfg.semesters) || cfg.semesters.length < 1 || cfg.semesters.length > 12) {
      errors.push('semesters phải có từ 1 đến 12 học kỳ.');
      return { ok: false, errors };
    }
    const seen = new Set();
    cfg.semesters.forEach((sem, si) => {
      if (!Array.isArray(sem)) {
        errors.push(`Kỳ ${si + 1} phải là danh sách môn học.`);
        return;
      }
      sem.forEach((c, ci) => {
        const where = `Kỳ ${si + 1} · môn ${ci + 1}`;
        if (!c || typeof c !== 'object' || Array.isArray(c)) {
          errors.push(`${where}: dữ liệu môn không hợp lệ.`);
          return;
        }
        if (typeof c.id !== 'string' || !COURSE_ID_RE.test(c.id)) {
          errors.push(`${where}: id "${c.id}" không hợp lệ (3–40 ký tự a-z, 0-9, "_", "-").`);
        } else if (seen.has(c.id)) {
          errors.push(`${where}: id "${c.id}" bị trùng lặp.`);
        } else {
          seen.add(c.id);
        }
        if (typeof c.n !== 'string' || !c.n.trim() || c.n.length > 120) {
          errors.push(`${where}: tên môn phải từ 1 đến 120 ký tự.`);
        }
        if (!isPositiveInt(c.c) || c.c > 15) {
          errors.push(`${where}: số tín chỉ phải là số nguyên 1..15.`);
        }
        if (c.th !== undefined && c.th !== null) {
          if (typeof c.th !== 'number' || !Number.isFinite(c.th) || c.th < 0 || c.th > (Number(c.c) || 15)) {
            errors.push(`${where}: TC thực hành phải nằm trong [0, TC].`);
          }
        }
        if (c.t !== undefined && c.t !== null && !ALLOWED_TAGS.includes(c.t)) {
          errors.push(`${where}: nhãn "${c.t}" không hợp lệ.`);
        }
        if (c.cat !== undefined && c.cat !== null && !ALLOWED_CATS.includes(c.cat)) {
          errors.push(`${where}: nhóm học phí "${c.cat}" không hợp lệ.`);
        }
      });
    });
    return { ok: errors.length === 0, errors };
  }

  function diffCurriculumConfigs(prevCfg, nextCfg) {
    const changes = [];
    if (!prevCfg || !nextCfg) return changes;
    const mapAll = cfg => {
      const m = new Map();
      (cfg.semesters || []).forEach((sem, si) => {
        (sem || []).forEach((c, idx) => {
          if (c && c.id) m.set(c.id, { c, si, idx });
        });
      });
      return m;
    };
    const pMap = mapAll(prevCfg);
    const nMap = mapAll(nextCfg);
    const fmtCourse = (c, si) => `Kỳ ${si + 1}: ${c.n} (${c.c} TC${c.th ? `, TH ${c.th}` : ''}${c.t ? ` · ${c.t}` : ''}${c.cat ? ` · ${c.cat}` : ''})`;

    for (const [id, pv] of pMap.entries()) {
      if (!nMap.has(id)) {
        changes.push({ label: `− Xóa môn (${id})`, before: fmtCourse(pv.c, pv.si), after: '' });
      }
    }
    for (const [id, nv] of nMap.entries()) {
      if (!pMap.has(id)) {
        changes.push({ label: `+ Thêm môn (${id})`, before: '', after: fmtCourse(nv.c, nv.si) });
        continue;
      }
      const pv = pMap.get(id);
      if (pv.si !== nv.si) {
        changes.push({ label: `⇄ Chuyển kỳ: ${nv.c.n}`, before: `Kỳ ${pv.si + 1}`, after: `Kỳ ${nv.si + 1}` });
      }
      if (pv.c.n !== nv.c.n || pv.c.c !== nv.c.c || (pv.c.th || 0) !== (nv.c.th || 0) || (pv.c.t || '') !== (nv.c.t || '') || (pv.c.cat || '') !== (nv.c.cat || '')) {
        changes.push({ label: `✎ Sửa môn (${id})`, before: fmtCourse(pv.c, pv.si), after: fmtCourse(nv.c, nv.si) });
      }
    }
    if ((prevCfg.semesters || []).length !== (nextCfg.semesters || []).length) {
      changes.push({
        label: 'Số học kỳ',
        before: `${(prevCfg.semesters || []).length} kỳ`,
        after: `${(nextCfg.semesters || []).length} kỳ`,
      });
    }
    return changes;
  }

  function parseBulkCurriculumText(text, defaultSemIdx = 0, numSems = 8) {
    const items = [];
    const errors = [];
    const lines = String(text || '').split(/\r?\n/);
    lines.forEach((raw, li) => {
      const line = raw.trim();
      if (!line) return;
      if (/^(ky|hoc ky)\s*\|/i.test(normText(line))) return; // skip header row
      const parts = line.split('|').map(x => x.trim());
      if (parts.length < 2) {
        errors.push(`Dòng ${li + 1}: cần ít nhất "Tên môn | TC" (phân cách bằng dấu |).`);
        return;
      }
      let semIdx = defaultSemIdx;
      let offset = 0;
      if (/^\d+$/.test(parts[0]) && parts.length >= 3) {
        semIdx = Math.max(0, Math.min(numSems - 1, Number(parts[0]) - 1));
        offset = 1;
      }
      const n = String(parts[offset] || '').trim();
      const c = Number(parts[offset + 1]);
      if (!n || n.length > 120) {
        errors.push(`Dòng ${li + 1}: tên môn không hợp lệ.`);
        return;
      }
      if (!Number.isInteger(c) || c < 1 || c > 15) {
        errors.push(`Dòng ${li + 1}: số tín chỉ phải là số nguyên 1..15.`);
        return;
      }
      const thRaw = parts[offset + 2];
      const th = thRaw !== undefined && thRaw !== '' ? Number(thRaw) : 0;
      if (!Number.isFinite(th) || th < 0 || th > c) {
        errors.push(`Dòng ${li + 1}: TC thực hành phải trong [0, ${c}].`);
        return;
      }
      let cat = undefined;
      const catRaw = normText(parts[offset + 3] || '');
      if (catRaw && CAT_TEXT_MAP[catRaw]) cat = CAT_TEXT_MAP[catRaw];
      let t = 'Bắt buộc';
      const tagRaw = normText(parts[offset + 4] || '');
      if (tagRaw) {
        const hit = ALLOWED_TAGS.find(x => normText(x) === tagRaw);
        if (hit) t = hit;
      } else if (/tu chon/.test(normText(n))) {
        t = 'Tự chọn';
      }
      const item = { semIdx, n, c, th, t };
      if (cat) item.cat = cat;
      items.push(item);
    });
    return { items, errors };
  }

  function mergeCurriculumWithUserData(userSemesters, nextCfg) {
    const oldSems = Array.isArray(userSemesters) ? userSemesters : [];
    const targetSems = Array.isArray(nextCfg?.semesters) ? nextCfg.semesters : [];
    const usedOld = new Set(); // key `${si}:${ci}`

    const oldFlat = [];
    oldSems.forEach((sem, si) => {
      if (!Array.isArray(sem)) return;
      sem.forEach((item, ci) => {
        if (!item || typeof item !== 'object') return;
        oldFlat.push({ si, ci, key: `${si}:${ci}`, item, norm: normText(item.n) });
      });
    });

    const stats = { matched: 0, moved: 0, renamed: 0, added: 0, keptWithGrade: 0, droppedEmpty: 0 };
    const result = targetSems.map(() => []);

    // Pass 1: match by stable cid === course.id across ALL semesters
    const matchedTargets = new Set(); // `${ti}:${tci}`
    targetSems.forEach((sem, ti) => {
      (sem || []).forEach((course, tci) => {
        const hit = oldFlat.find(o => !usedOld.has(o.key) && o.item.cid && o.item.cid === course.id);
        if (hit) {
          usedOld.add(hit.key);
          matchedTargets.add(`${ti}:${tci}`);
          stats.matched++;
          if (hit.si !== ti) stats.moved++;
          if (hit.item.n !== course.n) stats.renamed++;
          const merged = cloneJson(hit.item);
          merged.cid = course.id;
          merged.n = course.n;
          merged.c = course.c;
          if (course.th !== undefined && merged.th === undefined) merged.th = course.th;
          if (course.cat && !merged.cat) merged.cat = course.cat;
          if (course.t && !merged.tUser) merged.t = course.t;
          result[ti][tci] = merged;
        }
      });
    });

    // Pass 2: fallback match by normalized name (same semester first, then global)
    targetSems.forEach((sem, ti) => {
      (sem || []).forEach((course, tci) => {
        if (matchedTargets.has(`${ti}:${tci}`)) return;
        const cNorm = normText(course.n);
        let hit = oldFlat.find(o => !usedOld.has(o.key) && o.si === ti && o.norm === cNorm);
        if (!hit) hit = oldFlat.find(o => !usedOld.has(o.key) && o.norm === cNorm);
        if (hit) {
          usedOld.add(hit.key);
          matchedTargets.add(`${ti}:${tci}`);
          stats.matched++;
          if (hit.si !== ti) stats.moved++;
          const merged = cloneJson(hit.item);
          merged.cid = course.id;
          merged.n = course.n;
          merged.c = course.c;
          if (course.th !== undefined && merged.th === undefined) merged.th = course.th;
          if (course.cat && !merged.cat) merged.cat = course.cat;
          if (course.t && !merged.tUser) merged.t = course.t;
          result[ti][tci] = merged;
        } else {
          stats.added++;
          const added = { cid: course.id, n: course.n, c: course.c, d: '', k: '1', t: course.t || 'Bắt buộc' };
          if (course.th > 0) added.th = course.th;
          if (course.cat) added.cat = course.cat;
          result[ti][tci] = added;
        }
      });
    });

    // Keep unmatched user courses that already have grades (NEVER lose entered grades!)
    oldFlat.forEach(o => {
      if (usedOld.has(o.key)) return;
      const hasGrade = o.item.d !== undefined && o.item.d !== null && String(o.item.d).trim() !== '';
      if (hasGrade) {
        stats.keptWithGrade++;
        const destIdx = Math.min(o.si, Math.max(0, result.length - 1));
        if (result[destIdx]) result[destIdx].push(cloneJson(o.item));
      } else {
        stats.droppedEmpty++;
      }
    });

    return { semesters: result, stats };
  }

  root.TUITION_CONFIG_UTILS = {
    validateTuitionConfig,
    buildPublishedConfig,
    buildRestoredConfig,
    diffTuitionConfigs,
    applyRemoteConfigSafely,
    cloneJson,
    stableStringify,
    configsEqual,
    addTuitionRule,
    removeTuitionRule,
    isSafeLinkUrl,
    validateSiteConfig,
    diffSiteConfigs,
    validatePromptsConfig,
    diffPromptsConfigs,
    makeCourseId,
    validateCurriculumConfig,
    diffCurriculumConfigs,
    parseBulkCurriculumText,
    mergeCurriculumWithUserData,
    RULE_KEY_RE,
  };
})(globalThis);
