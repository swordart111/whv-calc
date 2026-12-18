// WHV 生存计算器 · 测试用例（10 条，手算验算）
// 每条用例结构：{ name, inputs, expected }
// 纯函数源码在 js/calc.js，本文件不依赖实现，只声明输入与期望值。
// 由 tests.html 加载并逐条断言（实现阶段接入）。

// 供测试断言使用的纯函数签名（实现阶段由 calc.js 提供，此处仅记录契约）：
//   totalCost(costs) -> number            // 人民币元，2 位小数
//   runwayWeeks(runway) -> { weeks, balanceByWeek, breakEvenHours }
//   eligibleDays(logs) -> number          // 天数
//   hoursToTarget(targetDays, accumulatedDays) -> number
//   toCny(amountAUD, rate) -> number      // 人民币元，2 位小数

const TEST_CASES = [
  {
    // 1. 普通场景：两项勾选、一项未勾选
    name: "totalCost 普通场景（部分勾选）",
    inputs: {
      costs: [
        { id: "visa",  amount: 2500, checked: true  },
        { id: "ielts", amount: 2170, checked: false },
        { id: "flight", amount: 3800, checked: true  }
      ]
    },
    expected: { totalCost: 6300 } // 2500 + 3800 = 6300
  },
  {
    // 2. 零开销：全部未勾选
    name: "totalCost 零开销（全未勾选）",
    inputs: { costs: [ { amount: 100, checked: false } ] },
    expected: { totalCost: 0 }
  },
  {
    // 3. 普通耗尽：积蓄 6000，周支出 550，周收入 380*… 用纯支出场景
    name: "runwayWeeks 普通耗尽（无收入）",
    inputs: {
      runway: { savings: 6000, weeklyRent: 220, weeklySpend: 350,
                hourlyRate: 0, weeklyHours: 38 }
    },
    // 净变动 = 0*38 − (220+350) = −570；weeks = ceil(6000/570) = ceil(10.526…) = 11
    expected: { weeks: 11, breakEvenHours: Infinity }
  },
  {
    // 4. 工资大于开销：收入 28*38=1064 > 支出 570，永不耗尽
    name: "runwayWeeks 工资大于开销（永不耗尽）",
    inputs: {
      runway: { savings: 6000, weeklyRent: 220, weeklySpend: 350,
                hourlyRate: 28, weeklyHours: 38 }
    },
    expected: { weeks: Infinity, balanceByWeek: [], breakEvenHours: 20.4 }
    // breakEvenHours = (220+350)/28 = 570/28 = 20.357… → 20.4（1 位小数）
  },
  {
    // 5. 刚好见底：积蓄 1140，净变动 −570，weeks = 1140/570 = 2（整除）
    name: "runwayWeeks 刚好见底（整除）",
    inputs: {
      runway: { savings: 1140, weeklyRent: 220, weeklySpend: 350,
                hourlyRate: 0, weeklyHours: 38 }
    },
    expected: { weeks: 2 } // 净变动 = −570，1140/570 = 2，余额第 2 周后恰为 0
  },
  {
    // 6. 零积蓄：savings=0，净变动为负 → weeks=0
    name: "runwayWeeks 零积蓄",
    inputs: {
      runway: { savings: 0, weeklyRent: 220, weeklySpend: 350,
                hourlyRate: 0, weeklyHours: 38 }
    },
    expected: { weeks: 0 }
  },
  {
    // 7. 二签天数累计：3 条合格 + 1 条不合格
    name: "eligibleDays 二签天数累计",
    inputs: {
      logs: [
        { date: "2026-12-18", eligible: true  },
        { date: "2026-12-17", eligible: true  },
        { date: "2026-12-16", eligible: false },
        { date: "2026-12-15", eligible: true  }
      ]
    },
    expected: { eligibleDays: 3 }
  },
  {
    // 8. hoursToTarget：目标 120，已攒 32 → 差 88
    name: "hoursToTarget 距目标天数",
    inputs: { targetDays: 120, accumulatedDays: 32 },
    expected: { hoursToTarget: 88 }
  },
  {
    // 9. hoursToTarget 达标/超额：已攒 120 ≥ 120 → 0
    name: "hoursToTarget 已达标",
    inputs: { targetDays: 120, accumulatedDays: 120 },
    expected: { hoursToTarget: 0 }
  },
  {
    // 10. 汇率换算：A$28 × 4.72 = 132.16
    name: "toCny 汇率换算",
    inputs: { amountAUD: 28, rate: 4.72 },
    expected: { toCny: 132.16 } // 28 × 4.72 = 132.16
  }
];

// 供 tests.html 使用；实现阶段亦可在 Node 下 require 以跑断言。
if (typeof module !== "undefined" && module.exports) {
  module.exports = { TEST_CASES };
}
