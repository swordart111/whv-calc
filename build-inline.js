// 生成单文件 index.standalone.html：内嵌 styles.css 与全部 JS，移除外部资源引用。
// 用法：node build-inline.js
// 注意：不修改任何源文件，仅读取源文件拼出新的单文件 HTML。
const fs = require("fs");
const path = require("path");

const root = __dirname;

function read(p) {
  return fs.readFileSync(path.join(root, p), "utf8");
}

// 原始 HTML 里，外部资源的引用行（逐字匹配，去掉后以内联替换）。
const LINK_STYLES = '<link rel="stylesheet" href="styles.css">';
const LINK_MANIFEST = '<link rel="manifest" href="manifest.webmanifest">';
const SCRIPT_RATE = '<script src="data/rate.js"></script>';
const SCRIPT_CONFIG = '<script src="data/config.js"></script>';
const SCRIPT_CALC = '<script src="js/calc.js"></script>';
const SCRIPT_STORE = '<script src="js/store.js"></script>';
const SCRIPT_UI = '<script src="js/ui.js"></script>';

let html = read("index.html");

// 1) 移除 manifest 引用
html = html.replace(LINK_MANIFEST, "");

// 2) 用内联 <style> 替换外部样式
const css = read("styles.css");
html = html.replace(LINK_STYLES, "<style>\n" + css + "\n  </style>");

// 3) 用内联 <script> 替换 5 个外部脚本（顺序：config → rate → calc → store → ui）
const config = read("data/config.js");
const rate = read("data/rate.js");
const calc = read("js/calc.js");
const store = read("js/store.js");
const ui = read("js/ui.js");

const inlineScripts =
  "<script>\n" + config + "\n</script>\n" +
  "  <script>\n" + rate + "\n</script>\n" +
  "  <script>\n" + calc + "\n</script>\n" +
  "  <script>\n" + store + "\n</script>\n" +
  "  <script>\n" + ui + "\n</script>";

// config.js / rate.js 在 head 中引入；calc/store/ui 在 body 末尾引入。
// 分别替换对应位置的脚本标签。
html = html.replace(SCRIPT_CONFIG, "<script>\n" + config + "\n  </script>");
html = html.replace(SCRIPT_RATE, "<script>\n" + rate + "\n  </script>");
html = html.replace(SCRIPT_CALC, "<script>\n" + calc + "\n  </script>");
html = html.replace(SCRIPT_STORE, "<script>\n" + store + "\n  </script>");
html = html.replace(SCRIPT_UI, "<script>\n" + ui + "\n  </script>");

// 4) Service Worker 注册：file:// 下本就会跳过；保留原有安全判断不变。
//    （sw.js 为外部文件，单文件模式下即使缺失也不影响核心功能。）

const out = path.join(root, "index.standalone.html");
fs.writeFileSync(out, html, "utf8");

// 校验：确认所有真实的外部 <script src> / <link href> 引用已移除（忽略注释里的字面文本）
const realRefs = [
  '<link rel="stylesheet"',
  '<link rel="manifest"',
  '<script src="',
];
let leftover = realRefs.filter(r => html.includes(r));
if (leftover.length) {
  console.error("仍残留外部资源引用：", leftover);
  process.exit(1);
}

const size = fs.statSync(out).size;
console.log("已生成 " + out);
console.log("大小 " + size + " 字节");
console.log("外部引用残留：无");
