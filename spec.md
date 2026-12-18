# WHV 生存计算器 · 规格说明（spec）

> 阶段：规格与骨架（本文件只定义接口、状态、边界与验收落点，不含实现代码）
> 平台：手机端、纯原生 HTML + CSS + JavaScript，无框架、无构建、无 CDN、无网络依赖。
> 运行方式：双击 `index.html` 直接离线运行。

---

## 1. 目录结构

```
whv-calc/
├── index.html            # 单页入口：四标签骨架（出发 / 沙漏 / 日志 / 换算）
├── styles.css            # 全部样式（含颜色/字体/间距 tokens，见 design.md）
├── js/
│   ├── calc.js           # 纯函数计算模块（totalCost / runwayWeeks / eligibleDays / hoursToTarget / toCny）
│   ├── store.js          # localStorage 读写、状态初始化、导出/导入/清空
│   └── ui.js             # DOM 渲染、事件绑定、标签切换、弹层与 toast
├── tests.html            # 测试运行页（双击打开，加载 tests/cases.js 并输出断言结果）
├── tests/
│   └── cases.js          # 10 条手算用例（inputs + expected）
├── data/
│   ├── config.js         # 可配置常量（二签天数、邮编清单、签证费、示例数据等，占位待核对）
│   └── rate.js           # 汇率初始值（window.WHV_RATE，<script src> 引入，file:// 与线上皆可读）
├── manifest.webmanifest  # PWA 清单（离线安装，仅 https://localhost 生效）
├── sw.js                 # Service Worker（离线缓存全部本地资源，仅 https://localhost 生效）
└── README.md             # 使用与开发说明
```

> 约定：汇率数据文件为 **`data/rate.js`**，内容为一行
> `window.WHV_RATE = { audCny: 4.72, updatedAt: "待核对", source: "内置默认" };`
> 用 `<script src>` 引入，`file://` 双击与线上部署均无需 `fetch`，可直接读取。
> GitHub Actions 定时刷新时只需重新生成这个 js 文件，无需改动读取逻辑。

> PWA/SW 分工：`sw.js` 与 `manifest.webmanifest` 仅在 `https://`（含 localhost）下生效，`file://` 双击时 Service Worker 不注册。因此**本地双击验收标准 = 四页功能 + 本地存储 + 内置汇率**全部正常；PWA 离线安装放到部署 GitHub Pages 之后到手机实测，不在 `file://` 下反复折腾 SW。

---

## 2. 全局状态结构

- 存储键名：**`whv.v1.state`**（localStorage，字符串化 JSON）
- 状态对象顶层字段：`costs`、`runway`、`logs`、`settings`

```js
// 状态示例（结构示意，非实现代码）
{
  costs: [
    // 每项成本：id 唯一；checked 决定是否计入合计；amount 单位为人民币元
    { id: "visa",   label: "签证费",   amount: 2500, checked: true,  note: "" },
    { id: "ielts",  label: "雅思",     amount: 2170, checked: false, note: "" }
    // 可自定义新增条目，id 生成规则由 store.js 实现阶段确定
  ],
  runway: {
    savings: 6000,   // 积蓄，澳元 AUD
    weeklyRent: 220, // 周房租，澳元 AUD
    weeklySpend: 350,// 周开销（房租之外），澳元 AUD
    hourlyRate: 28,  // 时薪，澳元 AUD
    weeklyHours: 38  // 周工时，小时
  },
  logs: [
    // 每条工作日志；eligible 表示该日是否符合二签累计（由 eligibleDays 判定）
    { id: "...", date: "2026-12-18", industry: "农业", postcode: "2470", hours: 8, eligible: true }
  ],
  settings: {
    domesticHourlyRate: 25, // 国内工厂时薪，人民币元/小时（用于「出发」月数换算与「换算」对比）
    exchangeRateOverride: null, // 汇率覆盖值，null 表示用默认；数值表示 1 澳元兑人民币
    sampleDataLoaded: false   // 是否已载入示例数据标记
  }
}
```

### 2.1 单位约定（全局统一）

