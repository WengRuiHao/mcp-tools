// 文件篇幅失控的軟性警示出口：write 後單檔檢查、角色 done 時整個產出檢查；統一規則見 workflow/doc-bloat-check.ts。
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { PROJECT_DOCS_DIR } from "../project-docs-store.js";
import { systemDesignSizeWarnings, SYSTEM_DESIGN_FILE } from "../system-design-size.js";
import { crossDocDuplicateWarnings, docBloatWarnings, mockupSizeWarnings, profileFor } from "../workflow/doc-bloat-check.js";
import { schemaDocFiles } from "../workflow/table-schema-check.js";

const readOptional = (p: string): Promise<string | null> => readFile(p, "utf-8").catch(() => null);

/** write 一份文件後的篇幅警示；不是受管文件回空陣列。 */
export function writeLengthWarnings(filename: string, content: string): string[] {
  const profile = profileFor(filename);
  return profile ? docBloatWarnings(content, profile) : [];
}

async function mockupFiles(dir: string): Promise<Array<{ name: string; bytes: number }>> {
  const root = path.join(dir, "sa-mockup");
  const names = await readdir(root).catch(() => [] as string[]);
  const out: Array<{ name: string; bytes: number }> = [];
  for (const name of names) {
    const s = await stat(path.join(root, name)).catch(() => null);
    if (s?.isFile()) out.push({ name, bytes: s.size });
  }
  return out;
}

/** 角色 done 時的篇幅警示（只警告，不擋交件）：SA、SD（含專案層 system-design.md）、DB 結構文件、mockup。 */
export async function lengthWarningsFor(dir: string, projectDir: string | null | undefined, roleId: string): Promise<string[]> {
  const files: string[] = roleId === "sa-analyst" ? ["01-sa.md"] : roleId === "sd-analyst" ? ["03-sd.md"] : roleId === "db-designer" ? schemaDocFiles(dir).map((f) => `TableSchema/${f}`) : [];
  const out: string[] = [];
  for (const f of files) {
    const text = await readOptional(path.join(dir, f));
    const profile = profileFor(f);
    if (text !== null && profile) out.push(...docBloatWarnings(text, profile));
  }
  if (roleId === "mockup-designer") out.push(...mockupSizeWarnings(await mockupFiles(dir)));
  if (roleId === "sd-analyst" && projectDir) {
    const sys = await readOptional(path.join(path.resolve(projectDir), ...PROJECT_DOCS_DIR.split("/"), SYSTEM_DESIGN_FILE));
    if (sys !== null) {
      out.push(...systemDesignSizeWarnings(sys));
      const sd = await readOptional(path.join(dir, "03-sd.md"));
      if (sd !== null) out.push(...crossDocDuplicateWarnings(sd, "03-sd.md", sys, SYSTEM_DESIGN_FILE));
    }
  }
  return out;
}
