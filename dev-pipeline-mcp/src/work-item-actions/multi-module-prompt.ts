import { MAX_SECTION_CHARS } from "./high-risk-prompt.js";

/**
 * 多模組專案（工作項目宣告了 modules）才附加的角色說明段落：把交件時程式會檢查的格式告訴 AI，否則第一次交件就被擋。
 * 動態附加、不動靜態說明書；每角色的動態段落（高風險＋多模組）合計不超過 MAX_SECTION_CHARS，由測試鎖定。
 */
const SECTIONS: Readonly<Record<string, string>> = {
  "sd-analyst": [
    "## 多模組專案：SD 的模組檢查",
    "這個工作項目宣告了所屬模組，交件時程式會對照專案層 module-map.md：",
    "- 動到的資料表必須屬於宣告的模組；寫別的模組擁有的表會被擋，改呼叫對方的介面。",
    "- 呼叫別的模組要寫一節「## 跨模組呼叫」，每行「- 模組.介面 v版本：用途」（例如「- 庫存.扣庫存 v1：下單時扣減」）；模組、介面、版本要在對方的對外介面清單，你的模組要登記為使用者並宣告依賴。",
    "- 屬於某條跨模組情境才寫「## 跨模組情境」，每行一個情境名稱（要存在於地圖）。",
    "- 高風險需求呼叫的介面要有契約範例（地圖「### 契約範例」），沒有會被擋。",
    "- 缺的模組、介面或範例，先用 project_doc_write 帶 section 補進 module-map.md，不要自己改版本號。",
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
