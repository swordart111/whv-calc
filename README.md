# WHV 生存计算器

手机端**纯静态离线**单页应用：算清出发成本、沙漏预算还能撑几周、二签工作日志进度、澳元汇率换算。

- 无框架、无构建、无后端、无外部 CDN，全部资源本机加载。
- 双击 `index.html` 即可离线运行（`file://` 下 Service Worker 不注册，但功能与本地存储、内置汇率全部正常）。
- 部署到 GitHub Pages 后支持 PWA 离线安装与断网使用。

## 功能

| 页面 | 功能 |
|---|---|
| 出发 | 出发成本勾选 / 改金额 / 添加条目，实时合计 +「≈ 国内工厂打工 X 个月」 |
| 沙漏 | 积蓄 / 周房租 / 时薪三条滑块，实时算「还能撑几周」、余额柱状图、收支平衡工时，三档状态色（宽松 / 注意 / 偏紧） |
| 日志 | 二签工作日记录增删、环形进度、距目标还差几天 |
| 换算 | 汇率卡、澳元时薪折合人民币、与国内工厂时薪对比横条 |

数据保存在本机 `localStorage`（键 `whv.v1.state`），刷新 / 重开不丢；换算页齿轮进入「数据管理」，支持导出 JSON、导入 JSON、清空（清空二次确认）。

## 目录结构

```
whv-calc/
├── index.html            # 单页入口（四标签）
├── styles.css            # 全部样式
├── manifest.webmanifest  # PWA 清单（图标为内联 SVG data URI）
├── sw.js                 # Service Worker（离线缓存）
├── js/
│   ├── calc.js           # 五个纯函数（totalCost/runwayWeeks/eligibleDays/hoursToTarget/toCny）
│   ├── store.js          # localStorage 读写、示例数据、导入导出清空
│   └── ui.js             # DOM 渲染与交互
├── tests/
│   └── cases.js          # 10 条手算用例（inputs + expected）
├── tests.html            # 测试运行页（双击打开，逐条 PASS/FAIL）
└── data/
    ├── config.js         # 常量（目标天数、邮编、签证费、工厂时薪）+ 汇率内联兜底
    └── rate.js           # window.WHV_RATE = { audCny, updatedAt, source }
```

## 用法

### 本地直接运行

1. 下载 / 克隆本项目到本地。
2. 双击 `index.html`，或拖入浏览器打开。
3. 首次打开为空状态，点「载入示例数据」快速体验；数据自动保存在本机。

### 跑单元测试

双击 `tests.html`，页面会加载 `tests/cases.js` 逐条断言 10 条用例，显示 PASS/FAIL 与实际值。

## 汇率数据

`data/rate.js` 内容为一行：

```js
window.WHV_RATE = { audCny: 4.72, updatedAt: "2026-12-19", source: "内置默认" };
```

- 用 `<script src>` 引入，`file://` 双击与线上部署均无需 `fetch`。
- 默认值同时内联在 `data/config.js` 的 `WHV_CONFIG.RATE_FALLBACK`，作为 `rate.js` 缺失 / 加载失败时的兜底。
- 页面显示「更新于 X 月 X 日」（由 `updatedAt` 的 ISO 日期格式化而来）。
- 数值为占位示例，**不构成真实汇率依据**，请以官方最新汇率为准。
- **在线更新汇率**：换算页「当前汇率」卡片右上角有「更新汇率」按钮，点按后依次尝试公开接口（open.er-api.com → api.frankfurter.dev → api.frankfurter.app，免 key、允许跨域），成功则写入本机 `localStorage: whv.v1.rate` 并显示「更新于 X 月 X 日 · 在线更新」；失败或无网时提示「汇率更新失败」并保留原值。除这一次点按外，页面不发起任何网络请求；「清空全部数据」会一并清除该缓存（支持撤销）。

## 部署到 GitHub Pages

1. 把本项目推到一个 GitHub 仓库（`main` 分支）。
2. 仓库 `Settings → Pages`，把 **Source** 设为 `Deploy from a branch`，分支选 `main`、目录 `/ (root)`，保存。
3. 等待构建完成后，访问 `https://<用户名>.github.io/<仓库名>/`。
4. 首次访问后即可「添加到主屏幕」离线安装（需 HTTPS，Pages 默认提供）。

> 提示：若部署在 `https://<用户名>.github.io/<仓库名>/` 这类**子路径**下，需确认 `manifest.webmanifest` 的 `start_url`（当前 `./index.html`）与 `scope`（当前 `./`）为相对路径 —— 本项目已用相对路径，子路径部署无需修改。

## 用 GitHub Actions 每日更新 rate.js

思路：定时工作流抓取官方汇率 → 重新生成 `data/rate.js` → 提交回仓库。参考：

```yaml
# .github/workflows/update-rate.yml
name: Update rate
on:
  schedule:
    - cron: "0 1 * * *"        # 每天 UTC 01:00
  workflow_dispatch:            # 支持手动触发

jobs:
  update:
    runs-on: ubuntu-latest
    permissions:
      contents: write
    steps:
      - uses: actions/checkout@v4
      - name: Fetch rate
        run: |
          # 示例：从一个返回 AUD→CNY 的接口取汇率（自行替换为可靠数据源）
          RATE=$(curl -s "https://api.example.com/aud-cny" | jq -r '.rate')
          DATE=$(date +%F)
          cat > data/rate.js <<EOF
          window.WHV_RATE = { audCny: $RATE, updatedAt: "$DATE", source: "自动更新" };
          EOF
      - name: Commit & push
        run: |
          git config user.name "github-actions"
          git config user.email "actions@github.com"
          git add data/rate.js
          git diff --quiet || git commit -m "chore: update rate $(date +%F)"
          git push
```

要点：

- **不改读取逻辑**：`rate.js` 仍是 `window.WHV_RATE = { ... }` 一行，Actions 只需重新生成这个文件。
- **数据源**：请替换为真实、稳定的汇率来源（如澳洲某银行 / 公开汇率 API），并注意其使用条款与频率限制。
- **权限**：`permissions.contents: write` 用于自动提交推送；提交后 Pages 会自动重新部署。

## 技术栈

- 原生 HTML + CSS + JavaScript（ES5+ 兼容，无框架、无构建、无 TypeScript）
- `localStorage` 持久化
- Service Worker + Web App Manifest（PWA 离线，仅 HTTPS 生效）
- 内联 SVG 图标（图标、图表、环形进度），零外部图片 / 字体 / 图标库

## 截图

> 待补充：四页（出发 / 沙漏 / 日志 / 换算）截图。
