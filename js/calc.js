// WHV 生存计算器 · 纯函数计算模块（totalCost/runwayWeeks/eligibleDays/hoursToTarget/toCny）。
// 均为纯函数：只依赖入参，不读写 DOM、localStorage 或全局状态，不产生副作用。
// 金额精度：人民币与澳元四舍五入到 2 位；周数向上取整；工时保留 1 位小数。
// 边界：空值/0/负数/超大数均给出确定性输出，不抛异常，不出现 NaN / Infinity（除 spec 明确约定的 Infinity 哨兵外）。

(function (global) {
  "use strict";

  // —— 内部工具：数值规范化 ——
  // 将任意输入规范为「安全的非负有限数」；空值/非数字/负数一律归 0，Infinity/NaN 归 0。
  function toNonNeg(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return 0;
    return n;
  }

  // 四舍五入到指定位数（默认 2 位），返回有限数（避免 -0 与精度抖动）。
  function round(value, digits) {
    const d = digits == null ? 2 : digits;
    const f = Math.pow(10, d);
    let r = Math.round((Number(value) + Number.EPSILON) * f) / f;
    if (Object.is(r, -0)) r = 0;
    return r;
  }

  // 3.1 总成本：所有 checked === true 项 amount 之和，人民币元，2 位小数。
  function totalCost(costs) {
    if (!Array.isArray(costs)) return 0;
    let sum = 0;
    for (let i = 0; i < costs.length; i++) {
      const it = costs[i];
      if (it && it.checked === true) {
        sum += toNonNeg(it.amount);
      }
    }
    return round(sum, 2);
  }

  // 3.2 沙漏：还能支撑周数、逐周余额、盈亏平衡工时。
  function runwayWeeks(runway) {
    const src = (runway && typeof runway === "object") ? runway : {};

    const savings     = toNonNeg(src.savings);
    const weeklyRent  = toNonNeg(src.weeklyRent);
    const weeklySpend = toNonNeg(src.weeklySpend);
    const hourlyRate  = toNonNeg(src.hourlyRate);
    const weeklyHours = toNonNeg(src.weeklyHours);

    const weeklyExpense = weeklyRent + weeklySpend;
    const weeklyIncome  = hourlyRate * weeklyHours;
    const netChange     = weeklyIncome - weeklyExpense; // 净周变动

    // breakEvenHours：使周收入 = 周开销所需工时 = (rent + spend) / hourlyRate，1 位小数；
    // hourlyRate <= 0 时无法平衡 → Infinity（spec 约定哨兵）。
    let breakEvenHours;
    if (hourlyRate <= 0) {
      breakEvenHours = Infinity;
    } else {
      breakEvenHours = round(weeklyExpense / hourlyRate, 1);
    }

    // 净变动 ≥ 0 → 永不耗尽。
    if (netChange >= 0) {
      return { weeks: Infinity, balanceByWeek: [], breakEvenHours: breakEvenHours };
    }

    // 净变动 < 0：weeks = ceil(savings / |净变动|)；savings = 0 时 weeks = 0。
    const burnPerWeek = Math.abs(netChange);
    let weeks;
    if (savings <= 0) {
      weeks = 0;
    } else {
      weeks = Math.ceil(savings / burnPerWeek);
    }

    // 逐周余额：第 i 周结束后的余额，2 位小数；余额不出现负值（见底即 0）。
    // 超大 savings 会让 weeks 极大，为避免构建超长数组导致内存崩溃，逐周明细最多记录 52 周。
    const balanceByWeek = [];
    const detailWeeks = weeks > 52 ? 52 : weeks;
    let balance = savings;
    for (let i = 1; i <= detailWeeks; i++) {
      balance = balance - burnPerWeek;
      if (balance < 0) balance = 0;
      balanceByWeek.push(round(balance, 2));
    }

    return { weeks: weeks, balanceByWeek: balanceByWeek, breakEvenHours: breakEvenHours };
  }

  // 3.3 二签累计天数：eligible === true 的条目数（计天数，非工时）。
  function eligibleDays(logs) {
    if (!Array.isArray(logs)) return 0;
    let count = 0;
    for (let i = 0; i < logs.length; i++) {
      if (logs[i] && logs[i].eligible === true) count++;
    }
    return count;
  }

  // 3.4 距目标天数：max(targetDays − accumulatedDays, 0)，整数；负入参取 0。
  function hoursToTarget(targetDays, accumulatedDays) {
    const t = toNonNeg(targetDays);
    const a = toNonNeg(accumulatedDays);
    const diff = t - a;
    return diff > 0 ? Math.floor(diff) : 0;
  }

  // 3.5 澳元转人民币：amountAUD * rate，2 位小数；rate <= 0 返回 0。
  function toCny(amountAUD, rate) {
    const amt = toNonNeg(amountAUD);
    const r = Number(rate);
    if (!Number.isFinite(r) || r <= 0) return 0;
    return round(amt * r, 2);
  }

  // 导出：浏览器挂到 window.WHV_CALC；Node 下 module.exports（供命令行跑断言）。
  const api = {
    totalCost: totalCost,
    runwayWeeks: runwayWeeks,
    eligibleDays: eligibleDays,
    hoursToTarget: hoursToTarget,
    toCny: toCny
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
  if (typeof global !== "undefined") {
    global.WHV_CALC = api;
  }
})(typeof window !== "undefined" ? window : this);
