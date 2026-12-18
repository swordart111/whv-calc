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

  // 汇率取值：settings.exchangeRateOverride 优先，其次 data/rate.js 的 WHV_RATE，
  // 最后回退到 data/config.js 的 WHV_CONFIG.RATE_FALLBACK（内联兜底）。
  function currentRate(state) {
    const ov = state && state.settings && state.settings.exchangeRateOverride;
    if (ov != null && Number.isFinite(Number(ov)) && Number(ov) > 0) return Number(ov);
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
    const x = Math.round((Number(n) + Number.EPSILON) * 100) / 100;
    return x.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function fmtInt(n) {
    return Math.round(Number(n)).toLocaleString("zh-CN");
  }
  function fmtCompact(n) {
    // 超大金额紧凑格式「1.86 万」
    const x = Number(n);
    if (x >= 100000000) return (x / 100000000).toFixed(2) + " 亿";
    if (x >= 10000) return (x / 10000).toFixed(2) + " 万";
    return fmtMoney(x);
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

  // ==========================================================================
  // 出发页
  // ==========================================================================
  function renderCosts() {
    const list = $("cost-list");
    const count = state.costs.length;
    const hint = list.closest(".card").querySelector(".card__hint--right");
    if (hint) hint.textContent = count + " 项";

    if (count === 0) {
      list.innerHTML = "";
      return;
    }
    list.innerHTML = state.costs.map(c => {
      const checked = c.checked ? "is-checked" : "";
      const unchecked = c.checked ? "" : " is-unchecked";
      return `
        <li class="list-item${unchecked}" data-id="${escapeAttr(c.id)}">
          <button class="checkbox-tap" type="button" data-role="toggle"
            aria-label="${c.checked ? "取消勾选" : "勾选"}${escapeAttr(c.label)}" aria-pressed="${c.checked}">
            <span class="checkbox ${checked}"></span>
          </button>
          <div class="list-item__body">
            <div class="list-item__name">${escapeHtml(c.label)}</div>
            <button class="amount-tap" type="button" data-role="edit-amount"
              aria-label="编辑${escapeAttr(c.label)}金额">
              <span class="list-item__amount"><span class="cur">¥</span>${fmtMoney(c.amount)}</span>
            </button>
          </div>
        </li>`;
    }).join("");
  }

  function updateDepartTotals() {
    const total = calc.totalCost(state.costs);
    $("total-cost").innerHTML = '<span class="cur">¥</span>' + fmtCompact(total);

    const note = $("total-note");
    if (total <= 0) {
      note.textContent = "勾选项目后计算";
    } else {
      const monthly = factoryMonthly(state);
      if (monthly > 0) {
        const months = total / monthly;
        note.textContent = "≈ 国内工厂打工 " + fmtMonths(months) + " 个月";
      } else {
        note.textContent = "≈ 国内工厂打工 — 个月";
      }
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

  function renderHourglass() {
    const r = state.runway;
    $("slider-savings").value = r.savings;
    $("slider-rent").value = r.weeklyRent;
    $("slider-rate").value = r.hourlyRate;

    $("val-savings").innerHTML = '<span class="cur">A$</span>' + fmtInt(r.savings);
    $("val-rent").innerHTML = '<span class="cur">A$</span>' + fmtInt(r.weeklyRent);
    $("val-rate").innerHTML = '<span class="cur">A$</span>' + r.hourlyRate.toFixed(1);

    const res = calc.runwayWeeks(r);
    const weeks = res.weeks;
    const st = runwayStatusLabel(weeks);

    // 空状态：所有沙漏字段为 0 时，不显示「∞周/宽松」，改为引导占位
    const isEmpty = r.savings === 0 && r.weeklyRent === 0 && r.weeklySpend === 0 &&
      r.hourlyRate === 0 && r.weeklyHours === 0;

    // 大数字
    const weeksEl = $("hourglass-weeks");
    if (isEmpty) {
      weeksEl.innerHTML = "<span class=\"unit\">填入数据后估算</span>";
    } else if (weeks === Infinity) {
      weeksEl.innerHTML = "∞<span class=\"unit\">周</span>";
    } else {
      weeksEl.innerHTML = fmtInt(weeks) + '<span class="unit">周</span>';
    }

    // 状态徽标：safe/warning/danger 三档（空状态无徽标）
    const badge = $("hourglass-badge");
    if (isEmpty) {
      badge.textContent = "待填";
      badge.className = "badge badge--warning";
    } else {
      badge.textContent = st.badge;
      badge.className = "badge badge--" +
        (weeks === Infinity ? "safe" : (weeks >= 26 ? "safe" : (weeks >= 12 ? "warning" : "danger")));
    }

    // 状态文字同时体现在副标题（不只靠颜色）
    const sub = $("header-sub");
    if (activePage === "hourglass") {
      sub.textContent = isEmpty
        ? "填入积蓄、房租和时薪就能估算"
        : (weeks === Infinity
          ? "按现在的开销，工资覆盖支出"
          : "按现在的开销，还能撑（" + st.label + "）");
    }

    renderChart(res, weeks, isEmpty);
  }

  function renderChart(res, weeks, isEmpty) {
    const svg = $("chart-balance");
    const barsGroup = svg.querySelector(".chart-bars");
    const gridLine = svg.querySelector("line");

    // 更新 aria-label
    if (isEmpty) {
      svg.setAttribute("aria-label", "余额变化，填入数据后估算");
    } else if (weeks === Infinity) {
      svg.setAttribute("aria-label", "余额不变，工资覆盖开销");
    } else {
      svg.setAttribute("aria-label", "余额逐周递减，第 " + weeks + " 周见底");
    }

    // 见底标注（index.html 中 x≈300 的 <text>，无 class，按 x 坐标定位）
    let bottomLabel = svg.querySelector(".chart-bottom-label");
    if (!bottomLabel) {
      const texts = svg.querySelectorAll("text");
      for (const t of texts) {
        if (Number(t.getAttribute("x")) >= 280) { bottomLabel = t; break; }
      }
    }
    if (bottomLabel) {
      bottomLabel.textContent = isEmpty ? "" : (weeks === Infinity ? "余额不变" : (weeks + "周 见底"));
    }

    // 柱状图：最多 12 根，展示相对比例
    const data = res.balanceByWeek;
    if (!barsGroup) return;
    barsGroup.innerHTML = "";
    const plotX0 = 48, plotX1 = 336, plotY0 = 20, plotY1 = 118;
    const plotW = plotX1 - plotX0;
    const plotH = plotY1 - plotY0;

    if (isEmpty) {
      // 空状态：不画示意柱
    } else if (data.length === 0) {
      // 空或永不耗尽：给一根满高示意柱表示余额不变
      const rect = svgEl("rect", {
        x: plotX0 + 8, y: plotY0, width: 28, height: plotH, rx: 4,
        fill: "var(--color-primary)"
      });
      barsGroup.appendChild(rect);
    } else {
      const maxBalance = Math.max.apply(null, data);
      const n = Math.min(data.length, 12);
      const step = plotW / Math.max(n, 1);
      for (let i = 0; i < n; i++) {
        const h = maxBalance > 0 ? (data[i] / maxBalance) * plotH : 0;
        const x = plotX0 + i * step + (step - 28) / 2;
        const y = plotY1 - h;
        const rect = svgEl("rect", {
          x: x.toFixed(1), y: y.toFixed(1), width: 28, height: Math.max(h, 2).toFixed(1), rx: 4,
          fill: "var(--color-primary)"
        });
        barsGroup.appendChild(rect);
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
    $("log-count").textContent = "共 " + days + " 天";

    if (state.logs.length === 0) {
      list.innerHTML = "";
    } else {
      // 按日期倒序
      const sorted = state.logs.slice().sort((a, b) => (a.date < b.date ? 1 : -1));
      list.innerHTML = sorted.map(l => `
        <li class="log-item" data-id="${escapeAttr(l.id)}">
          <div class="log-item__body">
            <div class="log-item__meta">${fmtDateCN(l.date)} · <span class="industry">${escapeHtml(l.industry)}</span></div>
            <div class="log-item__sub">邮编 ${escapeHtml(l.postcode)}</div>
          </div>
          <span class="log-item__hours">${l.hours.toFixed(1)}h</span>
          <button class="log-item__delete" type="button" data-role="delete-log"
            aria-label="删除${escapeAttr(l.industry || l.date)}记录">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
              stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
              <path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6 7l1 13h10l1-13M10 11v5M14 11v5"/>
            </svg>
          </button>
        </li>`).join("");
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
    $("rate-updated").textContent = "更新于 " + rateDateText();

    // 时薪输入默认取沙漏时薪；用户手动编辑后（dataset.edited）不再自动覆盖
    const input = $("input-aud-rate");
    if (input.dataset.edited !== "1") {
      input.value = state.runway.hourlyRate ? state.runway.hourlyRate.toFixed(2) : "";
    }
    updateConvertResult();
  }

  function rateDateText() {
    // 优先取 rate.js 的 updatedAt（ISO 日期，如 2026-12-19）
    const updated = globalThis.WHV_RATE && globalThis.WHV_RATE.updatedAt;
    if (updated && updated !== "待核对" && updated !== "内置默认") {
      const m = String(updated).match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
      if (m) return Number(m[2]) + " 月 " + Number(m[3]) + " 日";
      return String(updated);
    }
    const fb = globalThis.WHV_CONFIG && globalThis.WHV_CONFIG.RATE_FALLBACK;
    if (fb && fb.updatedAt && fb.updatedAt !== "内置默认") {
      const m = String(fb.updatedAt).match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
      if (m) return Number(m[2]) + " 月 " + Number(m[3]) + " 日";
      return String(fb.updatedAt);
    }
    const d = new Date();
    return (d.getMonth() + 1) + " 月 " + d.getDate() + " 日";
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

    // 沙漏页：滑块
    $("slider-savings").addEventListener("input", (e) => {
      state.runway.savings = Number(e.target.value);
      persist(); renderHourglass();
    });
    $("slider-rent").addEventListener("input", (e) => {
      state.runway.weeklyRent = Number(e.target.value);
      persist(); renderHourglass();
    });
    $("slider-rate").addEventListener("input", (e) => {
      state.runway.hourlyRate = Number(e.target.value);
      persist(); renderHourglass();
    });

    // 日志页：删除 + FAB 新增
    $("log-list").addEventListener("click", (e) => {
      const del = e.target.closest("[data-role='delete-log']");
      if (!del) return;
      const li = del.closest(".log-item");
      if (li) deleteLog(li.dataset.id);
    });
    $("fab-add").addEventListener("click", openLogForm);

    // 换算页：时薪输入 + 齿轮
    $("input-aud-rate").addEventListener("input", () => {
      $("input-aud-rate").dataset.edited = "1";
      updateConvertResult();
    });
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
    const label = window.prompt("名称（如：接机）", "");
    if (label === null) return;
    const name = (label || "").trim() || "新项目";
    const amountStr = window.prompt("金额（人民币元）", "0");
    if (amountStr === null) return;
    const amount = Math.max(0, Number(amountStr) || 0);
    const c = {
      id: "cost-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7),
      label: name,
      amount: amount,
      checked: true,
      note: ""
    };
    state.costs.push(c);
    persist(); renderCosts(); updateDepartTotals();
    toast("已添加「" + name + "」");
  }

  function editCostAmount(id) {
    const c = state.costs.find(x => x.id === id);
    if (!c) return;
    const v = window.prompt("修改「" + c.label + "」金额（人民币元）", String(c.amount));
    if (v === null) return;
    const amount = Math.max(0, Number(v) || 0);
    c.amount = amount;
    persist(); renderCosts(); updateDepartTotals();
    toast("金额已保存");
  }

  function deleteLog(id) {
    const before = state.logs.length;
    state.logs = state.logs.filter(l => l.id !== id);
    if (state.logs.length !== before) {
      persist(); renderLogs();
      toast("已删除这条记录");
    }
  }

  // ==========================================================================
  // 日志新增表单（底部弹层）
  // ==========================================================================
  function openLogForm() {
    const today = new Date();
    const iso = today.getFullYear() + "-" +
      String(today.getMonth() + 1).padStart(2, "0") + "-" +
      String(today.getDate()).padStart(2, "0");

    const sheet = document.createElement("div");
    sheet.className = "sheet";
    sheet.innerHTML = `
      <div class="sheet__backdrop" data-role="close"></div>
      <div class="sheet__panel" role="dialog" aria-modal="true" aria-label="新增工作记录">
        <div class="sheet__handle"></div>
        <h2 class="sheet__title">新增工作记录</h2>
        <div class="field">
          <label class="field__label" for="form-date">日期</label>
          <div class="input-group"><input id="form-date" type="date" value="${iso}"></div>
        </div>
        <div class="field">
          <label class="field__label" for="form-industry">行业</label>
          <div class="input-group"><input id="form-industry" type="text" placeholder="如：农业"></div>
        </div>
        <div class="field">
          <label class="field__label" for="form-postcode">邮编</label>
          <div class="input-group"><input id="form-postcode" type="text" inputmode="numeric" placeholder="如：2470"></div>
        </div>
        <div class="field">
          <label class="field__label" for="form-hours">工时（小时）</label>
          <div class="input-group"><input id="form-hours" type="text" inputmode="decimal" placeholder="如：8"></div>
        </div>
        <div class="sheet__actions">
          <button class="btn btn--ghost" type="button" data-role="close">取消</button>
          <button class="btn btn--primary" type="button" data-role="save">保存</button>
        </div>
      </div>`;

    document.body.appendChild(sheet);

    const close = () => sheet.remove();
    sheet.querySelectorAll("[data-role='close']").forEach(el => el.addEventListener("click", close));
    sheet.querySelector(".sheet__backdrop").addEventListener("click", close);

    sheet.querySelector("[data-role='save']").addEventListener("click", () => {
      const date = sheet.querySelector("#form-date").value.trim();
      const hoursStr = sheet.querySelector("#form-hours").value.trim();
      const industry = sheet.querySelector("#form-industry").value.trim();
      const postcode = sheet.querySelector("#form-postcode").value.trim();

      if (!date) { toast("请填写日期", true); return; }
      if (hoursStr === "" || Number(hoursStr) <= 0) { toast("请填写工时", true); return; }

      const hours = Number(hoursStr);
      const log = {
        id: "log-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7),
        date: date,
        industry: industry || "其他",
        postcode: postcode,
        hours: hours,
        eligible: true
      };
      state.logs.push(log);
      persist(); renderLogs();
      close();
      toast("已记下这一天");
    });

    // 聚焦日期
    setTimeout(() => sheet.querySelector("#form-date").focus(), 50);
  }

  // ==========================================================================
  // 数据管理弹层
  // ==========================================================================
  function openDataManager() {
    const sheet = document.createElement("div");
    sheet.className = "sheet";
    sheet.innerHTML = `
      <div class="sheet__backdrop" data-role="close"></div>
      <div class="sheet__panel" role="dialog" aria-modal="true" aria-label="数据管理">
        <div class="sheet__handle"></div>
        <h2 class="sheet__title">数据管理</h2>
        <div class="sheet__actions sheet__actions--col">
          <button class="btn btn--primary" type="button" data-role="export">导出数据</button>
          <button class="btn btn--ghost" type="button" data-role="import">导入数据</button>
          <button class="btn btn--danger" type="button" data-role="clear">清空全部数据</button>
          <button class="btn btn--ghost" type="button" data-role="close">取消</button>
        </div>
      </div>`;

    document.body.appendChild(sheet);
    const close = () => sheet.remove();
    sheet.querySelectorAll("[data-role='close']").forEach(el => el.addEventListener("click", close));
    sheet.querySelector(".sheet__backdrop").addEventListener("click", close);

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
          state = store.clear();
          persist(); refreshAll();
          close();
          toast("已清空全部数据");
        }
      );
    });
  }

  // ==========================================================================
  // 通用确认弹层
  // ==========================================================================
  function confirmDialog(title, msg, okText, cancelText, danger, onOk) {
    const sheet = document.createElement("div");
    sheet.className = "sheet";
    sheet.innerHTML = `
      <div class="sheet__backdrop" data-role="close"></div>
      <div class="sheet__panel" role="dialog" aria-modal="true" aria-label="${escapeAttr(title)}">
        <div class="sheet__handle"></div>
        <h2 class="sheet__title">${escapeHtml(title)}</h2>
        <p class="sheet__msg">${escapeHtml(msg)}</p>
        <div class="sheet__actions">
          <button class="btn btn--ghost" type="button" data-role="close">${escapeHtml(cancelText)}</button>
          <button class="btn ${danger ? "btn--danger" : "btn--primary"}" type="button" data-role="ok">${escapeHtml(okText)}</button>
        </div>
      </div>`;
    document.body.appendChild(sheet);
    const close = () => sheet.remove();
    sheet.querySelectorAll("[data-role='close']").forEach(el => el.addEventListener("click", close));
    sheet.querySelector(".sheet__backdrop").addEventListener("click", close);
    sheet.querySelector("[data-role='ok']").addEventListener("click", () => { onOk(); });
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
      [btn("add-cost-empty", "添加一项"), btn("load-sample", "载入示例数据")]);
    setEmptyHint("page-hourglass", hourglassEmpty,
      "还没有可用数据", "填入积蓄、房租和时薪就能估算",
      [btn("load-sample", "载入示例数据")]);
    setEmptyHint("page-log", logEmpty,
      "还没有工作记录", "记下第一天，进度会从这里开始",
      [btn("log-empty", "记下一天"), btn("load-sample", "载入示例数据")]);
  }

  function btn(action, text) {
    return '<button class="empty-btn" type="button" data-action="' + action + '">' + text + "</button>";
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
      page.prepend(el);
    }
    el.innerHTML =
      '<div class="empty-state__icon">' + emptySvg() + "</div>" +
      '<h3 class="empty-state__title">' + escapeHtml(title) + "</h3>" +
      '<p class="empty-state__desc">' + escapeHtml(desc) + "</p>" +
      '<div class="empty-state__actions">' + actionsHtml + "</div>";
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
  function toast(msg, isError) {
    let el = document.getElementById("toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "toast";
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.className = "toast" + (isError ? " toast--error" : "");
    el.setAttribute("role", isError ? "alert" : "status");
    el.classList.add("is-show");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("is-show"), 3000);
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

  function switchPage(name) {
    activePage = name;
    document.querySelector(".app").dataset.page = name;
    document.querySelectorAll(".page").forEach(p => p.classList.remove("is-active"));
    $("page-" + name).classList.add("is-active");
    document.querySelectorAll(".nav-tab").forEach(t => {
      const isActive = t.dataset.page === name;
      t.classList.toggle("is-active", isActive);
      if (isActive) t.setAttribute("aria-current", "page");
      else t.removeAttribute("aria-current");
    });

    const t = PAGE_TITLES[name];
    $("header-title").textContent = t.title;
    const sub = $("header-sub");
    sub.textContent = t.sub || "";
    sub.hidden = !t.sub;

    $("fab-add").hidden = name !== "log";
    $("gear-btn").hidden = name !== "convert";

    // 沙漏页标题副句动态覆盖
    if (name === "hourglass") {
      sub.hidden = false;
      const res = calc.runwayWeeks(state.runway);
      sub.textContent = res.weeks === Infinity
        ? "按现在的开销，工资覆盖支出"
        : "按现在的开销，还能撑（" + runwayStatusLabel(res.weeks).label + "）";
    }
  }

  // ==========================================================================
  // 持久化 + 全量刷新
  // ==========================================================================
  function persist() {
    store.save(state);
  }

  function refreshAll() {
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
