# 工具完整說明

> 這份內容原本在 [README](../README.md) 的「提供的工具」表，為了讓 README 保持精簡而搬到這裡，內容未刪減。文中「見下方…」「見…一節」指的是 [FLOW.md](FLOW.md) 與 README 的對應章節。
> 注意：`svn_*` 工具已不在本 MCP（2026-11 起），SVN 讀取請直接使用 svn-mcp。
> 每個工具的參數與行為也寫在工具自己的 description 裡，那份才是權威來源。

| 工具 | 用途 |
|---|---|
| `get_pipeline_overview` | 取得整條流程說明（第一步一定先呼叫）。預設只回傳核心流程（約 7.5K 字），其餘情境用 `section` 取：`setup`（第一次設定問答）、`appendix-a`（子任務派工）、`appendix-b`（換 session 接手）、`appendix-c`（測試員回報）、`all`（全部） |
| `get_role_prompt` | 取得分析師／規格撰寫者／工程師／驗證師／測試工程師其中一個角色的職責說明（`spec-writer` 只有 `sdMode: "self-generated"` 才需要；`tester` 每張票都會經過，是 `verifier` 判 PASS 之後、人類最終確認之前新增的一階）。帶 `projectDir`（或 `taskGid` 反查）時，若 `<projectDir>/.pipeline/roles/<role>.md` 存在（舊位置 `.claude/pipeline-roles/` 也讀得到，新位置優先），內容會附加在通用說明後面當作專案專屬補充規則（衝突時以補充規則為準），讓各專案自己的開發步驟、路徑慣例、驗證方式不必改 MCP 程式碼。專案登記的 test capability 為 `none` 時，`engineer` 說明省略自動化測試詳細規則（由 `projectDir` 反查，查不到或設定不一致則維持完整說明）。帶 `taskGid` 且票單有 `project_gid` 時，規格撰寫者／工程師／驗證師說明只保留該專案 `sdMode`／`specOrder` 適用的分支，自動化測試設定也改用 gid 精準查；任何一項查不到就回完整說明。每個角色說明末端附「一次載入所需工具」：一行可貼上的 `ToolSearch` 查詢（`select:mcp__dev-pipeline-mcp__…`）與不該自己呼叫的使用者專屬工具。選填 `forSubagent: true`（2026-10-28 起，需帶 `taskGid`）會在最前面加上派工簡報（由票單狀態自動帶入 taskGid／projectGid／projectDir／票號／stage／sdMode／nextAction、該角色的寫入目標與必填欄位、環境陷阱、回報格式），整段當子代理人 prompt；查不到票單時回傳 `success: false` |
| `get_project_rules` | 取得專案自己定義的開發規則（`.pipeline/roles/all.md` 共通規則、有哪些角色專屬規則檔、有沒有分析關卡）。**不走票單流程、單純要在某個專案寫程式碼時，開始前先呼叫這個**；走票單流程時 `get_role_prompt` 已自動附上。`projectDir`／`taskGid` 擇一 |
| `list_rule_history` | 列出專案規則檔（`.pipeline/` 底下）的歷史快照；不帶 `file` 列出有快照的檔案，帶 `file` 列出該檔案的快照（新到舊） |
| `restore_rule_file` | 把規則檔還原成某個快照；還原前會先把目前內容存成快照，所以還原本身也能反悔 |
| `prepare_project` | 開工準備（取代逐個 `project_config` resolve）：一次回傳預設 Asana 專案、`projectDir`、SA/SD 設定、git 根目錄，缺項列在 `missing`（附要問你的說明）；只讀、不登記任何東西。處理票單開頭呼叫一次即可。回傳頂層 `server`（`builtAt`／`startedAt`／`pid`／`version`）可確認 MCP 程序是否已重連載入新 build：`builtAt` 比你剛 build 的時間舊就是還沒重連 |
| `project_config` | 專案層級設定的單一入口：`project_config({ kind, action: "resolve" \| "register", ... })`（2026-10-27 起取代原本 7 組 `resolve_*`／`register_*`，舊工具名稱不再提供）。`kind` 與各自欄位：
`default_project`（resolve `{cwd}`；register `{workspaceGid, projectGid, projectName, cwd}`；帶 `cwd` 時依工作目錄各自登記、往上找最近一層，不借用別的目錄的預設；不帶 `cwd` 才讀舊的全域單一值）、`project_dir`（`{projectGid}`／register 加 `projectDir`；Asana 專案 → 程式碼目錄，沒有 `gates.json` 時回傳 `gatesHint`）、`sasd_config`（`{projectGid}`／register `{projectGid, saRoot, sdMode, sdRoot?, svnConnectionId?, sdOutputPath?, specOrder?}`；`external`/`self`（或 `saRoot` 是 SVN 真實路徑）一定要帶 `svnConnectionId`，會真的驗證 SVN 連線、並確認 `saRoot`／`sdRoot` 存在於該 repo（正斜線、相對於 repo 根）才登記成功；`self-generated` 還要額外登記 `specOrder`（`spec_first`/`code_first`））、`legacy_test_profile`（`{projectGid}`／register 加 `legacyTestProfile`；是否套用測試工程師說明書的「老舊系統測試」章節，預設 `false`，只有使用者明確告知才登記為 `true`，不自動偵測）、`test_capability`（`{projectGid}`／register 加 `mode`（`modern`/`legacy_junit4`/`none`）、`note?`；工程師階段能不能寫自動化測試、用哪套工具鏈，測試工程師階段依此決定要不要重跑工程師補的測試）、`git_roots`（`{projectDir}`／register 加 `gitRoots:[{label,path}]`；專案目錄實際的 git 版控根目錄，可前後端分開）、`svn_workcopies`（`{projectDir}`／register 加 `workCopies:[{label,workCopyPath,connectionId}]`；SVN 工作副本，登記前會驗證；**只存設定，不能修改 SVN**，上傳/更新/刪除只能由使用者在報告網頁上按按鈕）、`revision_unit`（`{projectDir}`／register 加 `value`（可為空字串＝留空，也算已詢問）；這套系統 SA／SD 版本管控歷程的「修訂單位」，每套系統問使用者一次，`work_item create` 尚未登記時回 `needsInput` 不建立；`work_item get` 回傳 `revisionUnit`，版本歷程最後一列的修訂單位必須等於它）。resolve 找不到（`found:false`）時多數 kind 回傳 `needsInput` 與 `instructions`；缺欄位時錯誤訊息會指出是哪個 `kind`／`action` 缺什麼 |
| `list_pending_tickets` | 列出某個 Asana 專案尚未處理完成的票單；可只列指派給自己的票（`onlyAssignedToMe` 參數或 `.pipeline/settings.json`）；附上 `awaitingConfirmation`（AI 已 PASS、還卡在使用者自測這關的舊票）、`needsHumanReview`（連續 FAIL 已達門檻）、`contentChangedList`（先前處理過、Asana 內容後來又被改過**或使用者主動要求重新確認**的票）、`manualActions`（有待使用者手動處理事項的票），一般待處理清單裡也會標記 `humanRejected: true`（人類打回、需比照 AI 驗證師 FAIL 處理的票）、`humanRequestedReanalysis: true`（使用者在網頁上勾了「請 AI 優先處理」，這次批次一定要處理，見 `request_reanalysis`）。**帶 `projectName` 會把這七類整份寫進互動網頁 `PENDING_HUMAN_ACTIONS.html`**（見下方說明）。可用 `dueOn`（`today`／`overdue`／`today_or_overdue`／`YYYY-MM-DD`）、`search`（2026-10-28 起：票號完全相等或標題包含此字串，不分大小寫）與 `limit` 縮小一般待處理清單：只作用在 `tickets`，需要使用者看的清單（待確認、待確認規格、卡住、手動待辦、未 commit）與 `PENDING_HUMAN_ACTIONS.html` 不受影響；帶了 `dueOn` 會排除沒有到期日的票；超過 `limit` 會附 `truncated`／`totalMatched`／`truncatedNote`，不會悄悄截斷。**快取**：同一專案 60 秒內重複呼叫會用 asana-mcp 的快取（約 0.03 秒，強制重抓約 7～18 秒），回傳會多 `boardFromCache: true` 與 `boardAgeSeconds`；帶 `refresh: true` 強制重抓。60 秒內才在 Asana 改的指派或到期日可能還看不到；快取失敗會自動退回強制重抓。只想重寫報告時帶 `reportOnly: true`（須同時帶 `projectName`）：照常抓資料、寫報告，回傳只留 `pendingActionsReportPath` 與各類數量，不含票單明細；`awaitingConfirmation`／`awaitingSpecConfirmation` 有項目時仍附完整明細；回傳頂層也有 `server`（同 `prepare_project`） |
| `get_ticket_snapshot` | 抓票單內容＋留言，寫入追蹤檔案；可帶 `confirmProjectDir: true` 於同一次呼叫確認程式碼目錄（檢查與寫入跟 `advance_ticket_stage project_dir_confirmed` 共用，已在該階段或更後面不倒退、重複呼叫冪等；不帶則維持純讀取）；子任務自動偵測（讀 Asana `parent` 欄位）。可帶 `projectGid`，會記錄在票單狀態的 `project_gid`，讓 `nextAction` 與角色說明能依專案的規格模式／測試設定精準化；舊票單要等下一次帶 `projectGid` 的快照才會補上 |
| `relocate_ticket_project` | 修正 `get_ticket_snapshot` 第一次呼叫 `projectName` 傳錯時，這張票（連同巢狀子任務）的本機追蹤資料夾要一併搬到正確的專案名稱底下；只改本機資料夾標籤，不會也不能改 Asana 上這張票實際所屬的專案 |
| `get_ticket_activity` | 取得票單完整活動時間軸（留言＋系統事件＋附件，依時間排序）；使用者說「查看測試員回報的測試狀況」時用這個 |
| `download_ticket_attachment` | 下載某個附件到本機暫存檔（`attachmentGid` 來自 `get_ticket_activity`） |
| `read_project_sd_doc` / `write_project_sd_doc` | 讀寫「自維護」SD 文件（`self-generated` 專用），寫在 `sdOutputPath` 真實本機檔案；`sdOutputPath` 登記的是目錄（一支功能一份規格）時帶 `fileName` 指定目錄底下那一份，`fileName` 只能是檔名 |
| `get_sd_spec_template` / `get_sd_spec_versioning_rules` | SD 規格撰寫範本／版更規範，寫入前應先呼叫其中之一 |
| `get_test_engineer_guide` | 取得測試工程師說明書：通用測試框架／報表測試／老舊系統測試三章檢查清單，另有第五章「測試證據」（`record_test_evidence` 做法、測試層級、機密遮蔽、假資料標註、Excel/PDF 截圖），供設計測試案例、跑手動/情境測試時查，跟驗證師角色的規格/程式碼交叉核對是不同用途 |
| `get_recent_commits` | 查某目錄最近的 git commit |
| `read_project_file` / `write_project_file` / `list_project_dir` / `search_project_text` | 讀寫/搜尋專案檔案（限 `projectDir` 範圍內）；偵測外部修改，見下方安全限制。`write_project_file` 預設整份覆寫（`content`），小改動用 `mode: "replace"` 帶 `oldString`／`newString`（2026-10-28 起）：`oldString` 須恰好唯一匹配，找不到或多處匹配回錯誤且不寫入，檔案須已存在，換行自動配合檔案的 CRLF／LF。`search_project_text`（不分大小寫，可 `useRegex`）選填 `path`（只搜某個子目錄）與 `fileExtensions`（只搜這些副檔名），回傳結構化的 `matches`（`file`／`line`／`text`）與 `truncated`／`timedOut`／`limit`／`note`；只搜預設副檔名白名單，略過 `node_modules`、`.git`、`dist`、`build`、`target` 等目錄，上限 200 筆／2000 個檔／5 秒，`truncated: true` 不代表結果是全部。`read_project_file` 可用 `startLine`／`endLine` 讀指定行範圍；沒帶範圍且超過 40,000 字時在行尾截斷，並回 `truncated`／`totalChars`／`totalLines`／`returnedLines`／`truncatedNote`，**被截斷時不可據此整份覆寫檔案** |
| `run_project_shell` | 跑 shell 指令；git 指令會驗證版控根目錄，見下方安全限制。stdout、stderr 各自超過約 12,000 字時保留開頭 3,000 與結尾 9,000 字（錯誤通常在結尾），中間以「輸出共 N 字，省略中間 M 字」標記，並回 `truncated`／`originalChars`；沒超過時回傳形狀不變。執行環境是 **Windows PowerShell 5.1**（`-NoProfile`，2026-10-28 起寫進工具說明）：不支援 `&&`／`||`（用 `;` 串接）、原生指令別用 `2>&1`、無 BOM 的 `.ps1` 含中文會亂碼。預設逾時 60000 ms，可用 `timeoutMs` 調高（上限 600000）；非零結束碼、逾時或輸出過大時仍回傳已收集的 stdout／stderr 與 `exitCode`，逾時另帶 `timedOut: true`。git 驗證被拒時的訊息會說明實際檢查的目錄（驗證只看指令最開頭的 `Set-Location`）與改寫方式 |
| `get_ticket_status` / `advance_ticket_stage` | 讀取/更新票單追蹤狀態，附 `sync_flags`/`needs_human_review`/`external_changes`（當場重新讀磁碟比對，抓繞過 MCP 的手動修改）；`verdict`（驗證師或測試工程師的結論，兩者共用同一個欄位跟同一組 `consecutive_fail_count`）、`confirmation`（使用者自測＋審視 code）、`verifier_root_cause`（FAIL 根因，供自動路由）是分開的欄位。`verdict: "FAIL"` 時 `rootCause` 必填（`"analysis"`/`"implementation"`），並會機械式維護 `consecutive_fail_count`（FAIL 累加/PASS 歸零）、清空人類確認。`stage` 新增 `"tested"`（`"verified"` 之後、人類最終確認之前）。`get_ticket_status` 的 `test_evidence` 是精簡摘要（筆數、整體 `test_level`、每筆 `featureName`/`fileKind`/`testLevel`/`usesFakeData`/`pendingManualScreenshot`）。`advance_ticket_stage` 推進到 `tested` 時，沒有任何測試證據或沒記錄過 `testLevel`（或宣告有產出 Excel/PDF 卻沒有 excel/pdf 證據）會被拒絕。`get_ticket_status` 另回傳 `nextAction`（`summary`／`blockedBy`／`suggestedTools`）：由程式依票單狀態算出下一步與目前被什麼擋住，對齊真實把關；取不到專案的 SD 模式時，規格相關建議只寫「依專案設定」，不猜。`advance_ticket_stage`、`record_confirmation`、`record_spec_confirmation`、`record_sasd_check`、`request_reanalysis` 預設只回精簡狀態（`stage`／`verdict`／`needs_human_review`／`consecutive_fail_count`／`nextAction` 等，約 500 字），帶 `verbose: true` 取得完整狀態；網頁勾選用的 HTTP bridge 回傳格式不變；2026-10-28 起：`get_ticket_status` 預設回精簡狀態（不含 `history` 與 `sync` 雜湊），帶 `verbose: true` 才回完整；`advance_ticket_stage` 的 `verdict` 只能在 `verified`／`tested` 階段帶（其他階段被拒絕）；目標 artifact（01～04）被外部修改過（雜湊不符）會被擋，須先 `read_ticket_artifact` 再 `resync_ticket_artifact`；`self-generated` 專案缺「確認過的 SD 草稿」或「不需 SD」紀錄時，`spec_first` 擋 `implemented`、`code_first` 擋 `verified` |
| `write_ticket_artifact` / `read_ticket_artifact` | 讀寫追蹤目錄下的分析/實作/驗證/測試檔案（2026-10-28 起：`read_ticket_artifact` 成功回 `filePath` 與 `content`，失敗回 `success: false`、`reason`（`not_found`／`no_ticket_dir`／`invalid_path`／`read_error`）與 `message`，跳出追蹤目錄的路徑逃逸會被拒（`invalid_path`）；`write_ticket_artifact` 成功回傳含絕對路徑 `filePath`；寫入支援 `mode`：`overwrite` 預設整份覆寫、`append` 接在後面、`replace` 以 `oldString`/`newString` 局部取代〔須恰好出現一次，自動配合 CRLF/LF〕，關卡一律對套用後的完整內容檢查，append/replace 的 `summary` 可省略）；寫 02/03/04 時 `syncNote`/`manualActions` 都必填（`manualActions` 可以是空陣列，04 的話裝測試工程師判不出來、只能列出來提醒人工的 `needs_manual_check` 項目）。**寫 04-test.md 另必填 `producesOfficeFiles` 與 `testLevel`**，且 `test_evidence` 至少 1 筆、內文有標題含「測試證據」的一節、提及每筆證據的功能名稱與宣告的 `testLevel`、`testLevel` 等於證據中最高層級（`producesOfficeFiles: true` 時另需至少 1 筆 excel/pdf 證據），否則拒絕；仍待使用者截圖的 Excel 證據會自動併入 `manualActions` |
| `record_test_evidence` | 測試工程師記錄一筆測試證據（見下方「測試證據」一節）：把證據檔複製備份到 `<票單目錄>/test-evidence/<功能名稱>/`（假資料放 `【假資料】<功能名稱>/` 並加 `_假資料` 後綴，每筆只存一個檔案），寫進 `status.json` 的 `test_evidence`。參數：`taskGid`、`featureName`、`fileKind`（`excel`/`pdf`/`api-call`/`test-report`/`db-state`）、`testLevel`（`unit-mock`/`integration-db`/`live-api`）、`sourceFile`、`usesFakeData`，選填 `testSource`、`markedFile`、`fakeDataMarked`、`screenshotPaths`、`note` |
| `resync_ticket_artifact` | 把 01/02/03/04 其中一份檔案「現在磁碟上的實際內容」重新雜湊、寫回 `sync.*_hash`——給直接手動改過追蹤檔案（沒走 `write_ticket_artifact`）之後，用最低成本同步雜湊記錄，不用跑完整流程；也能順便回填舊票的 `manualActions` |
| `resolve_manual_action` | 把某張票單 `manualActions`（02/03/04 皆可）裡「使用者確認已經處理完」的一項移除（文字精確比對），不用整份陣列重新宣告一次 |
| `record_sasd_check` | 記錄這張票有沒有對應 SA/SD；沒呼叫過會擋下 `01-analysis.md` 的寫入 |
| `record_confirmation` | 記錄結案前唯一一關人類確認——使用者自己的實測＋程式碼品質審視結果（`confirmed`/`note`），只能在 `tested` 階段之後呼叫；`confirmed: true` 才會讓票單真正離開 `awaitingConfirmation`、算結案 |
| `record_spec_confirmation` | 記錄「規格草稿定案」關卡的確認結果（僅 `sdMode: "self-generated"`），只能在 `sd_drafted` 階段之後呼叫；`confirmed: true` 才會解鎖 `advance_ticket_stage` 繼續推進——`specOrder: "spec_first"` 解鎖推進到 `implemented`，`"code_first"` 解鎖推進到 `verified`；`confirmed: false` 打回、清空紀錄等重新產出。**`sdNotRequired: true` + `userInstruction`**（2026-10-28 起）：使用者明確表示本票不需要 SD 時才可用，`userInstruction` 必填、記使用者原話，可在 `analyzed` 或 `sd_drafted` 呼叫，**AI 不可自行決定**；其餘規則見「SA/SD 規格四種模式」 |
| `request_reanalysis` | 標記某張票「使用者要求優先重新確認」（`human_requested_reanalysis`），2026-09-17 新增。純資料操作，**不會觸發任何實際分析**——旗標會在下一次任何 AI 對這張票呼叫 `get_ticket_snapshot` 時自動清除；你自己呼叫這個工具之後應該直接接著處理這張票，不要把旗標留給別人 |
| `create_ticket_worktree` | 為一組票單建立獨立 git worktree（見「多票單／多 AI 併行處理」），已存在對應 worktree 時冪等回傳既有資訊；自動處理 Eclipse `.project` 撞名問題 |
| `join_ticket_worktree` | 把另一張票單併入既有的 worktree 分組，之後這個 worktree 的合併/清除都要等這些票單全部確認結案 |
| `get_worktree_status` | 查詢 worktree 真實改動的檔案（`git status --porcelain` ＋跟 `baseCommit` 的 diff 聯集，涵蓋已 commit 但未合併的異動）跟來源分支是否領先（決定要不要 rebase） |
| `merge_ticket_worktree` | 需要才 rebase、合併回來源分支（只更新本機分支，不自動 push），worktree 不會被刪，衝突時停在中間狀態不自動選邊 |
| `abandon_ticket_round` | 中斷一輪還沒合併的 worktree 工作：安全 commit 目前異動後標記中斷，不刪除 worktree/分支 |
| `finalize_ticket_worktree` | 併入的票單全部確認結案後清除 worktree 資料夾＋分支；`dryRun` 預設 `true` |
| `list_worktrees` | 列出所有登記中的 worktree，並跟 git 自己的 `worktree list` 交叉比對出對不起來的項目 |
| `install_git_hooks` | 幫 `projectDir` 已登記的 git 根目錄裝 `post-commit`/`post-merge` 原生 hook（防繞過核心防線，觸發時也會局部重整對應的 `PENDING_HUMAN_ACTIONS.html`），詳見「多票單／多 AI 併行處理」一節 |

