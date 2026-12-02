import { MAX_SECTION_CHARS } from "./high-risk-prompt.js";

/**
 * 多模組專案（工作項目宣告了 modules）才附加的角色說明段落：把交件時程式會檢查的格式告訴 AI，否則第一次交件就被擋。
 * 動態附加、不動靜態說明書；每角色的動態段落（高風險＋多模組）合計不超過 MAX_SECTION_CHARS，由測試鎖定。
 */
const SECTIONS: Readonly<Record<string, string>> = {
  "sa-analyst": [
    "## 多模組專案：SA 的能力宣告",
    "本功能完成了某模組的必備能力，寫「## 完成的能力」（每行「- 模組.能力」；須已在模組地圖該模組「### 能力」登記，且模組是你宣告的）；最終驗收通過後自動標為已完成。",
  ].join("\n"),
  "sd-analyst": [
    "## 多模組專案：SD 的模組檢查",
    "交件時對照專案層 module-map.md：",
    "- 動到的資料表要屬於宣告的模組（只有擁有者能寫）；別的模組的表改呼叫其介面。",
    "- 呼叫別的模組寫「## 跨模組呼叫」，每行「- 模組.介面 v版本：用途」；模組、介面、版本要在對方介面清單，並登記為使用者、宣告依賴。",
    "- 屬於跨模組情境寫「## 跨模組情境」（名稱須在地圖）；依賴別的模組的能力寫「## 依賴能力」（每行「- 模組.能力」），未完成會擋住 SD 確認。",
    "- 高風險需求呼叫的介面要有契約範例。缺的先用 project_doc_write 補進地圖，不要自己改版本號。",
  ].join("\n"),
  tester: [
    "## 多模組專案：情境端到端測試",
    "SD 若寫了「## 跨模組情境」，每個情境都要有一個標題含情境名稱的「## 測試：…情境名稱…」項目（端到端整合測試），並在標題下寫「**對應需求：** R1」；缺的會擋住交件。",
  ].join("\n"),
};

export function multiModulePromptSection(roleId: string): string | undefined {
  return SECTIONS[roleId];
}

export const MULTI_MODULE_ROLE_IDS: readonly string[] = Object.freeze(Object.keys(SECTIONS));
export { MAX_SECTION_CHARS };
