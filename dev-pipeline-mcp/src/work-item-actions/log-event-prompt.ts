/**
 * 可觀測性（批次 2S-a）的說明段落：SD 的「日誌事件」、SA 的「必須查得到的業務事件」。
 * 高風險一律附加；一般需求要專案 flow.json 開了 observability 才附加。動態附加、不動靜態說明書；
 * 與其他動態段落合計不超過 MAX_SECTION_CHARS，由測試鎖定（所以要寫得精簡）。
 */
export function logEventPromptSection(): string {
  return [
    "## 可觀測性：日誌事件",
    "03-sd.md 要有「## 日誌事件」表「| 事件名 | 觸發點 | 等級 | 欄位 |」：每支 API 一列以上（觸發點寫 API 名稱）；失敗模式的痕跡要引用事件名；欄位限時間、等級、追蹤編號、事件名、業務主鍵、結果、錯誤碼、耗時。",
  ].join("\n");
}

export function logVerifyPromptSection(): string {
  return [
    "## 可觀測性：日誌事件抽查",
    "verify.md 要有「## 日誌事件抽查」表「| 事件名 | 結果 | 位置 |」：SD「日誌事件」每列各一列；結果填通過或不通過，位置寫實際記錄該事件的檔案加行號（程式會打開檔案確認含事件名）。有不通過，結論不可是 PASS。",
  ].join("\n");
}

export function businessEventPromptSection(): string {
  return [
    "## 可觀測性：必須查得到的業務事件",
    "01-sa.md 要有一節「## 必須查得到的業務事件」，每項一行：出事後哪些業務事件必須查得到（例如「訂單被取消」）；沒有就寫「不適用：理由」。",
  ].join("\n");
}