## work_item（非 Asana 的規格先行工作項目）

**文件篇幅警示（SA、SD、資料表結構文件、mockup 共用）**：`write` 回 `lengthWarnings`、角色 `done` 回 `warnings`，只警告不擋。規則見 `src/workflow/doc-bloat-check.ts`：整份過長（SD 約 48KB／每支 API 40 行加 60 行基本；SA 約 40KB／450 行；資料表結構文件約 40KB／600 行；mockup 單一 html 約 150KB）、表格儲存格過長（SD 共用方法「說明」與錯誤碼 message 約 60 字、業務邏輯每步約 100 字；資料表結構文件欄位「說明」約 60 字；SA 表格約 120 字）、標題放錯位置（理由／風險／取捨／測試策略／審查過程等）、同一段文字重複。sd-analyst `done` 時另外檢查專案層 `system-design.md` 是否超過約 24KB。SA、DB、mockup、SD 角色說明附「篇幅紀律」段落，審查員說明附「篇幅審查」（判斷是否寫太多，建議打回要求精簡）。另外：`03-sd.md` 與 `system-design.md` 有逐字重複的行時，sd-analyst `done` 會警告；`project_doc_write` 寫 `system-design.md` 時，若寫入後超過 24KB 且比現有內容更大會被擋下（縮小或不變放行）。另外：`03-sd.md` 與 `system-design.md` 有逐字重複的行時，sd-analyst `done` 會警告；`project_doc_write` 寫 `system-design.md` 時，若寫入後超過 24KB 且比現有內容更大會被擋下（縮小或不變放行）。

