// 系統 BPMN 的 HTML 檢視檔（批次 1b-d）：一份獨立的 HTML，內嵌 bpmn-js 檢視器（可平移縮放）與已排版的 BPMN，雙擊用瀏覽器開啟，不需安裝軟體也不必連網。
// bpmn-js 是選用相依（optionalDependencies）：沒裝就回 unavailable 與原因，呼叫端只警告、不影響 .bpmn 本身。
// 授權：bpmn-js 的授權要求畫面上的 bpmn.io 浮水印不可移除或遮住，這裡不動檢視器的原始碼，也不加任何隱藏浮水印的樣式。
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type BpmnViewResult = { available: true; html: string } | { available: false; reason: string };

const VIEWER_JS = "bpmn-navigated-viewer.production.min.js";
const CSS_FILES = ["assets/diagram-js.css", "assets/bpmn-js.css"];

/** 預設的 bpmn-js dist 目錄：本專案 node_modules（dist/ 的上一層）。 */
function defaultAssetsDir(): string {
  return fileURLToPath(new URL("../node_modules/bpmn-js/dist", import.meta.url));
}

const escapeHtml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** 放進 <script> 的內容不能出現 </script：跳脫成 <\/script（對 JS 字串與程式碼都等價）。 */
const safeInScript = (s: string): string => s.replace(/<\/(script)/gi, "<\\/$1");
/** XML 以 JSON 字串嵌入，並把 < 換成 \u003c，不會提早結束 script，也不會被當成標籤。 */
const jsonForScript = (s: string): string => JSON.stringify(s).replace(/</g, "\\u003c").replace(new RegExp(String.fromCharCode(0x2028), "g"), "\\u2028").replace(new RegExp(String.fromCharCode(0x2029), "g"), "\\u2029");

export async function buildBpmnViewerHtml(xmlWithLayout: string, title: string, opts: { assetsDir?: string } = {}): Promise<BpmnViewResult> {
  const dir = opts.assetsDir ?? defaultAssetsDir();
  try {
    await access(path.join(dir, VIEWER_JS));
  } catch {
    return { available: false, reason: `找不到 bpmn-js 檢視器（${dir}）；bpmn-js 是選用相依，在專案目錄執行 npm install 即可安裝，沒裝只是不產生 HTML 檢視檔` };
  }
  const [js, ...css] = await Promise.all([readFile(path.join(dir, VIEWER_JS), "utf-8"), ...CSS_FILES.map((f) => readFile(path.join(dir, f), "utf-8").catch(() => ""))]);
  const html = `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
${css.join("\n")}
html, body { height: 100%; margin: 0; font-family: "Microsoft JhengHei", "PingFang TC", sans-serif; }
#head { padding: 8px 14px; background: #f5f5f5; border-bottom: 1px solid #ddd; font-size: 14px; }
#canvas { height: calc(100% - 38px); }
#err { display: none; margin: 16px; padding: 12px; background: #fdecea; color: #b71c1c; border: 1px solid #f5c6cb; white-space: pre-wrap; }
</style>
</head>
<body>
<div id="head">${escapeHtml(title)}　<span style="color:#666">滑鼠拖曳平移、滾輪縮放</span></div>
<div id="err"></div>
<div id="canvas"></div>
<script>${safeInScript(js)}</script>
<script>
(function () {
  var xml = ${jsonForScript(xmlWithLayout)};
  var viewer = new BpmnJS({ container: "#canvas" });
  viewer.importXML(xml).then(function () {
    viewer.get("canvas").zoom("fit-viewport", "auto");
  }).catch(function (e) {
    var box = document.getElementById("err");
    box.style.display = "block";
    box.textContent = "BPMN 無法顯示：" + (e && e.message ? e.message : e);
  });
})();
</script>
</body>
</html>
`;
  return { available: true, html };
}
