// 批次 1b-d：系統 BPMN 自動排版（泳道橫帶、直角連線）與獨立 HTML 檢視檔（內嵌 bpmn-js 檢視器）。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { access, readFile } from "node:fs/promises";
import { BpmnModdle } from "bpmn-moddle";
import { setupEnv } from "./helpers/work-item-env.mjs";
import { layoutBpmn } from "../dist/bpmn-layout.js";
import { buildBpmnViewerHtml } from "../dist/bpmn-view.js";

const wrap = (inner, extra = "", head = "") => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="d">${extra}
${head}<bpmn:process id="p1" name="下單流程">${inner}</bpmn:process></bpmn:definitions>`;
const LANES = `<bpmn:laneSet><bpmn:lane id="l1" name="前台"><bpmn:flowNodeRef>t1</bpmn:flowNodeRef><bpmn:flowNodeRef>g1</bpmn:flowNodeRef></bpmn:lane>
  <bpmn:lane id="l2" name="倉儲"><bpmn:flowNodeRef>t2</bpmn:flowNodeRef><bpmn:flowNodeRef>t3</bpmn:flowNodeRef></bpmn:lane></bpmn:laneSet>`;
const FLOW = `<bpmn:startEvent id="s" name="客戶下單"/><bpmn:task id="t1" name="建立訂單"/><bpmn:exclusiveGateway id="g1" name="庫存足夠?"/>
  <bpmn:task id="t2" name="出貨"/><bpmn:task id="t3" name="缺貨通知"/><bpmn:endEvent id="e" name="結束"/>
  <bpmn:sequenceFlow id="f1" sourceRef="s" targetRef="t1"/><bpmn:sequenceFlow id="f2" sourceRef="t1" targetRef="g1"/>
  <bpmn:sequenceFlow id="f3" sourceRef="g1" targetRef="t2" name="足夠"/><bpmn:sequenceFlow id="f4" sourceRef="g1" targetRef="t3" name="不足"/>
  <bpmn:sequenceFlow id="f5" sourceRef="t2" targetRef="e"/><bpmn:sequenceFlow id="f6" sourceRef="t3" targetRef="e"/>`;
const GOOD = wrap(LANES + FLOW);

async function di(xml) {
  const { rootElement } = await new BpmnModdle().fromXML(xml);
  const els = rootElement.diagrams[0].plane.planeElement;
  const shapes = new Map(els.filter((e) => e.$type === "bpmndi:BPMNShape").map((e) => [e.bpmnElement.id, e]));
  const edges = new Map(els.filter((e) => e.$type === "bpmndi:BPMNEdge").map((e) => [e.bpmnElement.id, e]));
  return { shapes, edges };
}
const box = (s) => s.bounds;
const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test("排版：每個節點、泳道都有圖形，每條連線都有折線；原本的流程內容不變", async () => {
  const out = await layoutBpmn(GOOD);
  const { shapes, edges } = await di(out);
  for (const id of ["s", "t1", "g1", "t2", "t3", "e", "l1", "l2"]) assert.ok(shapes.has(id), `缺圖形 ${id}`);
  for (const id of ["f1", "f2", "f3", "f4", "f5", "f6"]) assert.ok(edges.get(id)?.waypoint.length >= 2, `缺連線 ${id}`);
  assert.equal(shapes.get("l1").isHorizontal, false, "直式：泳道是直欄");
  assert.match(out, /建立訂單/);
});

test("排版（直式）：節點在自己泳道的直欄內、彼此不重疊、由上到下依流程先後", async () => {
  const { shapes } = await di(await layoutBpmn(GOOD));
  const within = (node, lane) => box(shapes.get(node)).x >= box(shapes.get(lane)).x && box(shapes.get(node)).x + box(shapes.get(node)).width <= box(shapes.get(lane)).x + box(shapes.get(lane)).width;
  assert.ok(within("t1", "l1") && within("g1", "l1") && within("t2", "l2") && within("t3", "l2"));
  const nodes = ["s", "t1", "g1", "t2", "t3", "e"];
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) assert.ok(!overlap(box(shapes.get(nodes[i])), box(shapes.get(nodes[j]))), `${nodes[i]} 與 ${nodes[j]} 重疊`);
  assert.ok(box(shapes.get("s")).y < box(shapes.get("t1")).y && box(shapes.get("t1")).y < box(shapes.get("g1")).y && box(shapes.get("g1")).y < box(shapes.get("t2")).y && box(shapes.get("t2")).y < box(shapes.get("e")).y, "流程由上往下");
  assert.ok(!overlap(box(shapes.get("l1")), box(shapes.get("l2"))), "泳道直欄不重疊");
  assert.ok(box(shapes.get("l1")).x < box(shapes.get("l2")).x, "泳道由左到右依出現順序");
});

test("可讀性：事件與閘道的名稱放在圖形右側（不被往下的連線穿過）；有名稱的回頭連線，標籤放在線的右邊", async () => {
  const flow = FLOW.replace('<bpmn:sequenceFlow id="f6" sourceRef="t3" targetRef="e"/>', '<bpmn:sequenceFlow id="f6" sourceRef="t3" targetRef="t1" name="補貨後重試"/>');
  const { shapes, edges } = await di(await layoutBpmn(wrap(LANES + flow)));
  for (const id of ["s", "g1", "e"]) {
    const s = shapes.get(id);
    assert.ok(s.label?.bounds, `${id} 要有名稱標籤位置`);
    assert.ok(s.label.bounds.x >= s.bounds.x + s.bounds.width, `${id} 的名稱要在圖形右側`);
  }
  assert.ok(!shapes.get("t1").label, "任務的名稱畫在圖形裡面，不需要外部標籤");
  const f6 = edges.get("f6");
  assert.ok(f6.label?.bounds, "回頭連線有名稱要有標籤位置");
  assert.ok(f6.label.bounds.x > Math.max(...f6.waypoint.map((p) => p.x)), "標籤在回頭連線的右邊，不壓在線上");
});

test("沒有泳道：不畫泳道圖形，節點仍排好；回頭的連線（迴圈）繞到右側、不會穿過節點", async () => {
  const flow = FLOW.replace('<bpmn:sequenceFlow id="f6" sourceRef="t3" targetRef="e"/>', '<bpmn:sequenceFlow id="f6" sourceRef="t3" targetRef="t1"/>');
  const loop = wrap(flow);
  const { shapes, edges } = await di(await layoutBpmn(loop));
  assert.ok(![...shapes.keys()].some((k) => k.startsWith("l")), "沒有泳道就不該有泳道圖形");
  const right = Math.max(...["s", "t1", "g1", "t2", "t3", "e"].map((k) => box(shapes.get(k)).x + box(shapes.get(k)).width));
  assert.ok(Math.max(...edges.get("f6").waypoint.map((p) => p.x)) > right, "回頭的連線要繞到所有節點右側");
});

test("有 collaboration：參與者外框與訊息連線也有圖形", async () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="d">
<bpmn:collaboration id="c"><bpmn:participant id="pa" name="客戶" processRef="pr1"/><bpmn:participant id="pb" name="商家" processRef="pr2"/>
  <bpmn:messageFlow id="mf1" sourceRef="a1" targetRef="b1"/></bpmn:collaboration>
<bpmn:process id="pr1"><bpmn:startEvent id="as"/><bpmn:task id="a1" name="下單"/><bpmn:endEvent id="ae"/>
  <bpmn:sequenceFlow id="x1" sourceRef="as" targetRef="a1"/><bpmn:sequenceFlow id="x2" sourceRef="a1" targetRef="ae"/></bpmn:process>
<bpmn:process id="pr2"><bpmn:startEvent id="bs"/><bpmn:task id="b1" name="接單"/><bpmn:endEvent id="be"/>
  <bpmn:sequenceFlow id="y1" sourceRef="bs" targetRef="b1"/><bpmn:sequenceFlow id="y2" sourceRef="b1" targetRef="be"/></bpmn:process></bpmn:definitions>`;
  const { shapes, edges } = await di(await layoutBpmn(xml));
  assert.ok(shapes.has("pa") && shapes.has("pb"));
  assert.equal(shapes.get("pa").isHorizontal, false);
  assert.ok(!overlap(box(shapes.get("pa")), box(shapes.get("pb"))), "兩個參與者左右並排");
  assert.ok(box(shapes.get("pa")).x < box(shapes.get("pb")).x);
  assert.ok(edges.get("mf1")?.waypoint.length >= 2);
  assert.ok(box(shapes.get("a1")).x >= box(shapes.get("pa")).x && box(shapes.get("b1")).x >= box(shapes.get("pb")).x);
});

