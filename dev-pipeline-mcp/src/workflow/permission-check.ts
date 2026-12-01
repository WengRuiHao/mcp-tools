// 認證授權檢查（批次 2S-d）。純文字檢查，回傳違規逐項說明（空陣列＝合格）。
// 授權不寫死：各功能只宣告「需要哪個權限」，角色、權限指派、資料範圍都是資料，由系統內的授權模組管理。
// 專案層權限碼登記表 permission-codes.md：每行「- 權限碼｜說明」（權限碼格式「資源.動作」，小寫英數與底線，例如 order.cancel）。
// SD 每支 API 要有「**權限碼:** order.cancel」（可多個，頓號或逗號分隔，須已登記），公開 API 寫「**權限碼:** 公開：理由」。
// 只檢查有寫、格式對、已登記；權限碼是否綁對資源、授權模組實際是否攔截由審查員判斷。
import { parseSdApis } from "./sd-api-parse.js";

export const PERMISSION_FILE = "permission-codes.md";
export const PUBLIC = "公開";
export const PERMISSION_CODE_RE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
const MIN_REASON_CHARS = 4;
/** 寫死角色或身分條件的常見說法（只警告）。 */
const HARDCODED_ROLE_RE = /只有[^，。；\n]{1,15}才(?:能|可以|可)|僅限[^，。；\n]{1,15}(?:角色|部門|身分|人員|使用者)/;

export interface PermissionCode {
  code: string;
  description: string;
}

export function parsePermissionCodes(text: string): PermissionCode[] {
  const out: PermissionCode[] = [];
  for (const raw of text.split(/\r\n|\r|\n/)) {
    const m = /^\s*(?:[-*+]|\d+[.)])\s+(.+)$/.exec(raw);
    if (!m) continue;
    const parts = m[1].split(/[｜|]/).map((p) => p.replace(/[`*]/g, "").trim());
    if (parts[0]) out.push({ code: parts[0], description: parts.slice(1).join("｜") });
  }
  return out;
}

/** 寫入登記表時的警告：格式、重複、沒有說明。 */
export function permissionDocProblems(items: readonly PermissionCode[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const p of items) {
    if (!PERMISSION_CODE_RE.test(p.code)) out.push(`權限碼「${p.code}」格式不對：用「資源.動作」，小寫英文、數字、底線（例如 order.cancel）`);
    if (seen.has(p.code)) out.push(`權限碼「${p.code}」重複登記`);
    seen.add(p.code);
    if (p.description === "") out.push(`權限碼「${p.code}」沒有說明（寫「- ${p.code}｜說明」）`);
  }
  return out;
}

/**
 * SD 每支 API 的權限碼。registry 是專案層登記表的內容（null＝沒有專案目錄，不比對登記）；
 * 登記表不存在（exists=false）時，使用權限碼的 API 一律回報要先登記。
 */
export function checkSdPermissions(sdText: string, registry: { exists: boolean; codes: ReadonlySet<string> } | null): string[] {
  const apis = parseSdApis(sdText);
  if (apis === null || apis.length === 0) return [];
  const out: string[] = [];
  for (const a of apis) {
    const where = `API「${a.title}」`;
    const value = a.permission;
    if (value === null || value === "") {
      out.push(`${where}缺少 **權限碼:**（寫已登記的權限碼，例如「order.cancel」；公開 API 寫「${PUBLIC}：理由」）`);
      continue;
    }
    if (value.startsWith(PUBLIC)) {
      if (value.replace(/^公開[：:，,\s]*/, "").replace(/\s/g, "").length < MIN_REASON_CHARS) out.push(`${where}的權限碼寫了「${PUBLIC}」：要寫理由（「${PUBLIC}：理由」）`);
      continue;
    }
    for (const code of value.split(/[、,，\s]+/).filter(Boolean)) {
      if (!PERMISSION_CODE_RE.test(code)) out.push(`${where}的權限碼「${code}」格式不對：用「資源.動作」，小寫英文、數字、底線（例如 order.cancel）`);
      else if (registry !== null && !registry.codes.has(code)) {
        out.push(registry.exists ? `${where}的權限碼「${code}」不在專案層 ${PERMISSION_FILE} 登記表裡：先用 project_doc_write 登記（「- ${code}｜說明」）` : `${where}的權限碼「${code}」還沒登記：專案層 ${PERMISSION_FILE} 不存在，先用 project_doc_write 建立並登記`);
      }
    }
  }
  return out;
}

/** SD 內出現寫死角色或身分條件的說法（只警告，不擋）。 */
export function hardcodedRoleWarnings(sdText: string): string[] {
  const out: string[] = [];
  sdText.split(/\r\n|\r|\n/).forEach((line, i) => {
    const m = HARDCODED_ROLE_RE.exec(line);
    if (m) out.push(`SD 第 ${i + 1} 行「${m[0]}」像是寫死角色或身分條件：授權要資料化，改寫成權限碼，資料範圍引用授權模組的規則名稱`);
  });
  return out;
}