**規格同步與共用元件（2026-12-16 回饋，見 `docs/mcp-feedback-2026-12-16.md`）**：
- `done` 的 `warnings`（只警告不擋）：SD 交件時，每支 API 缺「請求範例／成功回應範例／失敗回應範例」任一個會點名（`src/workflow/spec-sync-check.ts`）；SA 交件時，`sa-images/` 有截圖比 `sa-mockup/` 最新 html 還舊會列出檔名，提醒重截。
- `template` 新增 `shared-api`（共用元件規格範本）：被多個功能共用的 API 另寫一份，章節順序固定為版本管控歷程、循序圖、說明、共通格式、API 說明，只留契約。共用規格固定存放在專案目錄 `.dev-pipeline/shared-components/<元件名稱>/`（與 `work-items` 同層），用 `write_project_file`／`read_project_file` 讀寫，不放 `project-docs/`、不動規格總索引；SD 內只寫規格名稱，不寫這個路徑（SD 禁止出現 `.dev-pipeline`）。
- `render kind=html` 的 `src` 可在檔名後加 `#狀態名稱`（例如 `sa-mockup/order.html#failed`）切換 mockup 狀態再截圖；Playwright 內建瀏覽器沒下載時自動改用本機 Chrome 或 Edge，也可用環境變數 `DEV_PIPELINE_BROWSER_PATH` 指定瀏覽器執行檔。
- 以角色說明處理、沒有程式檢查的項目：跨服務呼叫的被呼叫端要有規格、呼叫端與共用規格輸入逐欄對照、SD 對程式（外層回應欄位、錯誤碼文字、HTTP 狀態）抽查、規則變更同步 SD 與 `system-design.md`、分派代理人時限定改檔方式並回報偏離。這些需要讀程式碼判斷，由 SD 分析師與規格驗證師負責。