test("無法解析的 XML：丟錯，不產生圖形", async () => {
  await assert.rejects(layoutBpmn("<not xml"), /BPMN/);
});

// ---- HTML 檢視檔 ----
test("檢視檔：獨立單一 HTML，內嵌 bpmn-js 檢視器與圖，不依賴網路；XML 裡的特殊字元不會破壞頁面", async () => {
  const laidOut = await layoutBpmn(wrap(LANES + FLOW.replace("建立訂單", "建立</script>訂單")));
  const r = await buildBpmnViewerHtml(laidOut, "系統 BPMN");
  assert.equal(r.available, true, JSON.stringify(r));
  assert.match(r.html, /<title>系統 BPMN<\/title>/);
  assert.match(r.html, /BpmnJS/);
  assert.ok(!/<script[^>]+src=/i.test(r.html) && !/<link[^>]+href=/i.test(r.html), "不可有外部資源");
  assert.ok(!r.html.includes("建立</script>訂單"), "XML 內的 </script> 要跳脫");
});

test("檢視檔：bpmn-js 沒裝（路徑不存在）就回 unavailable 與原因，不丟錯", async () => {
  const r = await buildBpmnViewerHtml("<x/>", "t", { assetsDir: path.join("Z:", "不存在", "dist") });
  assert.equal(r.available, false);
  assert.match(r.reason, /bpmn-js/);
});

