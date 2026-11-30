// 批次 1b-c：系統 BPMN（專案層 system-bpmn.bpmn）的結構檢查——起點終點、閘道條件、無死路、任務屬於泳道、訊息有生產者與消費者。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { setupEnv } from "./helpers/work-item-env.mjs";
import { checkBpmn } from "../dist/bpmn-check.js";

const wrap = (inner, extra = "") => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="d">${extra}
<bpmn:process id="p1" name="下單流程">${inner}</bpmn:process></bpmn:definitions>`;
const GOOD = wrap(`
  <bpmn:laneSet><bpmn:lane id="l1" name="前台"><bpmn:flowNodeRef>t1</bpmn:flowNodeRef><bpmn:flowNodeRef>g1</bpmn:flowNodeRef></bpmn:lane>
    <bpmn:lane id="l2" name="倉儲"><bpmn:flowNodeRef>t2</bpmn:flowNodeRef><bpmn:flowNodeRef>t3</bpmn:flowNodeRef></bpmn:lane></bpmn:laneSet>
  <bpmn:startEvent id="s" name="客戶下單"/><bpmn:task id="t1" name="建立訂單"/><bpmn:exclusiveGateway id="g1" name="庫存足夠?"/>
  <bpmn:task id="t2" name="出貨"/><bpmn:task id="t3" name="缺貨通知"/><bpmn:endEvent id="e" name="結束"/>
  <bpmn:sequenceFlow id="f1" sourceRef="s" targetRef="t1"/><bpmn:sequenceFlow id="f2" sourceRef="t1" targetRef="g1"/>
  <bpmn:sequenceFlow id="f3" sourceRef="g1" targetRef="t2" name="足夠"/>
  <bpmn:sequenceFlow id="f4" sourceRef="g1" targetRef="t3"><bpmn:conditionExpression>stock &lt; qty</bpmn:conditionExpression></bpmn:sequenceFlow>
  <bpmn:sequenceFlow id="f5" sourceRef="t2" targetRef="e"/><bpmn:sequenceFlow id="f6" sourceRef="t3" targetRef="e"/>`);

test("結構完整的 BPMN：沒有任何問題（條件可以寫在條件式，也可以寫在連線名稱）", async () => {
  assert.deepEqual(await checkBpmn(GOOD), []);
});

test("不是合法 XML、沒有任何流程：回報", async () => {
  assert.match((await checkBpmn("<not xml")).join("\n"), /BPMN.*(解析|XML)/);
  const noProc = `<?xml version="1.0"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="d"/>`;
  assert.match((await checkBpmn(noProc)).join("\n"), /沒有.*流程/);
});

test("流程缺起點或終點", async () => {
  assert.match((await checkBpmn(GOOD.replace('<bpmn:startEvent id="s" name="客戶下單"/>', "").replace('<bpmn:sequenceFlow id="f1" sourceRef="s" targetRef="t1"/>', ""))).join("\n"), /下單流程.*起點/);
  const noEnd = GOOD.replace('<bpmn:endEvent id="e" name="結束"/>', "").replace(/<bpmn:sequenceFlow id="f[56]"[^>]*\/>/g, "");
  assert.match((await checkBpmn(noEnd)).join("\n"), /下單流程.*終點/);
});

test("閘道分支沒有條件：列出哪幾條連線；預設分支可以不寫", async () => {
  const noCond = GOOD.replace(' name="足夠"/>', "/>");
  const p = (await checkBpmn(noCond)).join("\n");
  assert.match(p, /庫存足夠\?.*條件/);
  assert.match(p, /f3/);
  const withDefault = noCond.replace('<bpmn:exclusiveGateway id="g1" name="庫存足夠?"/>', '<bpmn:exclusiveGateway id="g1" name="庫存足夠?" default="f3"/>');
  assert.deepEqual(await checkBpmn(withDefault), []);
});

test("死路與孤兒：非終點沒有出口、非起點沒有入口", async () => {
  const dead = (await checkBpmn(GOOD.replace('<bpmn:sequenceFlow id="f6" sourceRef="t3" targetRef="e"/>', ""))).join("\n");
  assert.match(dead, /缺貨通知.*(出口|死路)/);
  const orphan = (await checkBpmn(GOOD.replace("</bpmn:process>", '<bpmn:task id="t9" name="沒人接的任務"/></bpmn:process>'))).join("\n");
  assert.match(orphan, /沒人接的任務/);
});

test("任務不屬於任何泳道、整份沒有泳道：回報", async () => {
  assert.match((await checkBpmn(GOOD.replace("<bpmn:flowNodeRef>t3</bpmn:flowNodeRef>", ""))).join("\n"), /缺貨通知.*泳道/);
  const noLane = GOOD.replace(/<bpmn:laneSet>[\s\S]*?<\/bpmn:laneSet>/, "");
  assert.match((await checkBpmn(noLane)).join("\n"), /泳道/);
});

const MSG = '<bpmn:message id="m1" name="訂單已建立"/>';
const withMessage = (sender, receiver) => wrap(`
  <bpmn:laneSet><bpmn:lane id="l1" name="前台"><bpmn:flowNodeRef>t1</bpmn:flowNodeRef><bpmn:flowNodeRef>t2</bpmn:flowNodeRef></bpmn:lane></bpmn:laneSet>
  <bpmn:startEvent id="s"/>${sender}${receiver}<bpmn:endEvent id="e"/>
  <bpmn:sequenceFlow id="f1" sourceRef="s" targetRef="t1"/><bpmn:sequenceFlow id="f2" sourceRef="t1" targetRef="t2"/><bpmn:sequenceFlow id="f3" sourceRef="t2" targetRef="e"/>`, MSG);

test("訊息：有發送者與接收者才算；缺一邊或沒指到訊息都回報", async () => {
  const ok = withMessage('<bpmn:sendTask id="t1" name="發出通知" messageRef="m1"/>', '<bpmn:receiveTask id="t2" name="收到通知" messageRef="m1"/>');
  assert.deepEqual(await checkBpmn(ok), []);
  const noConsumer = withMessage('<bpmn:sendTask id="t1" name="發出通知" messageRef="m1"/>', '<bpmn:task id="t2" name="其他"/>');
  assert.match((await checkBpmn(noConsumer)).join("\n"), /訂單已建立.*接收者|訂單已建立.*消費者/);
  const noProducer = withMessage('<bpmn:task id="t1" name="其他"/>', '<bpmn:receiveTask id="t2" name="收到通知" messageRef="m1"/>');
  assert.match((await checkBpmn(noProducer)).join("\n"), /訂單已建立.*發送者|訂單已建立.*生產者/);
  const noRef = withMessage('<bpmn:sendTask id="t1" name="發出通知"/>', '<bpmn:receiveTask id="t2" name="收到通知"/>');
  assert.match((await checkBpmn(noRef)).join("\n"), /發出通知.*訊息/);
});

test("訊息事件（拋出／捕捉的中間事件）也算生產者與消費者", async () => {
  const ev = (type, id, name) => `<bpmn:${type} id="${id}" name="${name}"><bpmn:messageEventDefinition messageRef="m1"/></bpmn:${type}>`;
  const ok = withMessage(ev("intermediateThrowEvent", "t1", "拋出"), ev("intermediateCatchEvent", "t2", "捕捉"));
  assert.deepEqual(await checkBpmn(ok), []);
});

// ---- 接到 project_doc_write：只警告，不擋 ----
const env = await setupEnv("wi-bpmn-");
after(() => env.cleanup());
test("project_doc_write 寫 system-bpmn.bpmn：好的沒有警告；壞的回 bpmnWarnings 但仍寫入", async () => {
  const c = (await env.call({ action: "create", projectDir: env.projectDir, title: "系統流程", requirement: "y", baseline: "greenfield", scope: "both", hasDb: true, techSource: "new-guided", styleSource: "new-guided" })).json;
  const good = await env.call({ action: "project_doc_write", workItemId: c.workItemId, filename: "system-bpmn.bpmn", content: GOOD });
  assert.equal(good.isError, false, JSON.stringify(good.json));
  assert.ok(!("bpmnWarnings" in good.json));
  const bad = await env.call({ action: "project_doc_write", workItemId: c.workItemId, filename: "system-bpmn.bpmn", content: GOOD.replace(' name="足夠"/>', "/>") });
  assert.equal(bad.isError, false, JSON.stringify(bad.json));
  assert.match(bad.json.bpmnWarnings.join("\n"), /條件/);
  const read = await env.call({ action: "project_doc_read", workItemId: c.workItemId, filename: "system-bpmn.bpmn" });
  assert.match(read.json.content, /sequenceFlow id="f3"/);
});
