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
        const hasImg = typeof b.imageUrl === 'string' && b.imageUrl.trim().length > 0;
        if (b.enabled === true && !b.message.trim() && !hasImg) errors.push('Bật thông báo nổi thì phải có nội dung hoặc ảnh.');
      }
      if (!BANNER_STYLES.includes(b.style)) errors.push('Kiểu màu banner phải là info, warning hoặc success.');
      if (typeof b.linkUrl !== 'string' || !isSafeLinkUrl(b.linkUrl)) {
        errors.push('Link banner phải để trống, bắt đầu bằng http(s):// hoặc / (không dùng //, javascript:...).');
      }
      if (typeof b.linkLabel !== 'string' || b.linkLabel.length > 60) {
        errors.push('Chữ trên link tối đa 60 ký tự.');
      }
      if (b.imageUrl !== undefined) {
        if (typeof b.imageUrl !== 'string' || !isSafeLinkUrl(b.imageUrl)) {
          errors.push('Link ảnh thông báo phải để trống, bắt đầu bằng http(s):// hoặc / (không dùng //, javascript:...).');
        }
      }
      if (!isNonNegInt(b.autoHideSec) || b.autoHideSec > 3600) {
        errors.push('Thời gian tự ẩn phải là số nguyên giây từ 0 đến 3600 (0 = không tự ẩn).');
      }
      const mode = b.targetMode === undefined ? 'all' : b.targetMode;
      if (mode !== 'all' && mode !== 'selected') {
        errors.push('Đối tượng nhận thông báo phải là all hoặc selected.');
      }
      if (b.targetEmails !== undefined) {
        if (!Array.isArray(b.targetEmails)) {
          errors.push('Danh sách email nhận thông báo phải là mảng.');
        } else if (b.targetEmails.length > 100) {
          errors.push('Chỉ chọn tối đa 100 email nhận thông báo.');
        } else {
          for (const em of b.targetEmails) {
            if (typeof em !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em.trim())) {
              errors.push(`Email không hợp lệ: "${String(em ?? '')}".`);
              break;
            }
          }
        }
      }
      if (b.enabled === true && mode === 'selected' && (!Array.isArray(b.targetEmails) || b.targetEmails.length === 0)) {
        errors.push('Chọn "Chỉ người được chọn" thì phải nhập ít nhất 1 email.');
      }
      const sAt = b.startAt === undefined ? '' : b.startAt;
      const eAt = b.endAt === undefined ? '' : b.endAt;
      if (typeof sAt !== 'string' || (sAt !== '' && Number.isNaN(Date.parse(sAt)))) {
        errors.push('Thời gian bắt đầu không hợp lệ.');
      }
      if (typeof eAt !== 'string' || (eAt !== '' && Number.isNaN(Date.parse(eAt)))) {
        errors.push('Thời gian kết thúc không hợp lệ.');
      }
      if (typeof sAt === 'string' && typeof eAt === 'string' && sAt !== '' && eAt !== '') {
        const sm = Date.parse(sAt), em = Date.parse(eAt);
        if (!Number.isNaN(sm) && !Number.isNaN(em) && em <= sm) {
          errors.push('Thời gian kết thúc phải sau thời gian bắt đầu.');
        }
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
    const fmtMode = v => (v === 'selected' ? 'Chỉ người được chọn' : 'Tất cả mọi người');
    const fmtEmails = v => (Array.isArray(v) && v.length ? v.join(', ') : '');
    const fmtDate = v => {
      if (!v) return '';
      const d = new Date(v);
      return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString('vi-VN');
    };
    const bannerFields = [
      ['enabled', 'Banner: bật/tắt', fmtBool],
      ['message', 'Banner: nội dung', String],
      ['imageUrl', 'Banner: ảnh', String],
      ['style', 'Banner: kiểu màu', String],
      ['linkUrl', 'Banner: link', String],
      ['linkLabel', 'Banner: chữ trên link', String],
      ['autoHideSec', 'Banner: tự ẩn (giây)', String],
      ['targetMode', 'Banner: đối tượng', fmtMode],
      ['targetEmails', 'Banner: email nhận', fmtEmails],
      ['startAt', 'Banner: bắt đầu lúc', fmtDate],
      ['endAt', 'Banner: kết thúc lúc', fmtDate],
    ];
    for (const [k, label, fmt] of bannerFields) {
      const a = prevCfg.banner?.[k];
      const b = nextCfg.banner?.[k];
      const eq = k === 'targetEmails'
        ? stableStringify(Array.isArray(a) ? a : []) === stableStringify(Array.isArray(b) ? b : [])
        : (k === 'targetMode' ? (a || 'all') === (b || 'all') : (a ?? '') === (b ?? ''));
      if (!eq) changes.push({ label, before: fmt(a ?? (k === 'targetMode' ? 'all' : '')), after: fmt(b ?? (k === 'targetMode' ? 'all' : '')) });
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

  /* ===== key `billing`: gói nạp AI + lượt miễn phí mỗi ngày ===== */
  const BILLING_PKG_ID_RE = /^[a-z0-9_-]{2,20}$/;

  function validateBillingConfig(cfg) {
    const errors = [];
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) {
      return { ok: false, errors: ['Cấu hình gói nạp phải là một đối tượng JSON.'] };
    }
    if (!isNonNegInt(cfg.dailyFreeLimit) || cfg.dailyFreeLimit > 50) {
      errors.push('Lượt miễn phí mỗi ngày phải là số nguyên từ 0 đến 50.');
    }
    if (!Array.isArray(cfg.packages) || cfg.packages.length < 1 || cfg.packages.length > 8) {
      errors.push('Danh sách gói nạp phải có từ 1 đến 8 gói.');
      return { ok: false, errors };
    }
    const seen = new Set();
    let enabledCount = 0;
    cfg.packages.forEach((p, idx) => {
      const no = idx + 1;
      if (!p || typeof p !== 'object' || Array.isArray(p)) {
        errors.push(`Gói #${no} phải là đối tượng.`);
        return;
      }
      const id = String(p.id || '').trim();
      if (!BILLING_PKG_ID_RE.test(id)) {
        errors.push(`Gói #${no}: mã gói "${id}" chỉ gồm a-z, 0-9, "_" hoặc "-" (2–20 ký tự).`);
      } else if (seen.has(id)) {
        errors.push(`Mã gói "${id}" bị trùng.`);
      } else {
        seen.add(id);
      }
      if (!isPositiveInt(p.amount) || p.amount < 1000 || p.amount > 10000000) {
        errors.push(`Gói ${id || `#${no}`}: giá phải là số nguyên từ 1.000đ đến 10.000.000đ.`);
      }
      if (!isPositiveInt(p.credits) || p.credits > 10000) {
        errors.push(`Gói ${id || `#${no}`}: số lượt phải là số nguyên từ 1 đến 10.000.`);
      }
      if (typeof p.label !== 'string' || p.label.length > 60) {
        errors.push(`Gói ${id || `#${no}`}: nhãn tối đa 60 ký tự.`);
      }
      if (typeof p.sub !== 'string' || p.sub.length > 60) {
        errors.push(`Gói ${id || `#${no}`}: mô tả phụ tối đa 60 ký tự.`);
      }
      if (typeof p.hot !== 'boolean') {
        errors.push(`Gói ${id || `#${no}`}: hot phải là true/false.`);
      }
      if (typeof p.enabled !== 'boolean') {
        errors.push(`Gói ${id || `#${no}`}: enabled phải là true/false.`);
      } else if (p.enabled) {
        enabledCount++;
      }
    });
    if (enabledCount < 1) {
      errors.push('Phải bật ít nhất 1 gói nạp.');
    }
    return { ok: errors.length === 0, errors };
  }

  function diffBillingConfigs(prevCfg, nextCfg) {
    const changes = [];
    if (!prevCfg || !nextCfg) return changes;
    if (prevCfg.dailyFreeLimit !== nextCfg.dailyFreeLimit) {
      changes.push({
        label: 'Lượt miễn phí / 24h',
        before: String(prevCfg.dailyFreeLimit ?? ''),
        after: String(nextCfg.dailyFreeLimit ?? ''),
      });
    }
    const fmtPkg = p => `${p.id}: ${Number(p.amount).toLocaleString('vi-VN')}đ / +${p.credits} lượt${p.hot ? ' [Phổ biến]' : ''}${p.enabled ? '' : ' [Tắt]'}${p.sub ? ` (${p.sub})` : ''}`;
    const prevMap = new Map((prevCfg.packages || []).map(p => [p.id, p]));
    const nextMap = new Map((nextCfg.packages || []).map(p => [p.id, p]));
    const allIds = Array.from(new Set([...prevMap.keys(), ...nextMap.keys()]));
    for (const id of allIds) {
      const a = prevMap.get(id);
      const b = nextMap.get(id);
      if (!a && b) {
        changes.push({ label: `Thêm gói ${id}`, before: '', after: fmtPkg(b) });
      } else if (a && !b) {
        changes.push({ label: `Xóa gói ${id}`, before: fmtPkg(a), after: '' });
      } else if (stableStringify(a) !== stableStringify(b)) {
        changes.push({ label: `Gói ${id}`, before: fmtPkg(a), after: fmtPkg(b) });
      }
    }
    return changes;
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
    validateBillingConfig,
    diffBillingConfigs,
    RULE_KEY_RE,
    BILLING_PKG_ID_RE,
  };
})(globalThis);