| 字段 | 币种 | 单位 |
|---|---|---|
| `costs[].amount` | 人民币（¥） | 元 |
| `runway.savings` / `weeklyRent` / `weeklySpend` / `hourlyRate` | 澳元（A$） | 元 / 元每小时 |
| `runway.weeklyHours` | — | 小时 |
| `settings.domesticHourlyRate` | 人民币（¥） | 元/小时 |
| `settings.exchangeRateOverride` | 汇率 | 1 澳元兑人民币 |

---

## 3. 五个纯函数（js/calc.js）

> 均为纯函数：只依赖入参，不读写 DOM、localStorage 或全局状态，不产生副作用。
> 金额精度：人民币与澳元金额一律四舍五入到 **2 位小数**；周数向上取整到整数；工时保留 **1 位小数**（展示层），计算层保留足够精度。

### 3.1 `totalCost(costs) → number`

- 入参：`costs` 为成本项数组（结构同上），每项含 `amount`（人民币元）与 `checked`（布尔）。
- 返回：所有 `checked === true` 项 `amount` 之和，人民币元，四舍五入到 2 位。
- 边界：空数组或全未勾选 → 返回 `0`。

### 3.2 `runwayWeeks(runway) → { weeks, balanceByWeek, breakEvenHours }`

- 入参：`runway` 对象，含 `savings`、`weeklyRent`、`weeklySpend`、`hourlyRate`、`weeklyHours`（单位见 2.1）。
- 计算：净周变动 = 周收入 − 周支出 = `hourlyRate * weeklyHours − (weeklyRent + weeklySpend)`。
  - 若净变动 ≥ 0（工资 ≥ 开销）→ 余额永不耗尽，`weeks` 返回约定极大值 `Infinity`。
  - 否则 `weeks = ceil(savings / |净变动|)`。
- 返回：
  - `weeks`：还能支撑的周数，向上取整为整数；永不耗尽时为 `Infinity`。
  - `balanceByWeek`：数组，第 i 项为第 i 周结束后的余额（澳元，2 位小数），从第 1 周到 `weeks` 周（永不耗尽时为 `[]`）。
  - `breakEvenHours`：使周收入 = 周开销所需周工时 = `(weeklyRent + weeklySpend) / hourlyRate`，保留 1 位小数；`hourlyRate <= 0` 时返回 `Infinity`（表示无法平衡）。

### 3.3 `eligibleDays(logs) → number`

- 入参：`logs` 数组，每项含 `eligible`（布尔）。
- 返回：`eligible === true` 的条目天数合计（计**天数**，非工时；同日多条是否去重由实现阶段按 design.md「合计口径保持一致」确定，本函数只做累加）。
- 边界：空数组 → `0`。

### 3.4 `hoursToTarget(targetDays, accumulatedDays) → number`

- 入参：`targetDays` 目标二签天数（来自 config，占位待核对）、`accumulatedDays` 已累计天数（通常由 `eligibleDays` 得到）。
- 返回：距离目标还差的天数 = `max(targetDays − accumulatedDays, 0)`，整数。
- 边界：`accumulatedDays >= targetDays` → `0`。

### 3.5 `toCny(amountAUD, rate) → number`

- 入参：`amountAUD` 澳元金额、`rate` 汇率（1 澳元兑人民币）。
- 返回：`amountAUD * rate`，人民币元，四舍五入到 2 位。
- 边界：`rate <= 0` → 返回 `0`（避免负值或 `NaN`，实现阶段可另定义哨兵，此处约定返回 0）。

---

## 4. 输入校验与边界规则

> 所有数值输入在进入纯函数前由 store/ui 层规范化；纯函数对非法输入给出确定性输出，不抛异常导致界面崩溃。

| 场景 | 处理 |
|---|---|
| 空值（空串 / `undefined` / `null`） | 视作未填写：成本金额视为 `0`；沙漏各字段不参与计算并提示「填入数据」（空状态）；汇率空 → 用默认值。 |
| `0` | 合法值：金额 `0` 参与计算；`hourlyRate = 0` 时 `breakEvenHours = Infinity`（展示「无法平衡」）；`weeklySpend = 0` 且 `weeklyRent = 0` 时工资 ≥ 0 恒成立 → `weeks = Infinity`。 |
| 负数 | 金额/时薪/工时一律 `clamp` 到 `0`（不产生负余额或负周数）；`eligibleDays`、`hoursToTarget` 对负入参取 `0`。 |
| 超大数 | 限制输入长度与上限（如金额 ≤ 9,999,999，实现阶段在 store 层 `clamp`）；纯函数不限制但返回结果同样四舍五入；`savings` 极大且净变动为负时 `weeks` 可能极大，展示层用紧凑格式（如「1.86 万」）。 |
| 除零 | `hourlyRate = 0` 时 `breakEvenHours = Infinity`；`rate = 0` 时 `toCny` 返回 `0`；`runwayWeeks` 中净变动为 0 时按「永不耗尽」处理。 |
| 非数字 | `Number()` 转换失败按 `0` 处理。 |

