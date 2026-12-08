import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function getDataDir(): string {
  return path.resolve(process.env.ASANA_PIPELINE_DATA_DIR ?? path.join(__dirname, "..", "data"));
}

/** Directory holding this MCP's bundled reference templates (e.g. the SD spec writing/versioning rules). */
export function getTemplatesDir(): string {
  return path.resolve(__dirname, "..", "templates");
}

/** Absolute path to asana-mcp's compiled entrypoint (dist/index.js), used to spawn it as a child MCP server. */
export function getAsanaMcpEntrypoint(): string {
  const configured = process.env.ASANA_MCP_PATH;
  if (configured) return path.resolve(configured);
  return path.resolve(__dirname, "..", "..", "asana-mcp", "dist", "index.js");
}

/** Absolute path to svn-mcp's compiled entrypoint (dist/index.js), used to spawn it as a child MCP server. */
export function getSvnMcpEntrypoint(): string {
  const configured = process.env.SVN_MCP_PATH;
  if (configured) return path.resolve(configured);
  return path.resolve(__dirname, "..", "..", "svn-mcp", "dist", "index.js");
}

/** Lightweight taskGid -> absolute folder path lookup index. The actual ticket content lives inside each project's own directory (see pipeline-store.ts); only this small index stays in the MCP's own data dir. */
export function getTicketsIndexFile(): string {
  return path.join(getDataDir(), "tickets-index.json");
}

/** Per-projectDir registry of actual git version-control roots (front-end/back-end may differ), used by run_project_shell to refuse to run git commands against an unexpected/unverified repo. */
export function getGitRootsConfigFile(): string {
  return path.join(getDataDir(), "git-roots-config.json");
}

/** Per-projectDir 修訂單位（SA／SD 版本管控歷程的「修訂單位」欄）：值（可為空字串）與是否已詢問過使用者。 */
export function getRevisionUnitConfigFile(): string {
  return path.join(getDataDir(), "revision-unit-config.json");
}

/** Per-projectDir registry of SVN working copies (label/workCopyPath/connectionId) that PENDING_HUMAN_ACTIONS.html's SVN buttons operate on. */
export function getSvnWorkCopiesConfigFile(): string {
  return path.join(getDataDir(), "svn-workcopies-config.json");
}

/** Random secret the SVN write endpoints of the HTTP bridge require (embedded in the generated HTML report only, never returned by any MCP tool). */
export function getBridgeTokenFile(): string {
  return path.join(getDataDir(), "bridge-token.txt");
}

/** Append-only audit trail of every SVN write operation triggered from the report's buttons. */
export function getSvnOperationLogFile(): string {
  return path.join(getDataDir(), "svn-operations.log");
}

/** Per-absolute-path record of the content hash this MCP last wrote via write_project_file, used to detect external modification (see file-write-state.ts). Lives in this MCP's own data dir, never inside the target project. */
export function getFileWriteStateFile(): string {
  return path.join(getDataDir(), "file-write-state.json");
}

/** Where write_project_file backs up on-disk content it's about to overwrite when acknowledgeExternalChange forces past an external-modification block. Deliberately outside any target project directory (never inside projectDir/.asana-pipeline), so a conflict snapshot can never end up committed into the user's own repo by accident. */
export function getConflictBackupsDir(): string {
  return path.join(getDataDir(), "conflict-backups");
}

/** Shared git-native hook scripts (post-commit/post-merge) that install_git_hooks points a repo's `core.hooksPath` at. Deliberately outside any client project (never inside projectDir), so the hook script itself can never be tampered with by a commit into the tracked repo — see project_dev_pipeline_worktree_design memory. */
export function getGitHooksDir(): string {
  return path.join(getDataDir(), "git-hooks");
}

/** Append-only audit log of every commit/merge the git-native hooks reported, across every repo that installed them — used to spot commits that didn't go through merge_ticket_worktree (a bypass), by cross-referencing against worktree-store.ts's lastMergeCommit. */
export function getGitHookEventsLogFile(): string {
  return path.join(getDataDir(), "git-hook-events.log");
}