// ---- 接到 project_doc_write ----
const env = await setupEnv("wi-bpmnview-");
after(() => env.cleanup());
const write = (id, content) => env.call({ action: "project_doc_write", workItemId: id, filename: "system-bpmn.bpmn", content });

test("project_doc_write 寫 system-bpmn.bpmn：同資料夾產出 system-bpmn.html；壞 XML 不產出且不丟錯", async () => {
  const c = (await env.call({ action: "create", projectDir: env.projectDir, title: "系統流程", requirement: "y", baseline: "greenfield", scope: "both", hasDb: true, techSource: "new-guided", styleSource: "new-guided" })).json;
  const ok = await write(c.workItemId, GOOD);
  assert.equal(ok.isError, false, JSON.stringify(ok.json));
  assert.equal(ok.json.bpmnViewFile, ".dev-pipeline/project-docs/system-bpmn.html");
  const htmlFile = path.join(env.projectDir, ".dev-pipeline", "project-docs", "system-bpmn.html");
  await access(htmlFile);
  const html = await readFile(htmlFile, "utf-8");
  assert.match(html, /BpmnJS/);
  assert.match(html, /建立訂單/);
  const original = (await env.call({ action: "project_doc_read", workItemId: c.workItemId, filename: "system-bpmn.bpmn" })).json.content;
  assert.ok(!original.includes("BPMNShape"), "原始 .bpmn 維持 AI 寫的內容，不被塞入座標");
  const bad = await write(c.workItemId, "<not xml");
  assert.equal(bad.isError, false, JSON.stringify(bad.json));
  assert.ok(bad.json.bpmnWarnings.length > 0);
  assert.ok(!("bpmnViewFile" in bad.json));
});