---

## 5. 验收标准落点（对照 design.md §10 的 10 条）

> 验收标准原文见 design.md §10（共 10 条）；下表为「逐条落点」——每条在骨架中的实现归属与验证位置。第 1–10 条同权验收，无主次之分。

| # | 验收标准 | 落点（文件 / 模块 / 验证方式） |
|---|---|---|
| 1 | 四页 360/390/430px 无横向溢出、底部不被遮挡 | `styles.css`（布局 tokens + `env(safe-area-inset-bottom)`）、`ui.js`（内容区滚动）；`tests.html` 提供宽度切换检查入口 |
| 2 | 沙漏三档状态颜色与文字正确，边界 26/25/12/11 逐一检查 | `calc.js::runwayWeeks`（weeks 数值）、`ui.js`（三档映射：≥26 宽松 / 12–25 注意 / <12 偏紧）；`tests/cases.js` 用边界值断言 |
| 3 | 出发勾选与金额编辑后合计同步 | `calc.js::totalCost`、`store.js`（状态持久化）、`ui.js`（勾选/金额变更触发重算） |
| 4 | 日志 0/32/88 天环形进度与文本一致，弹层不遮挡 | `calc.js::eligibleDays`/`hoursToTarget`、`ui.js`（环形进度与等价文本）；`tests/cases.js` 覆盖 0/32/88 |
| 5 | 换算输入为空/0/极大值不出现 NaN、不跳动 | `calc.js::toCny`（rate ≤ 0 返回 0）、`ui.js`（空值占位）；用例覆盖 |
| 6 | 触控热区 ≥44×44、键盘焦点、读屏读出数字/单位/结论 | `styles.css`（热区/焦点 `--color-focus` 外描边）、`index.html`（语义标签、`aria-*`、`role`）、`ui.js`（等价文本） |
| 7 | 对比度达标、风险不只靠颜色 | `styles.css`（tokens + 状态正文/徽标/图表三重表达）、`ui.js`（图表文本摘要与零线/见底标注） |
| 8 | 空状态与「载入示例数据」流程完整、覆盖前有确认 | `store.js`（`sampleDataLoaded` 标记、导出/导入/清空）、`ui.js`（空状态渲染、确认弹层、toast） |
| 9 | 导出/导入/清空有明确反馈，清空二次确认 | `store.js`（导出 JSON、导入校验、清空）、`ui.js`（toast + 二次确认弹层） |
| 10 | 断网 + 禁用缓存下全部本地资源可加载、无外部请求 | `manifest.webmanifest`、`sw.js`（离线缓存，部署到 GitHub Pages 后实测）、`index.html`/`styles.css`/`js/*`/`data/*`（无外链、内联 SVG） |

> 说明：第 10 条（离线安装）依赖 `https://`，`file://` 下 SW 不注册；本地双击验收以第 1–9 条为准，第 10 条在部署后到手机实测。四页功能、本地存储与内置汇率在任何环境都必须正常。

---

## 6. 政策数字占位（一律「待核对」，不得编造）

| 项目 | 当前值 | 状态 |
|---|---|---|
| 二签累计目标天数 | `TARGET_DAYS = 120` | 占位，待核对（用户最新口径 120 天，最终以澳洲内政部官网为准） |
| 二签天数累计口径（是否同日去重） | 未定 | 待核对 |
| 邮编清单（合格区域） | `[]` 空占位 | 待核对 |
| 签证费金额（¥2,500） | `2500` | 占位，待核对 |
| 汇率初始值（A$1 = ¥4.72） | `4.72` | 占位，待核对 |

以上数值仅用于骨架与示例，**不构成真实政策依据**；实现阶段需以官方最新口径核对后填入 `data/config.js` 与 `data/rate.json`。
