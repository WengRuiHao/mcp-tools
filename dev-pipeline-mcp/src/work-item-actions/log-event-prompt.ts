/**
 * 可觀測性（批次 2S-a）的說明段落：SD 的「日誌事件」、SA 的「必須查得到的業務事件」。
 * 高風險一律附加；一般需求要專案 flow.json 開了 observability 才附加。動態附加、不動靜態說明書；
 * 與其他動態段落合計不超過 MAX_SECTION_CHARS，由測試鎖定（所以要寫得精簡）。
 */
export function logEventPromptSection(): string {
  return [
    "## 可觀測性：日誌事件與稽核事件",
    "03-sd.md 要有兩張表：",
    "- 「## 日誌事件」「| 事件名 | 觸發點 | 等級 | 欄位 |」：每支 API 一列以上（觸發點寫 API 名稱）；失敗模式的痕跡要引用事件名；欄位用固定欄位（違規時程式會列出）。",
    "- 「## 稽核事件」「| 事件名 | 對應 API | 動作 | 對象 |」：寫入類 API（POST／PUT／PATCH／DELETE）每支一列以上；不需稽核事件名寫「不需稽核」、動作欄寫理由。",
  ].join("\n");
}

export function logVerifyPromptSection(): string {
  return [
    "## 可觀測性：日誌事件抽查",
    "verify.md 要有「## 日誌事件抽查」表「| 事件名 | 結果 | 位置 |」：SD「日誌事件」「稽核事件」每列各一列；結果填通過或不通過，位置寫實際記錄該事件的檔案加行號（程式會打開檔案確認含事件名）。有不通過，結論不可是 PASS。",
  ].join("\n");
}

export function businessEventPromptSection(): string {
  return [
    "## 可觀測性：必須查得到的業務事件",
    "01-sa.md 要有一節「## 必須查得到的業務事件」，每項一行：出事後哪些業務事件必須查得到（例如「訂單被取消」）；沒有就寫「不適用：理由」。",
  ].join("\n");
}

/** 認證授權（批次 2S-d）：SD 每支 API 的權限碼。 */
export function permissionPromptSection(): string {
  return ["## 授權：權限碼", "每支 API 加「**權限碼:** order.cancel」（須先登記在專案層 permission-codes.md），公開 API 寫「**權限碼:** 公開：理由」；不要在 SD 寫死角色名稱。SA 標的敏感欄位要有「## 敏感資料處理」表「| 欄位 | 儲存方式 | 讀取權限 |」（儲存方式限加密、遮罩、雜湊，讀取權限填權限碼）。"].join("\n");
}

/** 認證授權：SA 的授權資源與動作。 */
export function authResourcePromptSection(): string {
  return ["## 授權：資源與動作", "01-sa.md 要有「## 授權資源與動作」，每項一行（例如「訂單：查詢、取消」）；全部公開就寫「不適用：理由」。另要有「## 敏感資料」表「| 欄位 | 等級 |」（等級：個資、金流、憑證、機密），沒有就寫「不適用：理由」。"].join("\n");
}

/** 模組下線類型（itemKind=decommission）的 SA 說明。只在這個類型附加，不佔其他角色的字數預算。 */
export function decommissionSaPromptSection(moduleName: string | undefined): string {
  return [
    "## 模組下線：SA 要寫什麼",
    `這是模組${moduleName ? `「${moduleName}」` : ""}下線工作項目。01-sa.md 要有「## 下線範圍與理由」（範圍、為什麼下線），以及「## 資料處理」二選一：「移交給 <模組>」，或「封存後刪除」並寫明備份方式（不可逆；不接受留著不管）。用 decommission_check 看影響清單；仍有依賴方、介面使用者、進行中功能或待處理請求就不能進 SD 確認。`,
  ].join("\n");
}
