// ==========================================================================
// WHV 生存计算器 · 存储模块（localStorage）
// 键名：whv.v1.state
// 职责：状态读写、首次空状态判断、载入示例数据、清空、导出 JSON、导入并校验格式。
// 只负责数据持久化与规整，不触碰 DOM；DOM 交互由 ui.js 负责。
// ==========================================================================
(function (global) {
  "use strict";

  const STORAGE_KEY = "whv.v1.state";

  // ---------- 示例数据（现实、克制，见 design.md §7.2） ----------
  const SAMPLE = {
    costs: [
      { id: "visa",   label: "签证费",   amount: 2500, checked: true,  note: "" },
      { id: "ielts",  label: "雅思",     amount: 2170, checked: false, note: "" },
      { id: "flight", label: "机票",     amount: 3800, checked: true,  note: "" },
      { id: "health", label: "体检",     amount: 1300, checked: true,  note: "" },
      { id: "insure", label: "保险",     amount: 900,  checked: false, note: "" },
      { id: "rent",   label: "首月住宿", amount: 2400, checked: true,  note: "" }
    ],
    runway: {
      savings: 8000,
      weeklyRent: 220,
      weeklySpend: 350,
      hourlyRate: 28,
      weeklyHours: 38
    },
    logs: [
      { id: "log-1", date: "2026-12-18", industry: "农业", postcode: "2470", hours: 8.0, eligible: true  },
      { id: "log-2", date: "2026-12-17", industry: "农业", postcode: "2470", hours: 7.5, eligible: true  },
      { id: "log-3", date: "2026-12-16", industry: "农场", postcode: "2470", hours: 6.5, eligible: false }
    ],
    settings: {
      domesticHourlyRate: 25,
      exchangeRateOverride: null,
      sampleDataLoaded: false,
      festivalTheme: true
    }
  };

  // ---------- 空状态默认值 ----------
  function emptyState() {
    return {
      costs: [],
      runway: {
        savings: 0,
        weeklyRent: 0,
        weeklySpend: 0,
        hourlyRate: 0,
        weeklyHours: 0
      },
      logs: [],
      settings: {
        domesticHourlyRate: 25,
        exchangeRateOverride: null,
        sampleDataLoaded: false,
        festivalTheme: true
      }
    };
  }

  // 数值字段规范化：非法/负数/非有限 → 0；不抛异常。
  function toNum(v) {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) return 0;
    return n;
  }

  // ---------- 规整一条成本项 ----------
  function normalizeCost(c) {
    if (!c || typeof c !== "object") return null;
    const id = (c.id != null) ? String(c.id) : "";
    if (!id) return null;
    return {
      id: id,
      label: (c.label != null) ? String(c.label) : "",
      amount: toNum(c.amount),
      checked: c.checked === true,
      note: (c.note != null) ? String(c.note) : ""
    };
  }

  // ---------- 规整一条日志 ----------
  function normalizeLog(l) {
    if (!l || typeof l !== "object") return null;
    return {
      id: (l.id != null) ? String(l.id) : ("log-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7)),
      date: (l.date != null) ? String(l.date) : "",
      industry: (l.industry != null) ? String(l.industry) : "",
      postcode: (l.postcode != null) ? String(l.postcode) : "",
      hours: toNum(l.hours),
      eligible: l.eligible === true
    };
  }

  // ---------- 规整整份状态（导入 / 读取后统一清洗，缺失字段回退默认） ----------
  function normalizeState(raw) {
    const base = emptyState();
    if (!raw || typeof raw !== "object") return base;

    const st = base;

    if (Array.isArray(raw.costs)) {
      st.costs = raw.costs.map(normalizeCost).filter(Boolean);
    }
    if (raw.runway && typeof raw.runway === "object") {
      const r = raw.runway;
      st.runway = {
        savings: toNum(r.savings),
        weeklyRent: toNum(r.weeklyRent),
        weeklySpend: toNum(r.weeklySpend),
        hourlyRate: toNum(r.hourlyRate),
        weeklyHours: toNum(r.weeklyHours)
      };
    }
    if (Array.isArray(raw.logs)) {
      st.logs = raw.logs.map(normalizeLog).filter(Boolean);
    }
    if (raw.settings && typeof raw.settings === "object") {
      const s = raw.settings;
      st.settings = {
        domesticHourlyRate: toNum(s.domesticHourlyRate) || 25,
        exchangeRateOverride: (s.exchangeRateOverride != null && Number.isFinite(Number(s.exchangeRateOverride)))
          ? Number(s.exchangeRateOverride) : null,
        sampleDataLoaded: s.sampleDataLoaded === true,
        // 节日主题配色：默认开启，仅显式 false 才关闭（旧数据缺该字段时按开启处理）
        festivalTheme: s.festivalTheme !== false
      };
    }
    return st;
  }

  // ---------- 导入格式校验 ----------
  // 返回 { ok, state?, error? }。校验失败不写入。
  function validateImport(raw) {
    if (!raw || typeof raw !== "object") {
      return { ok: false, error: "数据不是有效对象" };
    }
    // 顶层至少包含 costs / runway / logs / settings 之一
    const hasAny = ["costs", "runway", "logs", "settings"].some(k => Object.prototype.hasOwnProperty.call(raw, k));
    if (!hasAny) {
      return { ok: false, error: "缺少 costs / runway / logs / settings 字段" };
    }
    if (raw.costs !== undefined && !Array.isArray(raw.costs)) {
      return { ok: false, error: "costs 应为数组" };
    }
    if (raw.logs !== undefined && !Array.isArray(raw.logs)) {
      return { ok: false, error: "logs 应为数组" };
    }
    if (raw.runway !== undefined && (typeof raw.runway !== "object" || raw.runway === null)) {
      return { ok: false, error: "runway 应为对象" };
    }
    return { ok: true, state: normalizeState(raw) };
  }

  // ---------- 读取当前状态（清洗后返回；无存储时返回空状态） ----------
  function load() {
    let raw = null;
    try {
      const s = global.localStorage.getItem(STORAGE_KEY);
      if (s) raw = JSON.parse(s);
    } catch (e) {
      raw = null; // 损坏数据视作空
    }
    return normalizeState(raw);
  }

  // ---------- 写入状态 ----------
  function save(state) {
    const clean = normalizeState(state);
    try {
      global.localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
    } catch (e) {
      return false; // 存储失败（如配额满/隐私模式）
    }
    return true;
  }

  // ---------- 是否存在任何持久化数据（用于「首次/空状态」判断） ----------
  function hasStored() {
    try {
      const s = global.localStorage.getItem(STORAGE_KEY);
      return s != null && s !== "";
    } catch (e) {
      return false;
    }
  }

  // ---------- 是否「首次空状态」（无存储，或存储可解析但四项皆空） ----------
  function isEmpty() {
    const st = load();
    return st.costs.length === 0 && st.logs.length === 0 &&
      st.runway.savings === 0 && st.runway.weeklyRent === 0 &&
      st.runway.weeklySpend === 0 && st.runway.hourlyRate === 0 &&
      st.runway.weeklyHours === 0;
  }

  // ---------- 载入示例数据（深拷贝，避免外部改到 SAMPLE 本体） ----------
  function loadSample() {
    const sample = JSON.parse(JSON.stringify(SAMPLE));
    sample.settings.sampleDataLoaded = true;
    return sample;
  }

  // ---------- 清空：删除存储键，返回空状态 ----------
  function clear() {
    try {
      global.localStorage.removeItem(STORAGE_KEY);
    } catch (e) {
      /* 忽略 */
    }
    return emptyState();
  }

  // ---------- 导出：返回 JSON 字符串 ----------
  function exportJSON(state) {
    return JSON.stringify(normalizeState(state), null, 2);
  }

  // ---------- 导出为文件下载 ----------
  function exportDownload(state) {
    const json = exportJSON(state);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = global.document.createElement("a");
    a.href = url;
    a.download = "whv-data-" + new Date().toISOString().slice(0, 10) + ".json";
    global.document.body.appendChild(a);
    a.click();
    global.document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  // ---------- 解析导入文本：先 JSON.parse 再 validateImport ----------
  function parseImport(text) {
    let raw;
    try {
      raw = JSON.parse(text);
    } catch (e) {
      return { ok: false, error: "不是有效的 JSON 文本" };
    }
    return validateImport(raw);
  }

  const api = {
    STORAGE_KEY: STORAGE_KEY,
    SAMPLE: SAMPLE,
    emptyState: emptyState,
    load: load,
    save: save,
    hasStored: hasStored,
    isEmpty: isEmpty,
    loadSample: loadSample,
    clear: clear,
    exportJSON: exportJSON,
    exportDownload: exportDownload,
    parseImport: parseImport,
    validateImport: validateImport
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (typeof global !== "undefined") {
    global.WHV_STORE = api;
  }
})(typeof window !== "undefined" ? window : this);
