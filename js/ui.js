// ==========================================================================
// WHV 生存计算器 · UI 模块
// 职责：标签切换、四页交互、实时计算与渲染、数据管理弹层、toast。
// 计算由 calc.js（WHV_CALC）纯函数承担；持久化由 store.js（WHV_STORE）承担。
// 本文件不直接改 calc.js 签名，不引入外部资源；弹层/toast 动态注入 body。
// ==========================================================================
(function () {
  "use strict";

  const calc = globalThis.WHV_CALC;
  const store = globalThis.WHV_STORE;

  // 汇率缓存键：用户点「更新汇率」在线拿到的最新汇率（只存本机，不参与导出/导入）
  const RATE_CACHE_KEY = "whv.v1.rate";
  const FLIGHT_CACHE_KEY = "whv.v1.flight";

  function loadRateCache() {
    try {
      const raw = globalThis.localStorage.getItem(RATE_CACHE_KEY);
      if (!raw) return null;
      const o = JSON.parse(raw);
      if (o && Number.isFinite(Number(o.audCny)) && Number(o.audCny) > 0) {
        return {
          audCny: Number(o.audCny),
          updatedAt: o.updatedAt ? String(o.updatedAt) : "",
          source: o.source ? String(o.source) : ""
        };
      }
    } catch (e) { /* 读不到或损坏：当作无缓存 */ }
    return null;
  }
  function saveRateCache(entry) {
    try {
      globalThis.localStorage.setItem(RATE_CACHE_KEY, JSON.stringify(entry));
    } catch (e) { /* 写盘失败：本次会话内存里的值仍生效 */ }
  }
  function clearRateCache() {
    try { globalThis.localStorage.removeItem(RATE_CACHE_KEY); } catch (e) { /* 忽略 */ }
  }

  // 汇率取值优先级：
  //   1) settings.exchangeRateOverride（用户覆盖值，保留兼容）
  //   2) 本机缓存的在线汇率（点「更新汇率」写入 localStorage: whv.v1.rate）
  //   3) data/rate.js 的 WHV_RATE（随包内置的快照）
  //   4) data/config.js 的 WHV_CONFIG.RATE_FALLBACK（内联兜底）
  function currentRate(state) {
    const ov = state && state.settings && state.settings.exchangeRateOverride;
    if (ov != null && Number.isFinite(Number(ov)) && Number(ov) > 0) return Number(ov);
    const cached = loadRateCache();
    if (cached) return cached.audCny;
    if (globalThis.WHV_RATE && Number.isFinite(Number(globalThis.WHV_RATE.audCny)) && Number(globalThis.WHV_RATE.audCny) > 0) {
      return Number(globalThis.WHV_RATE.audCny);
    }
    if (globalThis.WHV_CONFIG && globalThis.WHV_CONFIG.RATE_FALLBACK &&
        Number.isFinite(Number(globalThis.WHV_CONFIG.RATE_FALLBACK.audCny)) &&
        Number(globalThis.WHV_CONFIG.RATE_FALLBACK.audCny) > 0) {
      return Number(globalThis.WHV_CONFIG.RATE_FALLBACK.audCny);
    }
    return 0;
  }

  // 二签目标天数
  function targetDays() {
    if (globalThis.WHV_CONFIG && Number.isFinite(Number(globalThis.WHV_CONFIG.TARGET_DAYS))) {
      return Number(globalThis.WHV_CONFIG.TARGET_DAYS);
    }
    return 120;
  }

  // 国内工厂月工资（元/月）= 时薪 × 40h × 4.33周（约 173.2 小时/月）
  function factoryMonthly(state) {
    const rate = (state && state.settings && state.settings.domesticHourlyRate) || 25;
    return rate * 173.2;
  }

  // ---------- 数字格式化 ----------
  function fmtMoney(n) {
    // 整数金额不带小数（¥2,500 而非 ¥2,500.00），非整数保留 2 位
    const x = Math.round((Number(n) + Number.EPSILON) * 100) / 100;
    return x.toLocaleString("zh-CN", {
      minimumFractionDigits: (x % 1 === 0) ? 0 : 2,
      maximumFractionDigits: 2
    });
  }
  function fmtInt(n) {
    return Math.round(Number(n)).toLocaleString("zh-CN");
  }
  function fmtCompact(n) {
    // 超大金额紧凑格式「X.X 万」：向下取整，避免向上虚报
    const x = Number(n);
    if (x >= 100000000) return (Math.floor(x / 1000000) / 100) + " 亿";
    if (x >= 100000) return (Math.floor(x / 100) / 100) + " 万";
    return fmtMoney(x);
  }
  function fmtHours(h) {
    // 日志工时：整数不带小数（8h），非整数保留 1 位（7.5h）
    const x = Number(h);
    if (!Number.isFinite(x)) return "0h";
    if (x % 1 === 0) return String(x) + "h";
    return x.toFixed(1) + "h";
  }
  function fmtMonths(m) {
    return (Math.round(Number(m) * 10) / 10).toFixed(1);
  }
  function fmtDateCN(iso) {
    // "2026-12-18" -> "12月18日"
    if (!iso) return "";
    const m = String(iso).match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return Number(m[2]) + "月" + Number(m[3]) + "日";
    return String(iso);
  }

  // ---------- 状态 ----------
  let state = store.load();
  let activePage = "depart";

  // ---------- DOM 快捷引用 ----------
  const $ = (id) => document.getElementById(id);

  // ---------- 交互调度状态（rAF 合并渲染 / 防抖写盘 / 拖动标志 / 高亮条目） ----------
  let rafId = null;
  let persistTimer = null;
  let dragging = false;
  let highlightId = null;

  // ---------- 滚动锁（弹层打开锁定 body 滚动，关闭恢复原位置） ----------
  let scrollLockCount = 0;
  let scrollLockY = 0;
  function lockScroll() {
    if (scrollLockCount === 0) {
      scrollLockY = window.scrollY || document.documentElement.scrollTop || 0;
    }
    scrollLockCount++;
    document.body.style.overflow = "hidden";
  }
  function unlockScroll() {
    scrollLockCount = Math.max(0, scrollLockCount - 1);
    if (scrollLockCount === 0) {
      document.body.style.overflow = "";
      window.scrollTo(0, scrollLockY);
    }
  }

  // ---------- 通用弹层工厂：统一挂载、Esc/遮罩/下滑关闭、滚动锁 ----------
  function openSheet(innerHTML) {
    const sheet = document.createElement("div");
    sheet.className = "sheet";
    sheet.innerHTML = innerHTML;
    document.body.appendChild(sheet);
    lockScroll();

    let closed = false;
    function onKey(e) {
      if (e.key === "Escape") { e.preventDefault(); close(); }
    }
    function close() {
      if (closed) return;
      closed = true;
      document.removeEventListener("keydown", onKey);
      sheet.remove();
      unlockScroll();
    }
    document.addEventListener("keydown", onKey);

    sheet.querySelectorAll("[data-role='close']").forEach(el => el.addEventListener("click", close));
    sheet.querySelector(".sheet__backdrop").addEventListener("click", close);

    // 顶部横条下滑关闭
    const handle = sheet.querySelector(".sheet__handle");
    if (handle) {
      let startY = 0;
      handle.addEventListener("touchstart", (e) => { startY = e.touches[0].clientY; }, { passive: true });
      handle.addEventListener("touchmove", (e) => {
        if (e.touches[0].clientY - startY > 40) close();
      }, { passive: true });
    }

    return { sheet: sheet, close: close };
  }

  // ==========================================================================
  // 节日预告（出发页顶部）
  // 和汇率卡同一思路：数据全在本地 / 规则推算，不联网；按本机日期实时更新，
  // 跨过 00:00 或 App 回到前台时自动重算下一个节日。
  // ==========================================================================
  function ymd(y, m, d) { return y + "-" + pad2(m) + "-" + pad2(d); }

  // 复活节星期日（匿名格里高利算法），用来推耶稣受难日（复活节前 2 天）
  function easterSunday(y) {
    const a = y % 19, b = Math.floor(y / 100), c = y % 100;
    const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4), k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31);
    const day = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(y, month - 1, day);
  }
  // 某月第 n 个「星期 weekday」（0=周日 … 6=周六）是几号
  function nthWeekday(y, month, weekday, n) {
    const first = new Date(y, month - 1, 1).getDay();
    const offset = (weekday - first + 7) % 7;
    return 1 + offset + 7 * (n - 1);
  }

  // 每个节日在列表左侧光晕里的专属颜色（RGB 三元组，配合 CSS 的 rgba(var(--glow), …)）
  const HOLIDAY_GLOW = {
    "元旦": "135, 206, 235",       // 冰蓝
    "澳洲国庆日": "242, 190, 72",   // 澳洲金
    "复活节": "190, 160, 240",      // 丁香紫
    "澳新军团日": "140, 170, 210",  // 军蓝
    "劳动节": "230, 128, 96",       // 砖橘
    "国王诞辰": "130, 160, 235",    // 皇家蓝
    "国庆节": "238, 84, 70",        // 中国红
    "圣诞节": "255, 128, 96",       // 冬青橙红
    "节礼日": "244, 114, 182",      // 玫红
    "春节": "255, 120, 70",         // 爆竹橘红
    "端午节": "120, 205, 150",      // 粽叶绿
    "中秋节": "248, 214, 110"       // 月光金
  };

  // 拼出某一年的节日清单：[{ name, date: "YYYY-MM-DD", region }]
  function holidaysOfYear(y) {
    const list = [];
    const add = (name, date, region) => list.push({ name: name, date: date, region: region });

    add("元旦", ymd(y, 1, 1), "中澳");
    add("澳洲国庆日", ymd(y, 1, 26), "澳洲");
    const easter = easterSunday(y);
    const gf = new Date(easter.getFullYear(), easter.getMonth(), easter.getDate() - 2);
    add("复活节", ymd(gf.getFullYear(), gf.getMonth() + 1, gf.getDate()), "澳洲");
    add("澳新军团日", ymd(y, 4, 25), "澳洲");
    add("劳动节", ymd(y, 5, 1), "中国");
    add("国王诞辰", ymd(y, 6, nthWeekday(y, 6, 1, 2)), "澳洲");
    add("国庆节", ymd(y, 10, 1), "中国");
    add("圣诞节", ymd(y, 12, 25), "澳洲");
    add("节礼日", ymd(y, 12, 26), "澳洲");

    const lunar = globalThis.WHV_CONFIG && globalThis.WHV_CONFIG.HOLIDAYS_LUNAR;
    const row = lunar && lunar[String(y)];
    if (row) Object.keys(row).forEach((name) => add(name, row[name], "中国"));
    return list;
  }

  // 本机日期 "YYYY-MM-DD"（不用 toISOString，避免 UTC 换算跨天）
  function todayYMD(d) {
    const x = d || new Date();
    return ymd(x.getFullYear(), x.getMonth() + 1, x.getDate());
  }
  // 两个 "YYYY-MM-DD" 相隔的整天数（按 UTC 正午算，避开夏令时误差）
  function daysBetweenYMD(fromYMD, toYMD) {
    const a = fromYMD.split("-").map(Number);
    const b = toYMD.split("-").map(Number);
    return Math.round((Date.UTC(b[0], b[1] - 1, b[2], 12) - Date.UTC(a[0], a[1] - 1, a[2], 12)) / 86400000);
  }
  const WEEKDAY_CN = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  function weekdayOfYMD(s) {
    const p = s.split("-").map(Number);
    return WEEKDAY_CN[new Date(p[0], p[1] - 1, p[2]).getDay()];
  }
  function holidayDateText(s) {
    const p = s.split("-").map(Number);
    return p[1] + " 月 " + p[2] + " 日 · " + weekdayOfYMD(s);
  }
  function holidayCountText(days) {
    if (days <= 0) return "就是今天";
    if (days === 1) return "明天";
    return "还有 " + days + " 天";
  }

  // 节日主题配色：每个节日一套主色（main 深色 / main2 亮一档），随「下一个节日」自动切换
  // main 用于深色卡底 & 主色文字（与白字对比 ≥ 4.5:1），其余衍生色在 buildFestivalVars 里算
  const FESTIVAL_THEMES = {
    "default":   { main: "#173F35", main2: "#215244" }, // 圣诞绿（= App 默认主题色）
    "圣诞节":     { main: "#173F35", main2: "#215244" },
    "节礼日":     { main: "#7E1B45", main2: "#9C2457" }, // 莓红
    "元旦":       { main: "#14456C", main2: "#1C5A8C" }, // 冰蓝
    "澳洲国庆日":  { main: "#7A4D08", main2: "#9A6410" }, // 澳洲金
    "复活节":     { main: "#523384", main2: "#6A46A4" }, // 丁香紫
    "澳新军团日":  { main: "#2C3F57", main2: "#3B5474" }, // 军蓝
    "劳动节":     { main: "#8A3A12", main2: "#AA4C1B" }, // 砖橘
    "国王诞辰":   { main: "#1E3884", main2: "#2A4BA8" }, // 皇家蓝
    "国庆节":     { main: "#931C1C", main2: "#B32424" }, // 中国红
    "春节":       { main: "#96260F", main2: "#B8361A" }, // 爆竹红
    "端午节":     { main: "#185A40", main2: "#217556" }, // 粽叶绿
    "中秋节":     { main: "#2A3A69", main2: "#3A4F8C" }  // 月夜蓝
  };
  const FESTIVAL_VAR_NAMES = [
    "--color-primary", "--color-primary-pressed", "--color-primary-soft",
    "--color-bg", "--color-surface", "--color-surface-subtle", "--color-border",
    "--pattern-ink", "--shadow-total",
    "--fest-main", "--fest-main-2", "--fest-main-3",
    "--fest-icon-hi", "--fest-icon-a", "--fest-icon-b",
    "--fest-card", "--fest-border"
  ];

  function hexToRgb(hex) {
    const h = String(hex).replace("#", "");
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  // 两个十六进制颜色按比例混合：t=0 → a，t=1 → b
  function mixHex(a, b, t) {
    const A = hexToRgb(a), B = hexToRgb(b);
    return "#" + A.map((v, i) => {
      const n = Math.round(v + (B[i] - v) * t);
      return (n < 16 ? "0" : "") + n.toString(16);
    }).join("");
  }
  // 十六进制 ↔ HSL（换深浅时保持色相与饱和度，避免“加白变灰”）
  function hexToHsl(hex) {
    const c = hexToRgb(hex).map(v => v / 255);
    const max = Math.max(c[0], c[1], c[2]), min = Math.min(c[0], c[1], c[2]);
    let h = 0, s = 0;
    const l = (max + min) / 2;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === c[0]) h = (c[1] - c[2]) / d + (c[1] < c[2] ? 6 : 0);
      else if (max === c[1]) h = (c[2] - c[0]) / d + 2;
      else h = (c[0] - c[1]) / d + 4;
      h *= 60;
    }
    return [h, s, l];
  }
  function hslToHex(h, s, l) {
    h = ((h % 360) + 360) % 360;
    s = Math.max(0, Math.min(1, s));
    l = Math.max(0, Math.min(1, l));
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs((h / 60) % 2 - 1));
    const m = l - c / 2;
    let rgb;
    if (h < 60) rgb = [c, x, 0];
    else if (h < 120) rgb = [x, c, 0];
    else if (h < 180) rgb = [0, c, x];
    else if (h < 240) rgb = [0, x, c];
    else if (h < 300) rgb = [x, 0, c];
    else rgb = [c, 0, x];
    return "#" + rgb.map(v => {
      const n = Math.round((v + m) * 255);
      return (n < 16 ? "0" : "") + n.toString(16);
    }).join("");
  }
  // 「压暗」：亮色节日（大红/大红橙/明紫/亮蓝/亮金等）整体收一档明度与饱和度，
  // 深卡不刺眼更护眼，同时白字 / 暖金字对比度反而更高
  function toneDown(hex, maxL) {
    const hsl = hexToHsl(hex);
    return hslToHex(hsl[0], Math.min(hsl[1], 0.82), Math.min(hsl[2], maxL));
  }
  // 由 { main, main2 } 推导出一整组 CSS 变量（HSL 定档：保持色相/饱和度，只调明度）
  function buildFestivalVars(t) {
    // 先按上限压暗主色两档：main ≤ 24% 明度、main2 ≤ 31.5% 明度（深色节日不受影响）
    const main = toneDown(t.main, 0.24);
    const main2 = toneDown(t.main2, 0.315);
    const ink = hexToRgb(main).join(", ");
    const hsl = hexToHsl(main2);
    const H = hsl[0], S = hsl[1], L = hsl[2];
    // at(目标明度, 饱和度系数, 明度下限, 明度上限)
    const at = (targetL, sFactor, lo, hi) => hslToHex(
      H,
      Math.min(1, S * (sFactor == null ? 1 : sFactor)),
      Math.max(lo == null ? 0 : lo, Math.min(hi == null ? 1 : hi, targetL))
    );
    return {
      "--color-primary": main,
      "--color-primary-pressed": mixHex(main, "#000000", 0.28),
      "--color-primary-soft": at(0.895, 1.0),
      // 页面背景 / 弹层 / 输入框：同色相但低饱和、高明度，比卡片浅一档（不与卡片同色深）
      "--color-bg": at(0.958, 0.50),
      "--color-surface": at(0.978, 0.45),
      "--color-surface-subtle": at(0.940, 0.55),
      "--color-border": at(0.860, 0.45),
      "--pattern-ink": ink,
      "--shadow-total": "0 10px 24px rgba(" + ink + ", 0.22)",
      "--fest-main": main,
      "--fest-main-2": main2,
      "--fest-main-3": at(L + 0.12, 1.0, 0.24, 0.44),
      "--fest-icon-hi": at(L + 0.20, 1.02, 0.30, 0.56),
      "--fest-icon-a": at(L + 0.12, 1.0, 0.26, 0.48),
      "--fest-icon-b": at(L + 0.01, 1.0, 0.20, 0.40),
      "--fest-card": at(0.922, 0.86),   // 浅卡底色：比白纸明显一档的淡主题色
      "--fest-border": at(0.75, 0.70)   // 卡片边框：同色系中等明度
    };
  }

  function festivalEnabled() {
    return !(state && state.settings && state.settings.festivalTheme === false);
  }

  let activeFestivalName = "";
  // 把主题色写到 <html> 上（关闭时清掉，回落到 :root 的默认墨绿）
  function applyFestivalTheme() {
    const root = document.documentElement;
    if (!root) return;
    const info = nextHolidayInfo();
    const theme = festivalEnabled()
      ? (FESTIVAL_THEMES[info.cur.name] || FESTIVAL_THEMES["default"])
      : null;
    if (!theme) {
      root.classList.remove("festival-on");
      FESTIVAL_VAR_NAMES.forEach(k => root.style.removeProperty(k));
      activeFestivalName = "";
      return;
    }
    const vars = buildFestivalVars(theme);
    root.classList.add("festival-on");
    FESTIVAL_VAR_NAMES.forEach(k => root.style.setProperty(k, vars[k]));
    activeFestivalName = info.cur.name;
  }

  function nextHolidayInfo() {
    const today = todayYMD();
    const y = Number(today.slice(0, 4));
    const all = holidaysOfYear(y).concat(holidaysOfYear(y + 1));
    all.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    let idx = all.findIndex(h => h.date >= today);
    if (idx < 0) idx = all.length - 1;
    const cur = all[idx];
    const days = Math.max(0, daysBetweenYMD(today, cur.date));
    return { today: today, all: all, idx: idx, cur: cur, days: days };
  }

  let holidayTimer = 0;
  // 到下个 00:00:05 自动重算（页面一直开着也会到点更新）
  function scheduleHolidayMidnight() {
    if (holidayTimer) clearTimeout(holidayTimer);
    const now = new Date();
    const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 5);
    holidayTimer = setTimeout(() => { renderHolidayCard(); }, Math.max(5000, next.getTime() - now.getTime()));
  }

  function renderHolidayCard() {
    const card = $("holiday-card");
    if (!card) return;
    const info = nextHolidayInfo();
    const today = info.today, all = info.all, idx = info.idx, cur = info.cur, days = info.days;

    $("holiday-name").textContent = cur.name;
    $("holiday-date").textContent = holidayDateText(cur.date) + " · " + cur.region;
    $("holiday-count").textContent = holidayCountText(days);
    card.classList.toggle("is-today", days === 0);
    card.classList.toggle("is-soon", days > 0 && days <= 7);

    // 展开面板：排在这个节日后面的 4 个
    const list = $("holiday-list");
    if (list) {
      list.innerHTML = all.slice(idx + 1, idx + 5).map(h =>
        '<li class="holiday-list__item" style="--glow: ' + (HOLIDAY_GLOW[h.name] || "243, 217, 164") + '">' +
          '<span class="holiday-list__dot" aria-hidden="true"></span>' +
          '<span class="holiday-list__body">' +
            '<span class="holiday-list__name">' + escapeHtml(h.name) + "</span>" +
            '<span class="holiday-list__meta">' + holidayDateText(h.date) + " · " + escapeHtml(h.region) + "</span>" +
          "</span>" +
          '<span class="holiday-list__days">' + daysBetweenYMD(today, h.date) + " 天后</span>" +
        "</li>").join("");
    }
    // 全 App 主题色跟着“下一个节日”一起换（可在设置里关闭）
    applyFestivalTheme();
    scheduleHolidayMidnight();
  }

  // ==========================================================================
  // 出发页
  // ==========================================================================
  function renderCosts() {
    const list = $("cost-list");
    const count = state.costs.length;
    const hl = highlightId;
    highlightId = null;
    const hint = list.closest(".card").querySelector(".card__hint--right");
    if (hint) hint.textContent = count + " 项";

    if (count === 0) {
      list.innerHTML = "";
      return;
    }
    list.innerHTML = state.costs.map(c => {
      const checked = c.checked ? "is-checked" : "";
      const unchecked = c.checked ? "" : " is-unchecked";
      const highlight = (c.id === hl) ? " is-highlight" : "";
      return `
        <li class="list-item${unchecked}${highlight}" data-id="${escapeAttr(c.id)}">
          <button class="checkbox-tap" type="button" data-role="toggle"
            aria-label="${c.checked ? "取消勾选" : "勾选"}${escapeAttr(c.label)}" aria-pressed="${c.checked}">
            <span class="checkbox ${checked}"></span>
          </button>
          <button class="list-item__body" type="button" data-role="toggle"
            aria-label="${c.checked ? "取消勾选" : "勾选"}${escapeAttr(c.label)}" aria-pressed="${c.checked}">
            <span class="list-item__name">${escapeHtml(c.label)}</span>
          </button>
          <button class="amount-tap" type="button" data-role="edit-amount"
            aria-label="编辑${escapeAttr(c.label)}金额">
            <span class="list-item__amount"><span class="cur">¥</span>${fmtMoney(c.amount)}</span>
          </button>
        </li>`;
    }).join("");
  }

  // 合计卡：数字滚动 + 微弹 + 扫光，让页面不“死气沉沉”
  let totalShown = null; // 当前显示的合计值（null = 尚未渲染过）
  let totalRaf = 0;

  function reducedMotion() {
    try { return !!(globalThis.matchMedia && globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches); }
    catch (e) { return false; }
  }
  // 重放同一个 class 动画（先移除 → 强制回流 → 再加回）
  function bumpClass(el, cls) {
    if (!el) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  }
  function setTotalText(v) {
    $("total-cost").innerHTML = '<span class="cur">¥</span>' + fmtCompact(v);
  }
  // 数字从 from 滚到 to（easeOutCubic，480ms）；系统开了“减少动态效果”则直接落定
  function rollTotal(from, to) {
    if (totalRaf) { cancelAnimationFrame(totalRaf); totalRaf = 0; }
    if (from === to || reducedMotion()) { setTotalText(to); return; }
    const dur = 480;
    const t0 = performance.now();
    setTotalText(from);
    const tick = (now) => {
      const p = Math.min(1, (now - t0) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      setTotalText(Math.round(from + (to - from) * eased));
      if (p < 1) totalRaf = requestAnimationFrame(tick);
      else { totalRaf = 0; setTotalText(to); }
    };
    totalRaf = requestAnimationFrame(tick);
  }

  function updateDepartTotals() {
    const total = calc.totalCost(state.costs);
    const prev = totalShown;
    totalShown = total;

    if (prev === null) {
      setTotalText(total);
    } else {
      rollTotal(prev, total);
      if (prev !== total) {
        bumpClass($("total-cost"), "is-bumped");
        bumpClass(document.querySelector("#page-depart .card--total"), "is-pulse");
      }
    }

    const note = $("total-note");
    let text;
    if (total <= 0) {
      text = "勾选项目后计算";
    } else {
      const monthly = factoryMonthly(state);
      text = monthly > 0
        ? "≈ 国内工厂打工 " + fmtMonths(total / monthly) + " 个月"
        : "≈ 国内工厂打工 — 个月";
    }
    if (note.textContent !== text) {
      note.textContent = text;
      if (prev !== null && prev !== total) bumpClass(note, "is-bumped");
    }
  }

  // ==========================================================================
  // 沙漏页
  // ==========================================================================
  function runwayStatusLabel(weeks) {
    if (weeks === Infinity) return { badge: "宽松", label: "宽松" };
    if (weeks >= 26) return { badge: "宽松", label: "宽松" };
    if (weeks >= 12) return { badge: "注意", label: "注意" };
    return { badge: "偏紧", label: "偏紧" };
  }

  function setValNum(id, text) {
    const num = $(id).querySelector(".val-num");
    if (num) num.textContent = text;
  }

  function updateSliderFill(input) {
    const min = Number(input.min) || 0;
    const max = Number(input.max) || 100;
    const val = Number(input.value);
    const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
    input.style.setProperty("--pct", pct + "%");
  }

  function scheduleRender() {
    if (rafId) return;
    rafId = requestAnimationFrame(() => { rafId = null; renderHourglass(); });
  }
  function beginDrag() {
    if (!dragging) {
      dragging = true;
      document.querySelector(".app").classList.add("is-dragging");
    }
  }
  function endDrag() {
    if (dragging) {
      dragging = false;
      document.querySelector(".app").classList.remove("is-dragging");
    }
  }
  function persistSoon() {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = setTimeout(() => { persistTimer = null; persist(); }, 200);
  }
  function bindSlider(inputId, key) {
    const input = $(inputId);
    input.addEventListener("input", (e) => {
      state.runway[key] = Number(e.target.value);
      updateSliderFill(input);
      beginDrag();
      persistSoon();
      scheduleRender();
    });
    input.addEventListener("change", () => {
      if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
      persist();
      endDrag();
      renderHourglass();
    });
    input.addEventListener("touchstart", () => beginDrag(), { passive: true });
    input.addEventListener("touchend", () => endDrag(), { passive: true });
  }

  function renderHourglass() {
    const r = state.runway;
    $("slider-savings").value = r.savings;
    $("slider-rent").value = r.weeklyRent;
    $("slider-rate").value = r.hourlyRate;
    updateSliderFill($("slider-savings"));
    updateSliderFill($("slider-rent"));
    updateSliderFill($("slider-rate"));

    // 只改数字节点 textContent，不重建 DOM
    setValNum("val-savings", fmtInt(r.savings));
    setValNum("val-rent", fmtInt(r.weeklyRent));
    // 时薪 step=0.5：显示精度与步进一致（1 位小数），不强行取整
    setValNum("val-rate", r.hourlyRate.toFixed(1));

    const res = calc.runwayWeeks(r);
    const weeks = res.weeks;
    const st = runwayStatusLabel(weeks);

    // 空状态：所有沙漏字段为 0 时，不显示「∞周/宽松」，改为引导占位
    const isEmpty = r.savings === 0 && r.weeklyRent === 0 && r.weeklySpend === 0 &&
      r.hourlyRate === 0 && r.weeklyHours === 0;

    // 三档状态 class（safe/warning/danger），空态无状态色
    const statusClass = isEmpty ? "" :
      (weeks === Infinity ? "is-safe" : (weeks >= 26 ? "is-safe" : (weeks >= 12 ? "is-warning" : "is-danger")));

    // 大数字：默认墨绿主色，仅「偏紧(真正危险)」用砖红
    const weeksEl = $("hourglass-weeks");
    weeksEl.className = "hourglass-weeks" + (isEmpty ? " is-placeholder" : "") +
      (statusClass === "is-danger" ? " is-danger" : "");
    // 空数据时在结果卡内显示「载入示例数据」按钮（不再用顶部虚线空状态框）
    const sampleBtn = $("hourglass-sample");
    if (sampleBtn) sampleBtn.hidden = !isEmpty;
    const weeksNum = weeksEl.querySelector(".weeks-num");
    const weeksUnit = weeksEl.querySelector(".unit");
    if (isEmpty) {
      weeksNum.textContent = "填入数据后估算";
      weeksUnit.textContent = "";
    } else if (weeks === Infinity) {
      weeksNum.textContent = "∞";
      weeksUnit.textContent = "周";
    } else {
      weeksNum.textContent = fmtInt(weeks);
      weeksUnit.textContent = "周";
    }

    // 状态徽标：safe/warning/danger 三档；空状态用中性徽标（不误读为风险）
    const badge = $("hourglass-badge");
    if (isEmpty) {
      badge.textContent = "待填";
      badge.className = "badge badge--neutral";
    } else {
      badge.textContent = st.badge;
      badge.className = "badge badge--" +
        (weeks === Infinity ? "safe" : (weeks >= 26 ? "safe" : (weeks >= 12 ? "warning" : "danger")));
    }

    // 状态文字只说明“还能撑多久”，具体档位由右侧徽标承担，避免重复
    const sub = $("header-sub");
    if (activePage === "hourglass") {
      sub.textContent = isEmpty
        ? "填入积蓄、房租和时薪就能估算"
        : (weeks === Infinity
          ? "按现在的开销，工资覆盖支出"
          : "按现在的开销，还能撑");
    }

    renderChart(res, weeks, isEmpty, statusClass);
    // 沙漏数据从空变非空（或反向）时同步空状态提示：拖滑块 / 精确输入保存后立即消失
    renderEmptyStates();
  }

  function renderChart(res, weeks, isEmpty, statusClass) {
    const svg = $("chart-balance");
    const barsGroup = svg.querySelector(".chart-bars");
    const infGroup = svg.querySelector(".chart-infinity");

    const plotX0 = 48, plotX1 = 336, plotY0 = 24, plotY1 = 116;
    const plotW = plotX1 - plotX0;
    const plotH = plotY1 - plotY0;
    const cls = (statusClass === "is-danger") ? "is-danger" : "";

    function setDisplay(sel, show) {
      const el = svg.querySelector(sel);
      if (el) el.style.display = show ? "" : "none";
    }

    // 更新 aria-label
    if (isEmpty) {
      svg.setAttribute("aria-label", "余额变化，填入数据后估算");
    } else if (weeks === Infinity) {
      svg.setAttribute("aria-label", "余额不变，按当前收支不会见底");
    } else if (weeks <= 0) {
      svg.setAttribute("aria-label", "余额已见底");
    } else {
      svg.setAttribute("aria-label", "余额逐周递减，第 " + weeks + " 周见底");
    }

    // 清空动态层（仅状态切换时；有限状态走增量更新，不在此清空）
    const firstWeek = svg.querySelector(".chart-first-week");
    const bottomLabel = svg.querySelector(".chart-bottom-label");

    if (isEmpty) {
      // 空状态：无网格、无柱、无 ∞ 线、无周标签
      setDisplay(".chart-grid", false);
      setDisplay(".chart-y-labels", false);
      setDisplay(".chart-first-week", false);
      setDisplay(".chart-bottom-label", false);
      if (barsGroup) barsGroup.innerHTML = "";
      if (infGroup) infGroup.innerHTML = "";
    } else if (weeks === Infinity) {
      // ∞：一条水平虚线 + 文案（替代 6 根等高柱）
      setDisplay(".chart-grid", true);
      setDisplay(".chart-y-labels", true);
      setDisplay(".chart-first-week", false);
      setDisplay(".chart-bottom-label", false);
      if (barsGroup) barsGroup.innerHTML = "";
      if (infGroup) {
        infGroup.innerHTML = "";
        const line = svgEl("line", { x1: plotX0, y1: plotY0, x2: plotX1, y2: plotY0, "class": "infinity-line" });
        const txt = svgEl("text", {
          x: (plotX0 + plotX1) / 2, y: plotY0 + plotH / 2,
          "text-anchor": "middle", "class": "infinity-text"
        });
        txt.textContent = "按当前收支不会见底";
        infGroup.appendChild(line);
        infGroup.appendChild(txt);
      }
    } else {
      // 有限：0/50/100% 网格 + 柱 + 首末周标签（增量更新 rect，拖动时 transition 生效）
      setDisplay(".chart-grid", true);
      setDisplay(".chart-y-labels", true);
      if (infGroup) infGroup.innerHTML = "";
      const data = res.balanceByWeek || [];
      if (data.length > 0) {
        setDisplay(".chart-first-week", true);
        setDisplay(".chart-bottom-label", true);
        if (firstWeek) firstWeek.textContent = "第1周";
        if (bottomLabel) bottomLabel.textContent = weeks + "周 见底";
        const maxBalance = Math.max.apply(null, data);
        const n = Math.min(data.length, 12);
        const step = plotW / Math.max(n, 1);
        const barW = Math.min(28, step * 0.7);
        const rects = barsGroup.querySelectorAll("rect");
        for (let i = 0; i < n; i++) {
          const h = maxBalance > 0 ? (data[i] / maxBalance) * plotH : 0;
          const x = plotX0 + i * step + (step - barW) / 2;
          const y = plotY1 - h;
          let rect = rects[i];
          if (!rect) {
            rect = svgEl("rect", { rx: 4 });
            barsGroup.appendChild(rect);
          }
          rect.setAttribute("x", x.toFixed(1));
          rect.setAttribute("y", y.toFixed(1));
          rect.setAttribute("width", barW.toFixed(1));
          rect.setAttribute("height", Math.max(h, 2).toFixed(1));
          if (cls) rect.setAttribute("class", cls);
          else rect.removeAttribute("class");
          // 点按提示 + 桌面原生 tooltip
          rect.dataset.label = "第 " + (i + 1) + " 周 · 余额 A$" + fmtMoney(data[i]);
          let title = rect.querySelector("title");
          if (!title) { title = svgEl("title", {}); rect.appendChild(title); }
          title.textContent = rect.dataset.label;
        }
        while (barsGroup.childElementCount > n) {
          barsGroup.removeChild(barsGroup.lastChild);
        }
      } else {
        // 已见底（weeks = 0）：无柱，仅标注「已见底」
        if (barsGroup) barsGroup.innerHTML = "";
        setDisplay(".chart-first-week", false);
        setDisplay(".chart-bottom-label", true);
        if (bottomLabel) bottomLabel.textContent = "已见底";
      }
    }

    // 平衡点文案
    const be = res.breakEvenHours;
    const beEl = $("break-even");
    if (isEmpty) {
      beEl.textContent = "—";
      beEl.nextElementSibling.textContent = "填入时薪和开销后计算";
    } else if (be === Infinity) {
      beEl.textContent = "—";
      beEl.nextElementSibling.textContent = "时薪为 0，无法达到平衡";
    } else {
      beEl.textContent = be.toFixed(1) + "h";
      beEl.nextElementSibling.textContent = "达到收支平衡";
    }
  }

  function svgEl(tag, attrs) {
    const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const k in attrs) el.setAttribute(k, attrs[k]);
    return el;
  }

  // ==========================================================================
  // 日志页
  // ==========================================================================
  function renderLogs() {
    const list = $("log-list");
    const days = calc.eligibleDays(state.logs);
    const hl = highlightId;
    highlightId = null;
    $("log-count").textContent = "合格 " + days + " 天 · 共 " + state.logs.length + " 条";

    if (state.logs.length === 0) {
      list.innerHTML = "";
    } else {
      // 按日期倒序
      const sorted = state.logs.slice().sort((a, b) => (a.date < b.date ? 1 : -1));
      list.innerHTML = sorted.map(l => {
        const highlight = (l.id === hl) ? " is-highlight" : "";
        return `
        <li class="log-item${highlight}" data-id="${escapeAttr(l.id)}">
          <button class="log-item__body" type="button" data-role="edit-log"
            aria-label="编辑${escapeAttr(fmtDateCN(l.date) + " " + l.industry)}记录">
            <span class="log-item__main">
              <span class="log-item__meta">${fmtDateCN(l.date)} · <span class="industry">${escapeHtml(l.industry)}</span></span>
              <span class="log-item__sub">邮编 ${escapeHtml(l.postcode)}</span>
            </span>
            <span class="log-item__hours">${fmtHours(l.hours)}</span>
            <svg class="log-item__chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor"
              stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
          </button>
          <button class="log-item__delete" type="button" data-role="delete-log"
            aria-label="删除${escapeAttr(l.industry || l.date)}记录">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
              stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
              <path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6 7l1 13h10l1-13M10 11v5M14 11v5"/>
            </svg>
          </button>
        </li>`;
      }).join("");
    }

    renderRing(days);
  }

  function renderRing(days) {
    const target = targetDays();
    const capped = Math.min(days, target);
    const remain = calc.hoursToTarget(target, days);

    const ring = $("ring-progress");
    const R = 66;
    const C = 2 * Math.PI * R; // 414.69
    const ratio = target > 0 ? capped / target : 0;
    const dash = C * ratio;
    ring.setAttribute("stroke-dasharray", C.toFixed(2));
    ring.setAttribute("stroke-dashoffset", (C - dash).toFixed(2));

    $("ring-center").textContent = days;

    // 环外文案：已达标时语义变化
    $("ring-remain").textContent = remain > 0
      ? "距离二签还差 " + remain + " 天"
      : "已达到二签目标 " + target + " 天";

    // 等价文本（读屏）
    const svg = $("progress-ring");
    svg.setAttribute("aria-label",
      "已攒 " + days + " 天，目标 " + target + " 天，还差 " + remain + " 天");
  }

  // ==========================================================================
  // 换算页
  // ==========================================================================
  function renderConvert() {
    const rate = currentRate(state);
    $("rate-big").textContent = rate > 0 ? ("A$1 = ¥" + rate.toFixed(2)) : "A$1 = ¥—";
    const cached = loadRateCache();
    $("rate-updated").textContent = "更新于 " + rateDateText() + (cached ? " · 在线更新" : "");
    renderFlightCard();

    // 时薪输入默认取沙漏时薪；用户手动编辑后（dataset.edited）不再自动覆盖
    const input = $("input-aud-rate");
    if (input.dataset.edited !== "1") {
      // 时薪按滑块 step=0.5 显示 1 位小数，与沙漏页 val-rate 一致
      input.value = state.runway.hourlyRate ? state.runway.hourlyRate.toFixed(1) : "";
    }
    updateConvertResult();
  }

  function rateDateText() {
    const fmt = (v) => {
      const m = String(v).match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
      if (m) return Number(m[2]) + " 月 " + Number(m[3]) + " 日";
      return String(v);
    };
    // 优先：本机缓存的在线汇率日期（ISO 日期，如 2026-12-19）
    const cached = loadRateCache();
    if (cached && cached.updatedAt) return fmt(cached.updatedAt);
    // 其次：rate.js 的 updatedAt
    const updated = globalThis.WHV_RATE && globalThis.WHV_RATE.updatedAt;
    if (updated && updated !== "待核对" && updated !== "内置默认") return fmt(updated);
    const fb = globalThis.WHV_CONFIG && globalThis.WHV_CONFIG.RATE_FALLBACK;
    if (fb && fb.updatedAt && fb.updatedAt !== "内置默认") return fmt(fb.updatedAt);
    const d = new Date();
    return (d.getMonth() + 1) + " 月 " + d.getDate() + " 日";
  }

  // ---------- 在线更新汇率 ----------
  // 只有用户点「更新汇率」按钮时才发网络请求；其余功能全部离线。
  // 数据源：三个免 key、允许跨域（CORS *）的公开接口，按顺序尝试，任一成功即止。
  const RATE_ENDPOINTS = [
    { url: "https://open.er-api.com/v6/latest/AUD", pick: (j) => j && j.result === "success" && j.rates && j.rates.CNY },
    { url: "https://api.frankfurter.dev/v1/latest?base=AUD&symbols=CNY", pick: (j) => j && j.rates && j.rates.CNY },
    { url: "https://api.frankfurter.app/latest?from=AUD&to=CNY", pick: (j) => j && j.rates && j.rates.CNY }
  ];

  function pad2(n) { return (n < 10 ? "0" : "") + n; }

  function fetchJsonWithTimeout(url, timeoutMs) {
    return new Promise((resolve, reject) => {
      if (typeof fetch !== "function") { reject(new Error("fetch 不可用")); return; }
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) { settled = true; reject(new Error("timeout")); }
      }, timeoutMs);
      fetch(url, { cache: "no-store" }).then((res) => {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      }).then((json) => {
        if (settled) return;
        settled = true; clearTimeout(timer); resolve(json);
      }).catch((err) => {
        if (settled) return;
        settled = true; clearTimeout(timer); reject(err);
      });
    });
  }

  // 全部接口共享的总时间预算：避免网络很差时按钮一直转圈
  const RATE_FETCH_BUDGET_MS = 12000;
  const RATE_FETCH_ATTEMPT_MS = 6000;

  // 依次尝试各接口，成功返回 { audCny, updatedAt, source }，全部失败/超预算返回 null
  function fetchLatestRate() {
    const deadline = Date.now() + RATE_FETCH_BUDGET_MS;
    let i = 0;
    function next() {
      if (i >= RATE_ENDPOINTS.length) return Promise.resolve(null);
      const remain = deadline - Date.now();
      if (remain < 1500) return Promise.resolve(null); // 预算用完，不再试下一个
      const ep = RATE_ENDPOINTS[i++];
      return fetchJsonWithTimeout(ep.url, Math.min(RATE_FETCH_ATTEMPT_MS, remain)).then((json) => {
        const v = Number(ep.pick(json));
        if (Number.isFinite(v) && v > 0 && v < 100) {
          const d = new Date();
          return {
            audCny: Math.round(v * 10000) / 10000,
            updatedAt: d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()),
            source: "在线更新"
          };
        }
        return next();
      }).catch(() => next());
    }
    return next();
  }

  let rateFetching = false;
  function onRefreshRate() {
    if (rateFetching) return;
    rateFetching = true;
    const btn = $("btn-refresh-rate");
    const label = btn.querySelector(".rate-refresh__label");
    btn.disabled = true;
    btn.classList.add("is-loading");
    btn.setAttribute("aria-busy", "true");
    if (label) label.textContent = "更新中…";

    fetchLatestRate().then((res) => {
      rateFetching = false;
      btn.disabled = false;
      btn.classList.remove("is-loading");
      btn.removeAttribute("aria-busy");
      if (label) label.textContent = "更新汇率";
      if (!res) {
        toast("汇率更新失败，请检查网络后重试", true);
        return;
      }
      saveRateCache(res);
      renderConvert();
      toast("汇率已更新：A$1 = ¥" + res.audCny.toFixed(2));
    });
  }

  // ---------- 日志页：澳洲 → 上海 机票参考价（与汇率同一思路） ----------
  // 只有点「更新机票」按钮时才联网；其余全部离线（读本机缓存 → 没有则内置参考价）。
  // 需在线更新时在 data/config.js 的 FLIGHT_API.token 填入免费的 Travelpayouts Token；
  // 更新时查 悉尼/墨尔本/布里斯班/珀斯 → 上海，取最低价的那个城市。
  function loadFlightCache() {
    try {
      const raw = globalThis.localStorage.getItem(FLIGHT_CACHE_KEY);
      if (!raw) return null;
      const o = JSON.parse(raw);
      if (!o || typeof o !== "object") return null;
      const aud = Number(o.aud);
      if (!Number.isFinite(aud) || aud <= 0) return null;
      return {
        aud: aud,
        fromCity: o.fromCity ? String(o.fromCity) : "悉尼",
        fromCode: o.fromCode ? String(o.fromCode) : "",
        toCity: o.toCity ? String(o.toCity) : "上海",
        updatedAt: o.updatedAt ? String(o.updatedAt) : "",
        source: o.source ? String(o.source) : "在线更新"
      };
    } catch (e) {
      return null;
    }
  }
  function saveFlightCache(entry) {
    try { globalThis.localStorage.setItem(FLIGHT_CACHE_KEY, JSON.stringify(entry)); } catch (e) { /* 忽略 */ }
  }
  function currentFlight() {
    const cached = loadFlightCache();
    if (cached) return cached;
    const fb = (globalThis.WHV_CONFIG && globalThis.WHV_CONFIG.FLIGHT_FALLBACK) || {};
    const aud = Number(fb.aud);
    return {
      aud: (Number.isFinite(aud) && aud > 0) ? aud : 598,
      fromCity: fb.fromCity || "悉尼",
      fromCode: fb.fromCode || "",
      toCity: fb.toCity || "上海",
      updatedAt: fb.updatedAt || "内置默认",
      source: fb.source || "内置参考价"
    };
  }
  function renderFlightCard() {
    const priceEl = $("flight-price");
    if (!priceEl) return;
    const f = currentFlight();
    const rate = currentRate(state);
    priceEl.innerHTML = "A$" + fmtInt(Math.round(f.aud)) + ' <span class="unit">起</span>';
    $("flight-origin").textContent = f.fromCity + "出发 · 最低";
    $("flight-cny").textContent = "≈ ¥" + fmtInt(Math.round(f.aud * rate)) + "（按当前汇率 A$1=¥" + rate.toFixed(2) + "）";
    let dateTxt = String(f.updatedAt);
    const m = dateTxt.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) dateTxt = Number(m[2]) + " 月 " + Number(m[3]) + " 日";
    $("flight-updated").textContent = f.source === "在线更新"
      ? ("更新于 " + dateTxt + " · 在线更新")
      : "内置参考价 · 单程含税 · 仅参考";
  }

  // 在任意 JSON 里找所有 price 字段，取最小值（对接口结构变化更稳）
  function minPriceInJson(obj) {
    let min = Infinity;
    (function walk(node) {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) { node.forEach(walk); return; }
      Object.keys(node).forEach((k) => {
        const v = node[k];
        if (k === "price" && typeof v === "number" && Number.isFinite(v) && v > 0 && v < 20000) {
          if (v < min) min = v;
        } else if (v && typeof v === "object") {
          walk(v);
        }
      });
    })(obj);
    return Number.isFinite(min) ? min : null;
  }

  const FLIGHT_FETCH_BUDGET_MS = 14000;
  const FLIGHT_FETCH_ATTEMPT_MS = 6000;

  // ---------- APK 原生桥：绕过 WebView 的 CORS，直连免 Key 的 Trip.com 低价日历 ----------
  let flightBridgeSeq = 0;
  const flightBridgePending = {};
  if (globalThis.window) {
    window.__whvNativeHttpDone = function (id, code, body) {
      const cb = flightBridgePending[id];
      if (cb) cb(code, body);
    };
  }
  function hasNativeHttpBridge() {
    return !!(globalThis.WhvBridge && typeof globalThis.WhvBridge.httpPost === "function");
  }
  function bridgeHttpSend(kind, url, body, timeoutMs) {
    return new Promise((resolve, reject) => {
      const id = "f" + (++flightBridgeSeq);
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        delete flightBridgePending[id];
        reject(new Error("timeout"));
      }, timeoutMs || 9000);
      flightBridgePending[id] = function (code, text) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        delete flightBridgePending[id];
        resolve({ code: code, body: text });
      };
      try {
        if (kind === "POST") globalThis.WhvBridge.httpPost(url, body, id);
        else globalThis.WhvBridge.httpGet(url, id);
      } catch (e) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        delete flightBridgePending[id];
        reject(e);
      }
    });
  }
  // Trip.com 低价日历：POST restapi/soa2/14427/GetLowPriceInCalender，返回 lowestCurrencyPrice（CNY）
  function parseTripLowest(body) {
    try {
      const json = JSON.parse(body);
      const mark = (json.responseHead && json.responseHead.errorMessage) || "";
      if (mark) return { err: mark };
      const top = Number(json.lowestCurrencyPrice);
      if (Number.isFinite(top) && top > 50 && top < 200000) return { price: Math.round(top) };
      const list = json.lowPriceInCalenderDtoInfoList;
      if (Array.isArray(list)) {
        let min = Infinity;
        list.forEach((x) => {
          const v = Number(x && x.currencyPrice);
          if (Number.isFinite(v) && v > 50 && v < 200000 && v < min) min = v;
        });
        if (Number.isFinite(min)) return { price: Math.round(min) };
      }
      return { price: null };
    } catch (e) {
      return { price: null };
    }
  }
  function fetchTripComViaBridge(cfg) {
    const rate = currentRate(state);
    if (!(rate > 0)) return Promise.resolve({ ok: false, error: "fetch-failed" });
    const n = new Date(Date.now() + (cfg.departDaysAhead || 45) * 86400000);
    const dDate = n.getFullYear() + "-" + pad2(n.getMonth() + 1) + "-" + pad2(n.getDate());
    const today = new Date();
    const todayStr = today.getFullYear() + "-" + pad2(today.getMonth() + 1) + "-" + pad2(today.getDate());
    const head = {
      cid: "09034134410476740749", ctok: "", cver: "1.0", lang: "01",
      sid: "8888", syscode: "999", auth: null, extension: [],
      localeEnum: "en-US", locale: "en-US", currency: "CNY", source: "ONLINE"
    };
    const origins = cfg.origins || [];
    let badGateway = 0;
    const tasks = origins.map((o) => {
      const payload = JSON.stringify({ head: head, dDate: dDate, dcity: o.code, acity: cfg.destination || "SHA" });
      return bridgeHttpSend("POST", "https://www.trip.com/restapi/soa2/14427/GetLowPriceInCalender", payload, 10000)
        .then((r) => {
          if (Number(r.code) !== 200) { badGateway++; return null; }
          const p = parseTripLowest(r.body);
          if (p && p.err) return null;
          if (!p || p.price == null) return null;
          return { cny: p.price, city: o.city, code: o.code };
        }).catch(() => null);
    });
    return Promise.all(tasks).then((list) => {
      let best = null;
      list.forEach((x) => { if (x && (!best || x.cny < best.cny)) best = x; });
      if (best) {
        return {
          ok: true,
          data: {
            aud: Math.max(1, Math.round(best.cny / rate)),
            fromCity: best.city,
            fromCode: best.code,
            toCity: cfg.destinationCity || "上海",
            updatedAt: todayStr,
            source: "在线更新"
          }
        };
      }
      return { ok: false, error: badGateway > 0 ? "blocked" : "no-data" };
    });
  }

  function fetchLatestFlight() {
    const cfg = (globalThis.WHV_CONFIG && globalThis.WHV_CONFIG.FLIGHT_API) || null;
    if (!cfg || !Array.isArray(cfg.origins) || cfg.origins.length === 0) {
      return Promise.resolve({ ok: false, error: "no-token" });
    }
    // APK 内：走原生桥 POST Trip.com 低价日历，无需 Token
    if (hasNativeHttpBridge()) return fetchTripComViaBridge(cfg);
    if (!cfg.token) {
      return Promise.resolve({ ok: false, error: "no-token" });
    }
    const d = new Date(Date.now() + (cfg.departDaysAhead || 45) * 86400000);
    const departYm = d.getFullYear() + "-" + pad2(d.getMonth() + 1);
    const n = new Date();
    const todayStr = n.getFullYear() + "-" + pad2(n.getMonth() + 1) + "-" + pad2(n.getDate());
    const deadline = Date.now() + FLIGHT_FETCH_BUDGET_MS;
    let best = null;
    let i = 0;
    function finish(code) {
      if (best) {
        return {
          ok: true,
          data: {
            aud: best.aud,
            fromCity: best.city,
            fromCode: best.code,
            toCity: cfg.destinationCity || "上海",
            updatedAt: todayStr,
            source: "在线更新"
          }
        };
      }
      return { ok: false, error: code || "fetch-failed" };
    }
    function next() {
      const remain = deadline - Date.now();
      if (i >= cfg.origins.length || remain < 1200) return Promise.resolve(finish("timeout"));
      const o = cfg.origins[i++];
      const url = "https://api.travelpayouts.com/v1/prices/cheap?origin=" + encodeURIComponent(o.code) +
        "&destination=" + encodeURIComponent(cfg.destination || "SHA") +
        "&depart_date=" + encodeURIComponent(departYm) +
        "&currency=" + encodeURIComponent(cfg.currency || "AUD") +
        "&token=" + encodeURIComponent(cfg.token);
      return fetchJsonWithTimeout(url, Math.min(FLIGHT_FETCH_ATTEMPT_MS, remain)).then((json) => {
        const p = minPriceInJson(json);
        if (p != null && (!best || p < best.aud)) best = { aud: p, city: o.city, code: o.code };
        return next();
      }).catch(() => next());
    }
    return next();
  }

  let flightFetching = false;
  function onRefreshFlight() {
    if (flightFetching) return;
    const cfg = (globalThis.WHV_CONFIG && globalThis.WHV_CONFIG.FLIGHT_API) || null;
    if (!hasNativeHttpBridge() && (!cfg || !cfg.token)) {
      toast("机票在线数据源未配置（需填免费 Token），继续显示参考价", true);
      return;
    }
    flightFetching = true;
    const btn = $("btn-refresh-flight");
    const label = btn.querySelector(".rate-refresh__label");
    btn.disabled = true;
    btn.classList.add("is-loading");
    btn.setAttribute("aria-busy", "true");
    if (label) label.textContent = "更新中…";
    fetchLatestFlight().then((res) => {
      flightFetching = false;
      btn.disabled = false;
      btn.classList.remove("is-loading");
      btn.removeAttribute("aria-busy");
      if (label) label.textContent = "更新机票";
      if (!res || !res.ok) {
        const code = res && res.error;
        toast(code === "no-token"
          ? "未配置机票数据源 Token，继续使用内置参考价"
          : code === "blocked"
            ? "数据源暂时不可用（请求被拦截），稍后再试，继续显示当前价格"
            : code === "no-data"
              ? "暂未查到近期报价，稍后再试，继续显示当前价格"
              : "机票价格更新失败，请检查网络后重试", true);
        return;
      }
      saveFlightCache(res.data);
      renderFlightCard();
      toast("机票最低价已更新：" + res.data.fromCity + "出发 A$" + fmtInt(Math.round(res.data.aud)));
    });
  }

  // 机票卡底部引言：5 句轮换，每次进入日志页换一句，不与上一句重复
  const FLIGHT_QUOTES = [
    "攒下的每一周，都是回家的路。",
    "回上海的机票，是给这一年最硬的奖励。",
    "盯票价和算汇率一样，都是给自己留余地。",
    "钱要攒，机票也要提前盯。",
    "出发时是远方，回程时是归途。"
  ];
  let flightQuoteIdx = -1;
  function pickFlightQuote() {
    let last = -1;
    try { last = Number(globalThis.sessionStorage.getItem("whv.v1.flightQuote")); } catch (e) { /* 忽略 */ }
    if (!Number.isInteger(last)) last = -1;
    let i = Math.floor(Math.random() * FLIGHT_QUOTES.length);
    if (FLIGHT_QUOTES.length > 1 && i === last) i = (i + 1) % FLIGHT_QUOTES.length;
    try { globalThis.sessionStorage.setItem("whv.v1.flightQuote", String(i)); } catch (e) { /* 忽略 */ }
    return i;
  }

  function updateConvertResult() {
    const rate = currentRate(state);
    const input = $("input-aud-rate");
    const raw = input.value.trim();
    const audRate = raw === "" ? 0 : Number(raw);
    const validAud = Number.isFinite(audRate) && audRate >= 0;

    const cny = calc.toCny(validAud ? audRate : 0, rate);
    $("result-cny").innerHTML = validAud
      ? ("¥" + fmtMoney(cny) + ' <span class="unit">/ 小时</span>')
      : ("¥— <span class=\"unit\">/ 小时</span>");

    // 对比横条
    const domestic = state.settings.domesticHourlyRate || 25;
    const au = validAud ? cny : 0;
    $("cmp-au").textContent = "¥" + fmtMoney(au);
    $("cmp-cn").textContent = "¥" + fmtMoney(domestic);
    const max = Math.max(au, domestic, 1);
    const auPct = Math.max((au / max) * 100, au > 0 ? 4 : 0);
    const cnPct = Math.max((domestic / max) * 100, domestic > 0 ? 4 : 0);
    $("cmp-au-fill").style.width = auPct.toFixed(1) + "%";
    $("cmp-cn-fill").style.width = cnPct.toFixed(1) + "%";
  }

  // ==========================================================================
  // 事件绑定
  // ==========================================================================
  function bindEvents() {
    // 底部导航
    document.querySelectorAll(".nav-tab").forEach(tab => {
      tab.addEventListener("click", () => switchPage(tab.dataset.page));
    });

    // 出发页：事件委托（勾选 / 编辑金额 / 添加）
    $("cost-list").addEventListener("click", (e) => {
      const li = e.target.closest(".list-item");
      if (!li) return;
      const id = li.dataset.id;
      const role = e.target.closest("[data-role]");
      if (!role) return;
      if (role.dataset.role === "toggle") {
        toggleCost(id);
      } else if (role.dataset.role === "edit-amount") {
        editCostAmount(id);
      }
    });

    document.querySelector(".add-entry").addEventListener("click", addCostEntry);
    // 出发页「下一步」引导条 → 切到沙漏页
    $("depart-next").addEventListener("click", () => switchPage("hourglass"));
    // 节日预告卡：点按展开 / 收起后面几个节日
    $("holiday-card").addEventListener("click", () => {
      const card = $("holiday-card");
      const open = card.getAttribute("aria-expanded") === "true";
      card.setAttribute("aria-expanded", String(!open));
      $("holiday-more").hidden = open;
    });
    // 回到前台时按当前日期重算（防止息屏跨天、后台定时器不触发）
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) renderHolidayCard();
    });
    // 合计卡脉冲/扫光播完后移除一次性 class，让平时 9 秒一次的缓慢扫光恢复
    const totalCard = document.querySelector("#page-depart .card--total");
    if (totalCard) totalCard.addEventListener("animationend", (e) => {
      if (e.target !== totalCard) return;
      if (e.animationName === "total-pulse" || e.animationName === "total-sheen-once") {
        totalCard.classList.remove("is-pulse");
      }
    });

    // 沙漏页：滑块（rAF 合并 + 防抖写盘 + 拖动暂关 transition）
    bindSlider("slider-savings", "savings");
    bindSlider("slider-rent", "weeklyRent");
    bindSlider("slider-rate", "hourlyRate");

    // 余额柱图点按提示
    $("chart-balance").addEventListener("click", (e) => {
      const rect = e.target.closest(".chart-bars rect");
      if (!rect) return;
      const label = rect.dataset.label;
      if (label) toast(label, { duration: 2200 });
    });

    // 沙漏页：点数值精确输入（三个 slider-row__value 按钮）
    $("val-savings").addEventListener("click", () => openRunwayInput("savings"));
    $("val-rent").addEventListener("click", () => openRunwayInput("rent"));
    $("val-rate").addEventListener("click", () => openRunwayInput("rate"));

    // 日志页：编辑 + 删除 + FAB 新增
    $("log-list").addEventListener("click", (e) => {
      const del = e.target.closest("[data-role='delete-log']");
      if (del) {
        const li = del.closest(".log-item");
        if (li) deleteLog(li.dataset.id);
        return;
      }
      const edit = e.target.closest("[data-role='edit-log']");
      if (edit) {
        const li = edit.closest(".log-item");
        if (li) {
          const log = state.logs.find(x => x.id === li.dataset.id);
          if (log) openLogForm(log);
        }
      }
    });
    $("fab-add").addEventListener("click", () => openLogForm());

    // 换算页：时薪输入 + 更新汇率 + 齿轮
    $("input-aud-rate").addEventListener("input", () => {
      $("input-aud-rate").dataset.edited = "1";
      updateConvertResult();
    });
    $("btn-refresh-rate").addEventListener("click", onRefreshRate);
    if ($("btn-refresh-flight")) $("btn-refresh-flight").addEventListener("click", onRefreshFlight);
    $("gear-btn").addEventListener("click", openDataManager);

    // 空状态按钮（动态注入）
    document.body.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-action]");
      if (!btn) return;
      const action = btn.dataset.action;
      if (action === "load-sample") loadSampleAction();
      else if (action === "add-cost-empty") addCostEntry();
      else if (action === "log-empty") openLogForm();
      else if (action === "hourglass-empty") switchPage("hourglass");
    });
  }

  function toggleCost(id) {
    const c = state.costs.find(x => x.id === id);
    if (!c) return;
    c.checked = !c.checked;
    persist(); renderCosts(); updateDepartTotals();
  }

  function addCostEntry() {
    openCostForm(null);
  }

  function editCostAmount(id) {
    const c = state.costs.find(x => x.id === id);
    if (!c) return;
    openCostForm(c);
  }

  // 成本项表单弹层：新增（existing 为 null）或编辑金额（existing 为当前项）。
  // 用 .sheet 弹层替代原生 window.prompt，字段带标签与单位，金额限正数并就地报错。
  function openCostForm(existing) {
    const isEdit = existing != null;
    const initLabel = isEdit ? existing.label : "";
    const initAmount = isEdit ? String(existing.amount) : "";

    const { sheet, close } = openSheet(`
      <div class="sheet__backdrop" data-role="close"></div>
      <div class="sheet__panel" role="dialog" aria-modal="true" aria-label="${isEdit ? "编辑成本项" : "添加成本项"}">
        <div class="sheet__handle"></div>
        <h2 class="sheet__title">${isEdit ? "编辑成本项" : "添加成本项"}</h2>
        <div class="field">
          <label class="field__label" for="cost-form-label">名称</label>
          <div class="input-group"><input id="cost-form-label" type="text" value="${escapeAttr(initLabel)}" placeholder="如：接机"></div>
        </div>
        <div class="field">
          <label class="field__label" for="cost-form-amount">金额（人民币元）</label>
          <div class="input-group">
            <span class="input-group__prefix">¥</span>
            <input id="cost-form-amount" type="text" inputmode="decimal" value="${escapeAttr(initAmount)}" placeholder="0.00">
          </div>
          <p class="field__error" id="cost-form-error" hidden></p>
        </div>
        <div class="sheet__actions">
          <button class="btn btn--ghost" type="button" data-role="close">取消</button>
          <button class="btn btn--primary" type="button" data-role="save">保存</button>
        </div>
      </div>`);

    const labelInput = sheet.querySelector("#cost-form-label");
    const amountInput = sheet.querySelector("#cost-form-amount");
    const errorEl = sheet.querySelector("#cost-form-error");

    function showError(msg) {
      errorEl.textContent = msg;
      errorEl.hidden = false;
    }
    function clearError() {
      errorEl.textContent = "";
      errorEl.hidden = true;
    }

    sheet.querySelector("[data-role='save']").addEventListener("click", () => {
      const name = labelInput.value.trim();
      const amountStr = amountInput.value.trim();

      if (!name) { showError("请填写名称"); labelInput.focus(); return; }

      const amountNum = Number(amountStr);
      // 金额限正数：空 / 非数字 / ≤ 0 均在字段下就地提示
      if (amountStr === "" || !Number.isFinite(amountNum) || amountNum <= 0) {
        showError("请输入大于 0 的金额");
        amountInput.focus();
        return;
      }
      const amount = Math.round((amountNum + Number.EPSILON) * 100) / 100;
      clearError();

      if (isEdit) {
        existing.label = name;
        existing.amount = amount;
        highlightId = existing.id;
        persist(); renderCosts(); updateDepartTotals(); renderEmptyStates();
        close();
        toast("金额已保存");
      } else {
        const c = {
          id: "cost-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7),
          label: name,
          amount: amount,
          checked: true,
          note: ""
        };
        state.costs.push(c);
        highlightId = c.id;
        persist(); renderCosts(); updateDepartTotals(); renderEmptyStates();
        close();
        toast("已添加「" + name + "」");
      }
    });

    // 聚焦名称
    setTimeout(() => labelInput.focus(), 50);
  }

  // 沙漏滑块精确输入弹层：点击数值后弹出，可输入精确值。
  // 字段定义与 index.html 中对应滑块的 min/max/step 保持一致。
  const RUNWAY_FIELDS = {
    savings: { label: "积蓄", key: "savings", min: 0, max: 50000, step: 50, decimals: 0 },
    rent:    { label: "周房租", key: "weeklyRent", min: 0, max: 1000, step: 5, decimals: 0 },
    rate:    { label: "时薪", key: "hourlyRate", min: 0, max: 80, step: 0.5, decimals: 1 }
  };

  function openRunwayInput(fieldName) {
    const def = RUNWAY_FIELDS[fieldName];
    if (!def) return;
    const cur = state.runway[def.key];
    // 显示精度与 step 一致（时薪 1 位小数，其余整数）
    const initVal = cur != null ? (def.decimals ? Number(cur).toFixed(def.decimals) : String(cur)) : "";

    const { sheet, close } = openSheet(`
      <div class="sheet__backdrop" data-role="close"></div>
      <div class="sheet__panel" role="dialog" aria-modal="true" aria-label="编辑${escapeAttr(def.label)}">
        <div class="sheet__handle"></div>
        <h2 class="sheet__title">编辑${escapeHtml(def.label)}</h2>
        <div class="field">
          <label class="field__label" for="runway-input">${escapeHtml(def.label)}（A$，范围 ${def.min}–${def.max}）</label>
          <div class="input-group">
            <span class="input-group__prefix">A$</span>
            <input id="runway-input" type="text" inputmode="decimal" value="${escapeAttr(initVal)}">
          </div>
          <p class="field__error" id="runway-error" hidden></p>
        </div>
        <div class="sheet__actions">
          <button class="btn btn--ghost" type="button" data-role="close">取消</button>
          <button class="btn btn--primary" type="button" data-role="save">保存</button>
        </div>
      </div>`);

    const input = sheet.querySelector("#runway-input");
    const errorEl = sheet.querySelector("#runway-error");

    function showError(msg) {
      errorEl.textContent = msg;
      errorEl.hidden = false;
    }

    sheet.querySelector("[data-role='save']").addEventListener("click", () => {
      const raw = input.value.trim();
      const num = Number(raw);
      if (raw === "" || !Number.isFinite(num)) {
        showError("请输入有效数字");
        input.focus();
        return;
      }
      // 保存时 clamp 到滑块 min/max，再按步进取整
      const clamped = Math.min(Math.max(num, def.min), def.max);
      const stepped = Math.round(clamped / def.step) * def.step;
      state.runway[def.key] = stepped;
      persist(); renderHourglass();
      close();
      toast("已更新" + def.label);
    });

    setTimeout(() => input.focus(), 50);
  }

  function deleteLog(id) {
    const idx = state.logs.findIndex(l => l.id === id);
    if (idx < 0) return;
    const removed = state.logs[idx];
    state.logs.splice(idx, 1);
    persist(); renderLogs(); renderEmptyStates();
    toast("已删除这条记录", {
      duration: 5000,
      actionText: "撤销",
      onAction: () => {
        state.logs.push(removed);
        persist(); renderLogs(); renderEmptyStates();
        toast("已撤销删除");
      }
    });
  }

  // ==========================================================================
  // 日志新增表单（底部弹层）
  // ==========================================================================
  function openLogForm(existing) {
    const isEdit = existing != null;
    const today = new Date();
    const iso = today.getFullYear() + "-" +
      String(today.getMonth() + 1).padStart(2, "0") + "-" +
      String(today.getDate()).padStart(2, "0");

    const initDate = isEdit ? existing.date : iso;
    const initIndustry = isEdit ? existing.industry : "";
    const initPostcode = isEdit ? existing.postcode : "";
    const initHours = isEdit ? (existing.hours ? String(existing.hours) : "") : "";

    const { sheet, close } = openSheet(`
      <div class="sheet__backdrop" data-role="close"></div>
      <div class="sheet__panel" role="dialog" aria-modal="true" aria-label="${isEdit ? "编辑工作记录" : "新增工作记录"}">
        <div class="sheet__handle"></div>
        <h2 class="sheet__title">${isEdit ? "编辑工作记录" : "新增工作记录"}</h2>
        <div class="field">
          <label class="field__label" for="form-date">日期</label>
          <div class="input-group"><input id="form-date" type="date" value="${escapeAttr(initDate)}"></div>
          <p class="field__error" id="form-date-error" hidden></p>
        </div>
        <div class="field">
          <label class="field__label" for="form-industry">行业</label>
          <div class="input-group"><input id="form-industry" type="text" value="${escapeAttr(initIndustry)}" placeholder="如：农业"></div>
        </div>
        <div class="field">
          <label class="field__label" for="form-postcode">邮编</label>
          <div class="input-group"><input id="form-postcode" type="text" inputmode="numeric" value="${escapeAttr(initPostcode)}" placeholder="如：2470"></div>
        </div>
        <div class="field">
          <label class="field__label" for="form-hours">工时（小时）</label>
          <div class="input-group"><input id="form-hours" type="text" inputmode="decimal" value="${escapeAttr(initHours)}" placeholder="如：8"></div>
          <p class="field__error" id="form-hours-error" hidden></p>
        </div>
        <div class="sheet__actions">
          <button class="btn btn--ghost" type="button" data-role="close">取消</button>
          <button class="btn btn--primary" type="button" data-role="save">保存</button>
        </div>
      </div>`);

    const dateInput = sheet.querySelector("#form-date");
    const hoursInput = sheet.querySelector("#form-hours");
    const saveBtn = sheet.querySelector("[data-role='save']");
    const dateErr = sheet.querySelector("#form-date-error");
    const hoursErr = sheet.querySelector("#form-hours-error");

    // 必填校验：日期、工时均有效时才启用保存；showErrors=true 时才显示错误提示
    // （初始只禁用保存按钮，不显示红字，避免用户一打开表单就被报错）
    function validate(showErrors) {
      const date = dateInput.value.trim();
      const hoursStr = hoursInput.value.trim();
      const hoursNum = Number(hoursStr);

      const dateBad = !date;
      const hoursBad = hoursStr === "" || !Number.isFinite(hoursNum) || hoursNum <= 0;
      const valid = !dateBad && !hoursBad;

      if (showErrors) {
        if (dateBad) {
          dateErr.textContent = "请填写日期";
          dateErr.hidden = false;
        } else {
          dateErr.textContent = "";
          dateErr.hidden = true;
        }

        if (hoursBad) {
          hoursErr.textContent = "请填写大于 0 的工时";
          hoursErr.hidden = false;
        } else {
          hoursErr.textContent = "";
          hoursErr.hidden = true;
        }
      } else {
        dateErr.textContent = "";
        dateErr.hidden = true;
        hoursErr.textContent = "";
        hoursErr.hidden = true;
      }

      saveBtn.disabled = !valid;
    }

    dateInput.addEventListener("input", () => validate(true));
    hoursInput.addEventListener("input", () => validate(true));

    sheet.querySelector("[data-role='save']").addEventListener("click", () => {
      const date = dateInput.value.trim();
      const hoursStr = hoursInput.value.trim();
      const industry = sheet.querySelector("#form-industry").value.trim();
      const postcode = sheet.querySelector("#form-postcode").value.trim();

      const hours = Number(hoursStr);
      if (!date || hoursStr === "" || !Number.isFinite(hours) || hours <= 0) {
        validate(true);
        return;
      }

      if (isEdit) {
        existing.date = date;
        existing.industry = industry || "其他";
        existing.postcode = postcode;
        existing.hours = hours;
        highlightId = existing.id;
        persist(); renderLogs(); renderEmptyStates();
        close();
        toast("记录已更新");
      } else {
        const log = {
          id: "log-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7),
          date: date,
          industry: industry || "其他",
          postcode: postcode,
          hours: hours,
          eligible: true
        };
        state.logs.push(log);
        highlightId = log.id;
        persist(); renderLogs(); renderEmptyStates();
        close();
        toast("已记下这一天");
      }
    });

    // 初始校验（日期已默认今天，工时为空 → 保存初始 disabled，但不显示错误提示）
    validate(false);

    // 首焦面板本身（不聚焦日期，避免系统蓝选区）；:focus-visible 保留 2px 焦点框
    const panel = sheet.querySelector(".sheet__panel");
    panel.setAttribute("tabindex", "-1");
    panel.focus();
  }

  // ==========================================================================
  // 数据管理弹层
  // ==========================================================================
  function openDataManager() {
    const { sheet, close } = openSheet(`
      <div class="sheet__backdrop" data-role="close"></div>
      <div class="sheet__panel" role="dialog" aria-modal="true" aria-label="设置与数据">
        <div class="sheet__handle"></div>
        <h2 class="sheet__title">设置与数据</h2>
        <div class="setting-row">
          <span class="setting-row__text">
            <span class="setting-row__title">节日主题配色</span>
            <span class="setting-row__desc" id="festival-desc">—</span>
          </span>
          <button class="switch" id="festival-toggle" type="button" role="switch" aria-checked="false" aria-label="节日主题配色"><span class="switch__thumb"></span></button>
        </div>
        <div class="sheet__actions sheet__actions--col">
          <button class="btn btn--primary" type="button" data-role="export">导出数据</button>
          <button class="btn btn--ghost" type="button" data-role="import">导入数据</button>
          <button class="btn btn--danger-ghost" type="button" data-role="clear">清空全部数据</button>
          <button class="btn btn--ghost" type="button" data-role="close">取消</button>
        </div>
      </div>`);

    // 设置项：节日主题配色开关（开 = 卡片随下一个节日换主题色；关 = 回到默认墨绿）
    const festSw = sheet.querySelector("#festival-toggle");
    const festDesc = sheet.querySelector("#festival-desc");
    const syncFestRow = () => {
      const on = festivalEnabled();
      festSw.setAttribute("aria-checked", String(on));
      const name = activeFestivalName || (nextHolidayInfo().cur.name || "");
      festDesc.textContent = on
        ? "已开启：随下一个节日换主题色（当前 · " + name + "）"
        : "已关闭：使用默认墨绿配色";
    };
    syncFestRow();
    festSw.addEventListener("click", () => {
      state.settings.festivalTheme = !festivalEnabled();
      persist();
      applyFestivalTheme();
      syncFestRow();
      toast(state.settings.festivalTheme ? "节日主题配色已开启" : "已关闭节日主题配色，恢复默认配色");
    });

    sheet.querySelector("[data-role='export']").addEventListener("click", () => {
      store.exportDownload(state);
      toast("数据已导出");
      close();
    });

    sheet.querySelector("[data-role='import']").addEventListener("click", () => {
      const inp = document.createElement("input");
      inp.type = "file";
      inp.accept = "application/json,.json";
      inp.onchange = () => {
        const file = inp.files && inp.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          const parsed = store.parseImport(String(reader.result || ""));
          if (parsed.ok) {
            state = parsed.state;
            persist(); refreshAll();
            close();
            toast("数据已导入");
          } else {
            toast("导入失败：" + parsed.error, true);
          }
        };
        reader.readAsText(file);
      };
      inp.click();
    });

    sheet.querySelector("[data-role='clear']").addEventListener("click", () => {
      confirmDialog(
        "清空全部数据",
        "这会删除本机上的所有记录，且无法恢复。",
        "清空", "取消", true,
        () => {
          const prev = state;
          const prevRate = loadRateCache();
          state = store.clear();
          clearRateCache();
          persist(); refreshAll();
          close();
          toast("已清空全部数据", {
            duration: 5000,
            actionText: "撤销",
            onAction: () => {
              state = prev;
              if (prevRate) saveRateCache(prevRate);
              persist(); refreshAll();
              toast("已撤销清空");
            }
          });
        }
      );
    });
  }

  // ==========================================================================
  // 通用确认弹层
  // ==========================================================================
  function confirmDialog(title, msg, okText, cancelText, danger, onOk) {
    const { sheet, close } = openSheet(`
      <div class="sheet__backdrop" data-role="close"></div>
      <div class="sheet__panel" role="dialog" aria-modal="true" aria-label="${escapeAttr(title)}">
        <div class="sheet__handle"></div>
        <h2 class="sheet__title">${escapeHtml(title)}</h2>
        <p class="sheet__msg">${escapeHtml(msg)}</p>
        <div class="sheet__actions">
          <button class="btn btn--ghost" type="button" data-role="close">${escapeHtml(cancelText)}</button>
          <button class="btn ${danger ? "btn--danger" : "btn--primary"}" type="button" data-role="ok">${escapeHtml(okText)}</button>
        </div>
      </div>`);
    sheet.querySelector("[data-role='ok']").addEventListener("click", () => { close(); onOk(); });
  }

  // ==========================================================================
  // 载入示例数据
  // ==========================================================================
  function loadSampleAction() {
    const hasData = !store.isEmpty();
    if (hasData) {
      confirmDialog(
        "载入示例数据",
        "会用示例替换当前数据，建议先导出。",
        "仍然载入", "取消", false,
        doLoadSample
      );
    } else {
      doLoadSample();
    }
  }

  function doLoadSample() {
    state = store.loadSample();
    // 示例周工时下调到 10h：让默认示例呈现「余额逐周递减」的正常曲线（约 28 周见底），
    // 而不是 store.js 默认 38h 算出的 ∞（工资覆盖开销、无递减曲线可看）。
    state.runway.weeklyHours = 10;
    persist(); refreshAll();
    toast("示例数据已载入");
  }

  // ==========================================================================
  // 空状态渲染
  // ==========================================================================
  function renderEmptyStates() {
    const departEmpty = state.costs.length === 0;
    const hourglassEmpty = state.runway.savings === 0 && state.runway.weeklyRent === 0 &&
      state.runway.weeklySpend === 0 && state.runway.hourlyRate === 0 && state.runway.weeklyHours === 0;
    const logEmpty = state.logs.length === 0;

    setEmptyHint("page-depart", departEmpty,
      "还没有成本项", "加一项，或先看看常见开销",
      [btn("add-cost-empty", "添加一项", true), btn("load-sample", "载入示例数据")]);
    // 「下一步 · 去沙漏」引导条：有成本项才显示，空状态时收起
    const nextStep = $("depart-next");
    if (nextStep) nextStep.hidden = departEmpty;
    // 沙漏页不再使用顶部虚线空状态框：空数据引导已并入结果卡（「填入数据后估算」+ 载入示例按钮）
    const oldHourglassHint = document.querySelector("#page-hourglass .empty-state");
    if (oldHourglassHint) oldHourglassHint.remove();
    setEmptyHint("page-log", logEmpty,
      "还没有工作记录", "记下第一天，进度会从这里开始",
      [btn("log-empty", "记下一天", true), btn("load-sample", "载入示例数据")]);
  }

  function btn(action, text, primary) {
    return '<button class="empty-btn' + (primary ? " empty-btn--primary" : "") +
      '" type="button" data-action="' + action + '">' + text + "</button>";
  }

  function setEmptyHint(pageId, isEmpty, title, desc, actionsHtml) {
    const page = $(pageId);
    let el = page.querySelector(".empty-state");
    if (!isEmpty) {
      if (el) el.remove();
      return;
    }
    if (!el) {
      el = document.createElement("div");
      el.className = "empty-state";
      // 出发页有节日预告条时，空状态插在它下面，节日条始终留在页面顶部
      const wrap = page.querySelector(".holiday-wrap");
      if (wrap && wrap.parentNode === page) page.insertBefore(el, wrap.nextSibling);
      else page.prepend(el);
    }
    el.innerHTML =
      '<div class="empty-state__icon">' + emptySvg() + "</div>" +
      '<h3 class="empty-state__title">' + escapeHtml(title) + "</h3>" +
      '<p class="empty-state__desc">' + escapeHtml(desc) + "</p>" +
      '<div class="empty-state__actions">' + (Array.isArray(actionsHtml) ? actionsHtml.join("") : actionsHtml) + "</div>";
  }

  function emptySvg() {
    return '<svg viewBox="0 0 48 48" width="48" height="48" fill="none" stroke="currentColor" ' +
      'stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<circle cx="24" cy="24" r="20"/>' +
      '<path d="M24 14v20M14 24h20"/>' +
      "</svg>";
  }

  // ==========================================================================
  // Toast
  // ==========================================================================
  let toastTimer = null;
  function toast(msg, opts) {
    let isError = false, duration = 3000, actionText = null, onAction = null;
    if (opts === true) {
      isError = true;
    } else if (opts && typeof opts === "object") {
      isError = !!opts.error;
      duration = opts.duration || 3000;
      actionText = opts.actionText || null;
      onAction = opts.onAction || null;
    }

    let el = document.getElementById("toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "toast";
      document.body.appendChild(el);
    }
    el.textContent = "";
    el.className = "toast" + (isError ? " toast--error" : "");
    el.setAttribute("role", isError ? "alert" : "status");

    const msgSpan = document.createElement("span");
    msgSpan.className = "toast__msg";
    msgSpan.textContent = msg;
    el.appendChild(msgSpan);

    if (actionText && typeof onAction === "function") {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "toast__action";
      btn.textContent = actionText;
      btn.addEventListener("click", () => {
        onAction();
        el.classList.remove("is-show");
      });
      el.appendChild(btn);
    }

    el.classList.add("is-show");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("is-show"), duration);
  }

  // ==========================================================================
  // 页面切换
  // ==========================================================================
  const PAGE_TITLES = {
    depart:    { title: "出发", sub: "先算清楚，再放心出发" },
    hourglass: { title: "沙漏", sub: "" },
    log:       { title: "日志", sub: "" },
    convert:   { title: "换算", sub: "" }
  };

  // 出发页页头副句：5 句轮换，每次进入出发页（含重开 App）换一句，且不与上一句重复
  const DEPART_SUBS = [
    "先算清楚，再放心出发",
    "把账算明白，出发才踏实",
    "钱带够，心不慌",
    "出发前，先摊开家底看看",
    "每一笔，都是去澳洲的底气"
  ];
  let departSubIdx = -1;
  function pickDepartSub() {
    let last = -1;
    try { last = Number(globalThis.sessionStorage.getItem("whv.v1.departSub")); } catch (e) { /* 忽略 */ }
    if (!Number.isInteger(last)) last = -1;
    let i = Math.floor(Math.random() * DEPART_SUBS.length);
    if (DEPART_SUBS.length > 1 && i === last) i = (i + 1) % DEPART_SUBS.length;
    try { globalThis.sessionStorage.setItem("whv.v1.departSub", String(i)); } catch (e) { /* 忽略 */ }
    return i;
  }

  function switchPage(name) {
    const changed = activePage !== name;
    activePage = name;
    document.querySelector(".app").dataset.page = name;

    if (changed) {
      document.querySelectorAll(".page").forEach(p => p.classList.remove("is-active"));
      const target = $("page-" + name);
      target.classList.remove("is-active");
      void target.offsetWidth; // 强制 reflow 以重启动画
      target.classList.add("is-active");
    }

    document.querySelectorAll(".nav-tab").forEach(t => {
      const isActive = t.dataset.page === name;
      t.classList.toggle("is-active", isActive);
      if (isActive) t.setAttribute("aria-current", "page");
      else t.removeAttribute("aria-current");
    });
    // 底栏选中指示块用 transform 平移到新标签位置
    const navTabs = Array.prototype.slice.call(document.querySelectorAll(".nav-tab"));
    const idx = navTabs.findIndex(t => t.dataset.page === name);
    const indicator = document.querySelector(".nav-indicator");
    if (indicator && idx >= 0) {
      indicator.style.transform = "translateX(" + (idx * 100) + "%)";
    }

    const t = PAGE_TITLES[name];
    $("header-title").textContent = t.title;
    const sub = $("header-sub");
    sub.textContent = t.sub || "";
    sub.hidden = !t.sub;

    // 出发页副句：每次进入换一句（首次打开 / 刷新 / 从别的页切回来），带一次淡入
    if (name === "depart" && (changed || departSubIdx === -1)) {
      departSubIdx = pickDepartSub();
      sub.textContent = DEPART_SUBS[departSubIdx];
      sub.hidden = false;
      bumpClass(sub, "is-swap");
    }

    // 日志页机票卡底部引言：同样是 5 句轮换，每次进入日志页换一句（带淡入）
    if (name === "log" && (changed || flightQuoteIdx === -1)) {
      flightQuoteIdx = pickFlightQuote();
      const q = $("flight-quote");
      if (q) {
        q.textContent = FLIGHT_QUOTES[flightQuoteIdx];
        bumpClass(q, "is-swap");
      }
    }

    $("fab-add").hidden = name !== "log";

    // 切回出发页：合计数字从 0 重播滚动 + 卡片扫光/脉冲，让页面有“活气”
    if (changed && name === "depart" && totalShown !== null) {
      if (totalShown > 0) rollTotal(0, totalShown); else setTotalText(0);
      bumpClass(document.querySelector("#page-depart .card--total"), "is-pulse");
      bumpClass($("total-cost"), "is-bumped");
    }

    // 沙漏页标题副句动态覆盖（空数据时提示怎么填，避免误显示「工资覆盖支出」）
    if (name === "hourglass") {
      sub.hidden = false;
      const r = state.runway;
      const empty = r.savings === 0 && r.weeklyRent === 0 && r.weeklySpend === 0 &&
        r.hourlyRate === 0 && r.weeklyHours === 0;
      const res = calc.runwayWeeks(r);
      sub.textContent = empty
        ? "填入积蓄、房租和时薪就能估算"
        : (res.weeks === Infinity ? "按现在的开销，工资覆盖支出" : "按现在的开销，还能撑");
    }
  }

  // ==========================================================================
  // 持久化 + 全量刷新
  // ==========================================================================
  function persist() {
    store.save(state);
  }

  function refreshAll() {
    renderHolidayCard();
    renderCosts(); updateDepartTotals();
    renderHourglass();
    renderLogs();
    renderConvert();
    renderEmptyStates();
    switchPage(activePage);
  }

  // ==========================================================================
  // 工具：转义
  // ==========================================================================
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
  }
  function escapeAttr(s) {
    return escapeHtml(s);
  }

  // ==========================================================================
  // 初始化
  // ==========================================================================
  document.addEventListener("DOMContentLoaded", () => {
    if (!calc || !store) {
      console.error("WHV_CALC / WHV_STORE 未加载");
      return;
    }
    state = store.load();
    bindEvents();
    refreshAll();
  });
})();
