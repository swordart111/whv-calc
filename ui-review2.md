# 复评2
1. P0｜沙漏首屏｜图表与平衡结论被底栏截断。｜.card--result{padding:16px}；.slider-row{margin-bottom:8px;padding-bottom:8px}；.slider-row__head{margin-bottom:0}，热区保持44px。｜首屏读全结果。
2. P0｜出发清单｜名称区看似可点却无响应。｜ui.js 将.list-item__body改为data-role="toggle"的button，min-height:44px；金额按钮独立。｜整行可切换，减少误触。
3. P1｜沙漏图表｜∞仅一根满柱，缺刻度和周轴。｜renderChart()补0/50/100%网格、首末周标签，∞改6根等高柱；.chart-balance{height:152px}。｜趋势可读，不像占位图。
4. P1｜出发合计｜万元格式会向上误报，插画层次偏弱。｜fmtCompact()改用Math.floor(x/100)/100；.total-illust{height:96px}，path透明度.28/.45。｜金额准确，主结果更聚焦。
5. P1｜日志行｜只有删除可点，缺参考图的行编辑入口。｜.log-item__body改为44px高button，openLogForm(existing)支持回填保存；删除钮独立。｜编辑路径明确。
6. P2｜换算双栏｜输入与结果基线不齐。｜.convert-cols{gap:12px}；.convert-col--result{padding-left:12px;justify-content:flex-start}；.result-row__value{min-height:48px;display:flex;align-items:center}。｜同高对照，扫读更快。
