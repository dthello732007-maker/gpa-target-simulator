/*
 * Hàm dùng chung kiểm tra, xuất bản, khôi phục và so sánh cấu hình học phí.
 * Được dùng bởi public/index.html, public/admin.html và tests/admin-config.mjs.
 */
(function (root) {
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
      for (const reqRule of ['k20', 'k19']) {
        if (!cfg.rules[reqRule]) {
          errors.push(`rules thiếu khóa bắt buộc "${reqRule}".`);
        }
      }
      if (typeof cfg.defaultRule !== 'string' || !cfg.rules[cfg.defaultRule]) {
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
      if (JSON.stringify(pr) !== JSON.stringify(nr)) {
        if (pr?.label !== nr?.label) {
          changes.push({ label: `Nhãn khóa ${rk}`, before: String(pr?.label ?? ''), after: String(nr?.label ?? '') });
        }
        if (pr?.note !== nr?.note) {
          changes.push({ label: `Chú thích ${rk}`, before: String(pr?.note ?? ''), after: String(nr?.note ?? '') });
        }
        if (JSON.stringify(pr?.defaultMult) !== JSON.stringify(nr?.defaultMult)) {
          changes.push({
            label: `Hệ số mặc định ${rk}`,
            before: JSON.stringify(pr?.defaultMult),
            after: JSON.stringify(nr?.defaultMult),
          });
        }
        if (JSON.stringify(pr?.byCat) !== JSON.stringify(nr?.byCat)) {
          changes.push({
            label: `Hệ số theo nhóm ${rk}`,
            before: JSON.stringify(pr?.byCat),
            after: JSON.stringify(nr?.byCat),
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

  root.TUITION_CONFIG_UTILS = {
    validateTuitionConfig,
    buildPublishedConfig,
    buildRestoredConfig,
    diffTuitionConfigs,
    applyRemoteConfigSafely,
    cloneJson,
  };
})(globalThis);
