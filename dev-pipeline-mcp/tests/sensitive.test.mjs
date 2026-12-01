// 批次 2S-e：資料敏感度——SA 敏感資料表、SD 敏感資料處理表、日誌提到敏感欄位的警告。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import os from "node:os";
import { mkdir, mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { checkSaSensitive, checkSdSensitive, parseSensitiveFields, sensitiveLogWarnings, SENSITIVE_LEVELS, STORAGE_METHODS } from "../dist/workflow/sensitive-check.js";
import { permissionPromptSection, authResourcePromptSection, logEventPromptSection } from "../dist/work-item-actions/log-event-prompt.js";
import { failureModePromptSection } from "../dist/work-item-actions/failure-mode-prompt.js";
import { highRiskPromptSection, MAX_SECTION_CHARS } from "../dist/work-item-actions/high-risk-prompt.js";
import { multiModulePromptSection } from "../dist/work-item-actions/multi-module-prompt.js";
import { sensitiveLogWarningsFor } from "../dist/work-item-actions/hardcoded-role-warnings.js";
import { checkDeliverables } from "../dist/work-item-actions/deliverables.js";
import { getBuiltinWorkflow } from "../dist/workflow/stage-order.js";
import { fulfil } from "./helpers/work-item-env.mjs";

const tmp = await mkdtemp(path.join(os.tmpdir(), "sens-"));
after(() => rm(tmp, { recursive: true, force: true }));

const SA_TABLE = "## 敏感資料\n| 欄位 | 等級 |\n|---|---|\n| 身分證字號 | 個資 |\n| 信用卡號 | 金流 |\n";
const FIELDS = [{ field: "身分證字號", level: "個資" }, { field: "信用卡號", level: "金流" }];
const HEAD = "| 欄位 | 儲存方式 | 讀取權限 |\n|---|---|---|\n";
const SD_SEC = (rows) => `## 敏感資料處理\n${HEAD}${rows}\n`;
const GOOD_ROWS = "| 身分證字號 | 加密 | member.read_pii |\n| 信用卡號 | 遮罩 | payment.read_card, payment.audit |\n";
const sdCheck = (t, fields = FIELDS) => checkSdSensitive(t, fields).join("\n");

test("SA 敏感資料：缺章節、沒內容、不適用沒理由；有表格或不適用加理由通過", () => {
  assert.match(checkSaSensitive("## 其他\nx").join(), /缺少「## 敏感資料」/);
  assert.match(checkSaSensitive("## 敏感資料\n\n## 下一節\nx").join(), /沒有內容/);
  assert.match(checkSaSensitive("## 敏感資料\n不適用\n").join(), /寫了不適用：要寫理由/);
  assert.deepEqual(checkSaSensitive(SA_TABLE), []);
  assert.deepEqual(checkSaSensitive("## 敏感資料\n不適用：本功能不處理個資\n"), []);
  assert.deepEqual(SENSITIVE_LEVELS, ["個資", "金流", "憑證", "機密"]);
});

test("SA 敏感資料表：等級要合法、欄位不可空白、欄位名要有「欄位」「等級」", () => {
  assert.match(checkSaSensitive(SA_TABLE.replace("| 個資 |", "| 很敏感 |")).join(), /身分證字號.*等級「很敏感」不合法/);
  assert.match(checkSaSensitive(SA_TABLE + "|  | 個資 |\n").join(), /有一列沒有寫欄位名稱/);
  assert.match(checkSaSensitive("## 敏感資料\n| 名稱 | 種類 |\n|---|---|\n| a | b |\n").join(), /表格缺少欄位/);
});

test("parseSensitiveFields：回傳欄位與等級；不適用或沒有表格回空陣列", () => {
  assert.deepEqual(parseSensitiveFields(SA_TABLE), FIELDS);
  assert.deepEqual(parseSensitiveFields("## 敏感資料\n不適用：無\n"), []);
  assert.deepEqual(parseSensitiveFields("# 沒有"), []);
});

test("SD 敏感資料處理：SA 標的每個欄位都要有列、儲存方式合法、讀取權限是權限碼", () => {
  assert.equal(sdCheck(SD_SEC(GOOD_ROWS)), "");
  assert.deepEqual(STORAGE_METHODS, ["加密", "遮罩", "雜湊"]);
  assert.match(sdCheck("## API 說明\n"), /缺少「## 敏感資料處理」章節.*身分證字號、信用卡號/);
  assert.match(sdCheck("## 敏感資料處理\n只有文字\n"), /必須是 markdown 表格/);
  assert.match(sdCheck("## 敏感資料處理\n| 欄位 | 儲存方式 |\n|---|---|\n| a | b |\n"), /表格缺少欄位/);
  assert.match(sdCheck(SD_SEC("| 身分證字號 | 加密 | member.read_pii |\n")), /信用卡號.*沒有處理列/);
  assert.match(sdCheck(SD_SEC(GOOD_ROWS.replace("| 加密 |", "| 明碼 |"))), /身分證字號.*儲存方式要寫 加密、遮罩、雜湊/);
  assert.match(sdCheck(SD_SEC(GOOD_ROWS.replace("member.read_pii", "管理員"))), /身分證字號.*讀取權限要填權限碼/);
  assert.match(sdCheck(SD_SEC(GOOD_ROWS.replace("member.read_pii", ""))), /身分證字號.*讀取權限要填權限碼.*（空白）/);
  assert.deepEqual(checkSdSensitive("## API 說明\n", []), [], "SA 沒有敏感欄位不要求");
});

test("日誌事件提到敏感欄位名稱只警告", () => {
  const sd = "## 日誌事件\n| 事件名 | 觸發點 | 等級 | 欄位 |\n|---|---|---|---|\n| member.bad_id | 身分證字號格式錯誤 | WARN | 事件名 |\n| member.ok | 查詢成功 | INFO | 事件名 |\n";
  const w = sensitiveLogWarnings(sd, FIELDS).join("\n");
  assert.match(w, /日誌事件「member.bad_id」提到敏感欄位「身分證字號」（個資）/);
  assert.doesNotMatch(w, /member.ok/);
  assert.deepEqual(sensitiveLogWarnings(sd, []), []);
});

test("說明段落：SD、SA 段落提到敏感資料，SD 分析師合計不超過上限", () => {
  assert.ok(permissionPromptSection().includes("## 敏感資料處理") && permissionPromptSection().includes("加密、遮罩、雜湊"));
  assert.ok(authResourcePromptSection().includes("## 敏感資料") && authResourcePromptSection().includes("個資、金流、憑證、機密"));
  const total = permissionPromptSection().length + logEventPromptSection().length + failureModePromptSection().length + highRiskPromptSection("sd-analyst").length + multiModulePromptSection("sd-analyst").length;
  assert.ok(total <= MAX_SECTION_CHARS, `合計 ${total} 字超過 ${MAX_SECTION_CHARS}`);
});

const def = getBuiltinWorkflow("spec-first");
const projWith = async (flow) => {
  const p = await mkdtemp(path.join(tmp, "p-"));
  if (flow) {
    await mkdir(path.join(p, ".pipeline"), { recursive: true });
    await writeFile(path.join(p, ".pipeline", "flow.json"), JSON.stringify(flow));
  }
  return p;
};
const mkDir = async (projectDir, role, files = {}) => {
  const dir = await mkdtemp(path.join(tmp, "w-"));
  await writeFile(path.join(dir, "status.json"), JSON.stringify({ project_dir: projectDir }));
  await mkdir(path.join(dir, "sa-images"), { recursive: true });
  await fulfil(dir, role);
  for (const [f, text] of Object.entries(files)) await writeFile(path.join(dir, f), text);
  return dir;
};
const run = async (dir, role, highRisk, projectDir, filter) => (await checkDeliverables(dir, role, def, { highRisk, projectDir, baseline: "greenfield" })).filter((p) => p.includes(filter));

test("SA 交件：開了 authorization 要有敏感資料章節；沒開不檢查", async () => {
  const on = await projWith({ schemaVersion: 1, authorization: true });
  const dir = await mkDir(on, "sa-analyst");
  assert.match((await run(dir, "sa-analyst", false, on, "SA 敏感資料檢查")).join("\n"), /缺少「## 敏感資料」/);
  assert.deepEqual(await run(dir, "sa-analyst", false, await projWith(), "SA 敏感資料檢查"), []);
  assert.match((await run(dir, "sa-analyst", true, null, "SA 敏感資料檢查")).join("\n"), /缺少「## 敏感資料」/);
});

test("SD 交件：SA 有敏感欄位就要有處理表；SA 不適用或沒開開關不要求；補齊後通過", async () => {
  const on = await projWith({ schemaVersion: 1, authorization: true });
  const dir = await mkDir(on, "sd-analyst");
  const sa = await readFile(path.join(dir, "01-sa.md"), "utf-8").catch(() => "");
  const withSa = async (saText) => {
    const d = await mkDir(on, "sd-analyst");
    await writeFile(path.join(d, "01-sa.md"), saText);
    return d;
  };
  const d1 = await withSa(`${sa}\n${SA_TABLE}`);
  assert.match((await run(d1, "sd-analyst", false, on, "SD 敏感資料檢查")).join("\n"), /缺少「## 敏感資料處理」章節/);
  assert.deepEqual(await run(d1, "sd-analyst", false, await projWith(), "SD 敏感資料檢查"), [], "沒開開關不檢查");
  const d2 = await withSa(`${sa}\n## 敏感資料\n不適用：不處理個資\n`);
  assert.deepEqual(await run(d2, "sd-analyst", false, on, "SD 敏感資料檢查"), []);
  const sd = await readFile(path.join(d1, "03-sd.md"), "utf-8");
  await writeFile(path.join(d1, "03-sd.md"), `${sd}\n${SD_SEC(GOOD_ROWS)}`);
  assert.deepEqual(await run(d1, "sd-analyst", false, on, "SD 敏感資料檢查"), []);
});

test("sensitiveLogWarningsFor：授權適用且日誌提到敏感欄位才警告；不適用或缺檔回空", async () => {
  const on = await projWith({ schemaVersion: 1, authorization: true });
  const dir = await mkdtemp(path.join(tmp, "wl-"));
  await writeFile(path.join(dir, "01-sa.md"), SA_TABLE);
  await writeFile(path.join(dir, "03-sd.md"), "## 日誌事件\n| 事件名 | 觸發點 | 等級 | 欄位 |\n|---|---|---|---|\n| member.bad_id | 信用卡號驗證失敗 | WARN | 事件名 |\n");
  assert.match((await sensitiveLogWarningsFor(dir, "03-sd.md", "01-sa.md", false, on)).join(), /敏感資料寫進日誌（只警告）：.*信用卡號/);
  assert.deepEqual(await sensitiveLogWarningsFor(dir, "03-sd.md", "01-sa.md", false, await projWith()), []);
  assert.deepEqual(await sensitiveLogWarningsFor(dir, "03-sd.md", "missing.md", false, on), []);
});
