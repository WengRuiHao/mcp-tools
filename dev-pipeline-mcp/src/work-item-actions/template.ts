import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WorkItemActionError, need, okReply, type ToolReply } from "./common.js";
import type { WorkItemArgs } from "./schema.js";

/** template 動作可取的範本：名稱對應引擎自帶的 docs/sasd-standard 檔案（不依賴專案目錄）。 */
export const TEMPLATE_FILES = {
  sa: "SA-範本.md",
  sd: "SD-範本.md",
  "shared-api": "共用元件規格-範本.md",
  "table-schema": "資料表結構文件-範本.md",
  "system-er": "系統ER圖-範本.md",
  "mockup-states": "mockup-狀態切換範例.html",
  "er-source": "er-src/orders_master.mmd",
  "system-er-source": "er-src/system-er.mmd",
} as const;
/** 二進位範本：不回傳全文，只回傳引擎端的檔案路徑與大小，由呼叫端複製使用。 */
export const BINARY_TEMPLATE_FILES = { "sa-docx": "SA-空白範本.docx" } as const;
export type TemplateName = keyof typeof TEMPLATE_FILES | keyof typeof BINARY_TEMPLATE_FILES;
export const TEMPLATE_NAMES = [...Object.keys(TEMPLATE_FILES), ...Object.keys(BINARY_TEMPLATE_FILES)] as TemplateName[];

const STANDARD_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "docs", "sasd-standard");

/** 取範本全文：範本是已通過各項檢查的合格樣本，照結構改寫內容即可。 */
export async function handleTemplate(a: WorkItemArgs): Promise<ToolReply> {
  const { template } = need("template", a, ["template"]);
  if (template === "sa-docx") return binaryTemplateReply(template, BINARY_TEMPLATE_FILES[template]);
  const file = TEMPLATE_FILES[template];
  if (!file) throw new WorkItemActionError(`未知的範本「${template}」，可用：${TEMPLATE_NAMES.join("、")}`);
  let content: string;
  try {
    content = (await readFile(path.join(STANDARD_DIR, file), "utf-8")).replace(/\r\n/g, "\n");
  } catch {
    throw new WorkItemActionError(`讀不到範本檔「${file}」（引擎安裝不完整）；請回報給維護者，先依角色說明的結構自行撰寫。`);
  }
  const sdNote = template === "sd" ? " SD 的目錄每項都要是錨點連結（[標題](#錨點)）；共用回應與錯誤碼表頭只用 HTTP｜code｜message 三欄且不被空行切斷；頂層章節只能是版本管控歷程、目錄、規格說明、流程圖、API 說明，系統層說明（新服務設計、建置與閘道、部署與金鑰檔、初始化 SQL、測試策略、風險與限制）改寫到專案層文件 system-design.md（project_doc_write，每個功能或服務一個「## 標題」段落），SD 內必要時用一句話加連結指向它。system-design.md 只放系統層說明（系統與模組組成、呼叫關係、設定與金鑰機制、閘道與部署、系統層風險與限制），不放這次需求才有的檔案清單、禁動清單、驗證任務清單、測試案例對照、數值的理由敘述，也不放與 SD／SA 重複的業務邏輯與判定表；更新時先用 project_doc_read 帶 section 讀既有段落、就地修改，過時內容刪除，不寫歷程與「為什麼這樣定」；單一段落超過約 150 行或整份超過約 24KB 會收到 systemDesignWarnings。前端功能與 API 對應表的「成功時」「失敗時」每格一句話、結果導向（目標 40 字內，超過 60 字擋回），畫面細節由 SA 與 API 說明承載。" : "";
  const versionNote = template === "sa" || template === "sd" ? " 版本管控歷程只留本工作項目的一列（被打回或來回修改時改同一列，不新增 0.2、0.3），修訂說明一句話、60 字內、不寫審查或打回等流程用語；修訂單位填 work_item get 回傳的 revisionUnit，空字串就留空，不要自行填任何名稱（範本的修訂單位留空）。" : "";
  const sharedNote = template === "shared-api" ? " 共用元件規格存放在專案目錄 .dev-pipeline/shared-components/<元件名稱>/（與 work-items 同層，用 write_project_file 寫入），不放 project-docs，不動規格總索引；引用它的 SD 只寫規格名稱，不寫這個路徑。" : "";
  const saNote = template === "sa" ? " 同一張截圖不可引用兩次，每個畫面狀態要有自己的截圖；附圖前要實際打開確認圖與旁邊文字一致。" : "";
  return okReply({ template, content, note: `這是已通過系統檢查的合格樣本：照它的章節、表頭與格式，把內容換成這次需求。${sdNote}${sharedNote}${versionNote}${saNote}` });
}

async function binaryTemplateReply(template: string, file: string): Promise<ToolReply> {
  const filePath = path.join(STANDARD_DIR, file);
  let size: number;
  try {
    size = (await stat(filePath)).size;
  } catch {
    throw new WorkItemActionError(`讀不到範本檔「${file}」（引擎安裝不完整）；請回報給維護者。`);
  }
  return okReply({ template, path: filePath, sizeBytes: size, note: "這是 Word 二進位檔，不回傳全文：請用檔案工具把它複製到目標位置（不要直接修改此路徑的原檔），再依 SA 標準填寫內容。範本已去除公司資訊、logo 與截圖，目錄需在 Word 內更新功能變數。" });
}
