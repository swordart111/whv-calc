// WHV 生存计算器 · 可配置常量
// 政策数字最终以澳洲内政部官网 / 签证费官方页面为准。
window.WHV_CONFIG = {
  TARGET_DAYS: 120,        // 二签累计目标天数（占位，待核对；用户最新口径 120 天）
  POSTCODES: [],           // 二签合格区域邮编清单（占位，待核对）
  VISA_FEE: 2500,          // 签证费（人民币元，占位，待核对）
  DOMESTIC_HOURLY_RATE: 25, // 国内工厂时薪（人民币元/小时，用于换算与月数口径）

  // 汇率默认值（内联兜底）：1 澳元兑人民币。
  // 页面优先读 data/rate.js 的 window.WHV_RATE；该文件缺失或加载失败时，
  // ui.js 会回退到这里的默认值，保证离线双击 file:// 时也能换算。
  RATE_FALLBACK: {
    audCny: 4.72,
    updatedAt: "内置默认",
    source: "内置默认"
  }
};
