// 各角色說明附加的「篇幅紀律」段落（SA、DB、mockup、SD 共用）。審查員的「是否寫太多」判準直接寫在審查員說明書（prompts-spec-first/reviewer.ts），不動態附加。
// 原因：呼叫者派工時額外要求的設計題、審查迴圈只會要求補內容，容易讓規格文件越寫越長；規則同 workflow/doc-bloat-check.ts。

const SPEC_ONLY: Readonly<Record<string, string>> = {
  "sa-analyst": "01-sa.md 只寫客戶看得懂的需求、畫面與操作；技術實作、設計理由、風險不寫在 SA。",
  "db-designer": "TableSchema/ 文件只留欄位、索引、使用欄位對照與關聯；設計理由寫到最終回報。",
  "mockup-designer": "mockup 只做能操作的畫面與狀態切換；不內嵌大量資料或重複樣式（單檔過大會警告）。",
  "sd-analyst": "03-sd.md 只寫規格；系統層說明（服務與模組設計、閘道與部署、測試策略、風險與限制）一律寫專案層 system-design.md。",
};

/** 角色說明附加段落；不適用的角色回 null。 */
export function lengthDisciplineSection(roleId: string): string | null {
  const spec = SPEC_ONLY[roleId];
  if (!spec) return null;
  return [
    "## 篇幅紀律（所有規格文件共通）",
    "",
    spec,
    "- 呼叫者（派工的人）額外要求的設計題，結論寫進文件時只能是規格；理由、風險、取捨一律寫到 system-design.md 或最終回報，不寫進這份文件。",
    "- 表格每格一句話（共用方法說明、錯誤碼 message 約 60 字內），業務邏輯一步一件事；同一件事只在一處說明。",
    "- 被打回修正時，一條意見落在一條規格上、就地修改原有段落，不新增長段落，新增的內容也要符合上述長度規則。",
    "- 系統會在 write 與 done 時對過長、放錯位置、重複的內容回警告（目前只警告不擋回），看到警告請精簡。",
  ].join("\n");
}