**變更需求模式（`create` 帶 `basedOn`）**：同一個功能後來又有新增或變更需求時，開新的工作項目承接既有項目，在原文件上增修，而不是從空白重寫。
- `basedOn` 填同專案的工作項目編號，建立時把來源的 `01-sa.md`、`03-sd.md`、`sa-images/`、`sa-mockup/`、`TableSchema/`、`flow.mmd`／`flow.png` 複製進新目錄；來源的 `02-db.sql`、`02-db.md`、`sa-notes.md` 以唯讀參考名（`02-db.inherited.sql`、`02-db.inherited.md`、`sa-notes.inherited.md`）放入；過程紀錄（impl／verify／test／evidence／status／索引）不複製。`status.based_on` 記錄承接來源、版次、承接當下各文件版本管控歷程列數與來源雜湊。
- 版本管控歷程：承接來的列原樣保留，SA／SD 必須新增剛好一列（列數 ≤ 承接列數 + 1，且至少 + 1）；資料表結構文件與系統 ER 圖只准 + 1，沒動到的不用改。沒有 `basedOn` 時維持「同一工作項目只留一列」。
- DB：新的 `02-db.sql` 只寫本次異動；來源建表腳本裡的資料表視為既有資料表，`TableSchema/` 維持累積全貌，系統 ER 圖「本次新增」只標新表。
- 角色說明（mockup／SA／DB／SD）自動附「承接案」段落；`承接案的 `status.kind` 由系統寫成 `"change"`（不開放 `itemKind` 單獨給），`get` 回 `itemKind: "change"`與 `basedOn`（來源、版次、`mockupChanged`、與來源完全相同的檔案 `unchangedFromSource`、承接後 SA 不再引用的圖 `unreferencedImages`、SA／SD 章節差異 `changeSummary`，其中 `modifiedDetail` 含各修改章節新增／刪除的行數）。審查員說明書附「承接案審查」段落（以 `changeSummary` 為審查重心、判斷是否破壞來源內容）。mockup 確認關卡維持人工，`mockupChanged` 只當提示。`deliver` 在承接案只輸出 SA 有引用的圖，新版不再引用的舊圖不交付。
- 來源未最終驗收會回 `basedOnWarnings`；來源已被承接並驗收的要改承接最新的；來源有進行中的承接案時擋下。不能搭配 `itemKind`。
- 承接案最終驗收通過後，來源 `status.superseded_by` 指向新項目：`get` 顯示 `supersededBy`、索引提示、`deliver` 拒絕輸出來源（請改對新項目輸出累積版）。

單一工具，以 `action` 分派：`create`、`get`、`role_prompt`、`set_scope`、`write`、`attach`、`render`、`done`、`confirm`、`verdict`、`update_requirement`、`record_decision`、`template`、`deliver`、`project_doc_read`、`project_doc_write`、`decommission_check`、`allocate_migration`、`abandon`（後面幾個是高併發設計層用的，見下方「高併發設計層」一節）。Asana 票單一律拒絕並轉介既有 Asana 工具。`confirm` 的 `by:"agent"` 只有關卡解析為 auto 且審查申報通過才成功；`final-acceptance` 與 manual 關卡只接受 `by:"human"`。參數與行為以工具自己的 description 為準。

### 高併發設計層（`work_item` 的 highRisk 與三個專案開關）

> **適用範圍**：這一節的所有機制（`highRisk`、`multiModule`、`observability`、`authorization`、專案層文件、下線與事後檢討類型、`abandon`）**只適用於沒有 Asana 問題單的情境**，也就是用 `work_item`（規格先行流程）進行**全新建置、既有系統增修、翻新**時。Asana 問題單流程（`get_pipeline_overview`、`dev-pipeline` skill、票單的分析師／工程師／驗證師）完全不受影響，不會用到這裡的任何檢查、開關或專案層文件。三種情境對應 `work_item` 的建立參數：全新建置＝`baseline:"greenfield"`；既有系統增修＝`baseline:"brownfield"`；翻新＝既有系統加 `renewal:true`（翻新案不替使用者猜風格與技術，`styleSource`、`techSource` 要明確給）。

在原本「單一功能」的規格先行流程上，往上加「模組」與「系統」兩層，並把高併發、高風險的要求做成**有條件才啟用**的疊加層：所有檢查都由「文件欄位規格 ＋ 程式機械檢查 ＋ 少數必須使用者本人確認的點」組成。程式只能檢查「有寫、格式對、對得上、檔案存在」，數字合不合理、取捨選對沒仍靠審查員與使用者。

**開關（什麼情況啟用什麼）**

| 開關 | 設在哪裡 | 啟用的檢查 |
|---|---|---|
| `highRisk` | `work_item` 的 `create`／`set_scope` 參數（預設 false，SA 確認後鎖定） | 非功能需求、DB 並發與容量設計、SD 失敗模式與資源上限、上線與回滾、追溯矩陣（需求編號）、工程師失敗模式落地與自檢、驗證師與測試師失敗模式核對、回滾演練證據、規格驗證師交叉核對、審查員 scopeSplit 擴大判準，另外**自動適用**下面的可觀測性與授權檢查 |
| `observability` | 專案 `.pipeline/flow.json`，選填布林，預設關 | 一般需求也要：SD「日誌事件」表與「稽核事件」表、SA「必須查得到的業務事件」、驗證師「日誌事件抽查」，審查員多一問「出事只看日誌能否還原」 |
| `authorization` | 專案 `.pipeline/flow.json`，選填布林，預設關 | 一般需求也要：SD 每支 API 的權限碼（對照專案層 `permission-codes.md`）、SA「授權資源與動作」與「敏感資料」、SD「敏感資料處理」，審查員多一個授權問題 |
| `multiModule` | 專案 `.pipeline/flow.json`，選填布林，預設關；**高風險工作項目不需要開，自動適用** | 工作項目才能宣告 `modules`／`dependsOn`：模組地圖與資料擁有權、介面清單、依賴擋住、跨模組請求、下線、跨模組情境、遷移腳本編號登記 |

`observability`／`authorization` 關閉時，一般需求的輸出與檢查逐字不變；`flow.json` 壞掉時交件會回報「專案 flow.json 無法使用」，不會悄悄當成關。`flow.json` 另有 `nfrItems`／`nfrRemoved`：高風險 SA 的非功能需求項目預設 9 項，可新增，移除預設項目要寫理由並顯示在交付摘要，也可用 `qualitative:true` 標示定性項目（目標可寫文字、不強制數字）。

**各角色的高風險交件檢查（程式檢查，不通過就擋住交件）**

| 角色 | 產出檔 | 檢查的章節 |
|---|---|---|
| SA 分析師 | `01-sa.md` | 基本資料表「需求編號」列（R1、R2…）、「## 非功能需求」（目標含數字加單位、或「待客戶確認」「不適用：理由」；定性項目可用文字） |
| 架構師（`arch-pre`／`arch-post`） | `architecture.md`、專案層 `architecture-decisions.md` | 架構來源（全新決策或沿用現有）、資料庫／MQ／快取一致性／分區鎖／語言衝突各節、取捨表；系統層補充五節（部署拓樸、容量規劃、災難復原、外部系統整合、舊系統遷移） |
| DB 設計師 | `02-db.md` | 「## 並發與容量設計」表（預估資料量、並行衝突處理、冪等鍵，冪等鍵在 SQL 要有唯一約束） |
| SD 分析師 | `03-sd.md` | 「## 上線與回滾」、每支 API 的「對應需求」、「## 失敗模式」（每支 API 逾時、重複請求、並行衝突、下游不可用、空值五列）、「## 資源上限」、「## 日誌事件」、「## 稽核事件」、每支 API 的權限碼、「## 敏感資料處理」；多模組專案另有跨模組呼叫、情境、契約範例檢查 |
| 規格驗證師 | `spec-check.md` | 「## 高風險交叉核對」固定四列（非功能需求↔架構決策、↔DB 並發設計、↔SD 資源上限、架構決策↔SD 失敗模式） |
| 後端工程師 | `impl-be.md` | 「## 失敗模式落地」（對應程式與位置，檔案必須存在）、「## 失敗處理自檢」七列 |
| 前端工程師 | `impl-fe.md` | 「## 失敗處理自檢」四列 |
| 驗證師 | `verify.md` | 「## 失敗模式核對」、「## 日誌事件抽查」（程式會打開位置的檔案確認含事件名）；有任何「不通過」整體結論不可是 PASS |
| 測試工程師 | `test.md` | 每個測試的「對應需求」、每個失敗模式至少一個測試（或寫「不需測試」加理由）、「## 回滾演練」（日期、結果、耗時、證據圖） |

角色說明書（`role_prompt`）會依同一組條件**動態附加**對應段落（不動靜態說明書，每角色動態段落合計不超過 1200 字，由測試鎖定）。`role_prompt roleId="reviewer"` 同樣依條件附加：高風險的 scopeSplit 擴大判準（一致性模型、MQ 語意、分區鍵、鎖策略、快取策略、換資料庫引擎等未經使用者決定的取捨也要申報）、可觀測性與授權各一問。

**專案層文件（`project_doc_read`／`project_doc_write`）**

放在 `<projectDir>/.dev-pipeline/project-docs/`，**要提交進版本控制**，檔名限固定白名單；整份寫入可帶 `expectedSha256` 做版本比對，`.md` 檔可用 `section`（「## 」後的標題）＋ `expectedSectionSha256` 段落式讀寫，兩個功能改不同段落不會互相衝突；覆寫前自動存歷史快照，可用 `restore_rule_file` 還原。

| 檔名 | 內容 | 寫入時的檢查 |
|---|---|---|
| `architecture-decisions.md` | 架構決策書（全新系統的 `arch-pre` 要寫本項目「## 決策：工作項目編號」段落）與系統層補充五節 | 交件時由架構師檢查 |
| `system-design.md` | 系統設計說明（系統層內容：新服務／模組設計、建置與閘道設定、部署與金鑰檔、初始化 SQL、測試策略、風險與限制）；每個功能或服務一個「## 標題」段落，用 `section` 段落式讀寫。03-sd.md 不放這些，必要時用一句話加連結指向它。只放系統與模組組成、呼叫關係、設定與金鑰機制、閘道與部署、系統層風險與限制；不放本次需求專屬的檔案清單、禁動清單、驗證任務清單、測試案例對照、數值理由敘述與重複的業務邏輯。更新時先讀既有段落、就地修改、刪除過時內容，不寫歷程 | 不檢查內容；單一段落超過約 150 行或整份超過約 24KB，回應附 `systemDesignWarnings`（軟性，不擋） |
| `system-bpmn.bpmn` | 系統 BPMN | 結構檢查回 `bpmnWarnings`；同資料夾自動產出直式泳道的 `system-bpmn.html`（`bpmn-js` 為選用相依，沒裝回 `bpmnViewWarning`） |
| `module-map.md` | 模組地圖（模組、負責人、資料表擁有權、依賴、對外介面與執行條件、契約範例、跨模組情境、名詞表） | 結構問題回 `moduleMapWarnings`；介面升版或移除回 `interfaceChangeNotices` |
| `permission-codes.md` | 權限碼登記表，每行「- 權限碼｜說明」，格式「資源.動作」 | 格式、重複、缺說明回 `permissionCodeWarnings` |
| `capacity-assumptions.md` | 容量假設，每行「- 假設｜到期日：YYYY-MM-DD」 | 缺日期警告；高風險 `get` 回逾期 `capacityWarnings` |
| `release-register.md` | 臨時放行登記（本人放行 SD 確認時自動寫入，預設 30 天到期） | `get` 回逾期 `releaseWarnings` |
| `legacy-exceptions.md` | 歷史例外，每行「- 內容｜到期日：YYYY-MM-DD」 | 同上，回 `legacyExceptionWarnings` |
| `cross-module-requests.md` | 跨模組請求，每行「- 工作項目編號｜對象模組｜內容｜狀態」 | 回 `crossModuleRequestWarnings`；`get` 回 `crossModuleRequests` |
| `authorization-decisions.md`、`change-log.md`、`migration-registry.json` | 授權決策（目前只是預留名稱）、專案層變更紀錄、遷移腳本編號登記 | 遷移編號請用 `allocate_migration`，不要手改 |

**工作項目類型（`create` 的 `itemKind`）**：
- `postmortem`（事後檢討）：必填 `rootCauseLayer`（需求／設計／模組邊界／系統），回覆附後續處理提示；根因在**模組邊界**或**系統**時，最終驗收前必須用 `project_doc_write` 更新過對應專案層文件（`module-map.md`／`architecture-decisions.md`），否則擋住最終驗收。
- `decommission`（模組下線）：必填 `module`，專案要適用多模組（高風險或 `flow.json` 開 `multiModule`）；自動宣告該模組。SA 要有「## 下線範圍與理由」與「## 資料處理」（二選一：「移交給 <模組>」或「封存後刪除」並寫備份方式，不接受留著不管）；SD 確認時，仍有依賴方、介面使用者、進行中功能或待處理請求就**擋住（不接受放行）**，通過後要負責人本人確認（`by:"human"`、`reason` 使用者原話、`confirmedOwner` 負責人姓名，須與模組地圖登記一致）；最終驗收通過後模組地圖自動標為「已下線」（條目保留；已下線的模組不得再被依賴或呼叫）並提醒另外廢止介面與權限碼。

**模組必備能力**：模組地圖每個模組底下可寫「### 能力」，每行「- 名稱｜狀態：已完成／建置中／未建」（沒寫狀態視為未建）；有列能力的模組，所有能力都已完成才算已完成。功能的 SA 寫「## 完成的能力」（每行「- 模組.能力」，須已登記、且屬於本工作項目宣告的模組），SD 寫「## 依賴能力」（依賴的是哪項能力，不是整個模組），SD 確認時依賴的能力未完成就擋住 AI 代確認（使用者本人確認視為臨時放行並登記到 `release-register.md`）；最終驗收通過後，SA 宣告完成的能力自動標為已完成（模組全部能力完成且有「狀態」行時一併改為已完成），回覆附 `capabilitiesMarked`。

**跨模組請求與放棄**：`cross-module-requests.md` 的請求狀態為 待受理／已受理／已完成／已撤回／已拒絕；把請求改成**已受理**或**已拒絕**時，`project_doc_write` 要帶 `by:"human"`、`reason`（使用者原話）、`confirmedOwner`（對象模組負責人姓名，須與模組地圖登記一致），AI 不能自己受理或拒絕，決定記在狀態檔 `request_decisions`。`abandon`（`workItemId`、`reason` 至少 4 字）把工作項目標為放棄（已通過最終驗收的不能放棄）：它提出的待受理／已受理請求自動改成已撤回並回報要通知的負責人（`notifyOwners`），放棄的項目不再計入其他功能的模組重疊警告。

**歷史例外**：`legacy-exceptions.md` 只登記既有系統已存在的舊做法，所以只有既有系統（brownfield）的工作項目、且在 SA 確認之前才能**新增**例外；全新系統或 SA 已確認後新增會被拒絕，改既有條目的到期日或刪除不受影響。

**相關 action**：`abandon` 見上；`allocate_migration`（`workItemId`、`module`、`note`）向 `migration-registry.json` 領資料庫異動腳本編號，按資料擁有者模組分流（例如 `會員-001`），只限 `multiModule` 專案與本工作項目宣告的模組，重複呼叫回同一個編號；`decommission_check`（`workItemId`、`module`）唯讀，列出下線某模組會牽動的依賴方、介面使用者、資料表、進行中功能與待處理跨模組請求，仍有牽動就 `canDecommission=false`；`create` 帶 `itemKind:"postmortem"` 與必填 `rootCauseLayer`（需求／設計／模組邊界／系統）建立事後檢討，回覆附對應的後續處理提示。

**只警告不擋的回覆欄位**：`overlapWarnings`（進行中功能動到同一模組）、`tableOverlapWarnings`（同名資料表）、`dependencyWarnings`（依賴的工作項目未完成）、`moduleWarnings`（宣告的模組不在地圖）、`moduleCompletionHints`（最終驗收後可標為已完成的模組）、`releaseWarnings`、`legacyExceptionWarnings`、`capacityWarnings`，以及 `done` 的警告（介面執行條件與 SD 失敗模式不一致、SD 寫死角色名稱、日誌事件提到敏感欄位）。

**已知限制**：流程只能強迫「有寫」與「有證據」，不能保證設計正確；日誌與稽核事件只能用「事件名字串出現在所指檔案」抽查，查不到是否在對的位置或真的會被執行；效能預算只是設計承諾，壓力與併發壓測不在本次範圍；不支援跨專案系統（模組地圖綁單一專案目錄）；授權模組須先於其他功能完成，但引擎沒有功能間先後依賴機制（`dependsOn` 只警告、SD 確認時未完成會擋 AI 代確認，本人確認視為臨時放行）。
