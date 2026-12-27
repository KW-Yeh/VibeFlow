# Story 1：狀態、session、API

作為使用者，我設定的 agent 要一直在，記得以前的事，喚醒後接著聊；主題由我的 agent 寫檔就會換。

合約：`packages/core/src/habitat.ts`（`HabitatApi` 是要實作的全部）、`habitat-theme.ts`（`checkTheme`）。

## 要做的

- `habitat-store.ts`：`<store>/habitat-state.json` 用 `JsonStore`，延遲建立，仿 `canvas-store.ts`。資料夾 `<store>/habitat/agents/<id>/`、`<store>/habitat/themes/<id>/`。
- `habitat-prompts.ts`：由 agent 的個性、性情、專長、指示、專案組成系統提示；要求它在 `MEMORY.md` 記下長期有用的事，開始時先讀。設計者的系統提示與主題資料夾裡的 `GUIDE.md`：完整格式說明、限制、12 個面向各由哪些欄位影響、怎麼做出好看的場景、改完要看 `PROBLEMS.md`。
- `habitat-service.ts`：session 生命週期（以工廠的 `launchResearch`、`startSession`、`canvasExit` 為範本，指令一律由 `launch.ts` 組成）、狀態（progress activity → `HabitatStatus`）、主題檔監看（防抖、檢查、`PROBLEMS.md`、revision、保留最後可用版本；重新啟動後檔案是壞的也要能退回最後可用版本）。
- `service.ts` 的 handler `habitat:*`、`client.ts` 的 `habitat`、`renderer/lib/api.ts` 的 `habitatApi()`（沒有 bridge 時回 null，仿 `canvasApi()`）、`preload.d.ts` 若需要。`requireSessionKey` 認得 `habitat_` key，既有的 `pty:*` 就能用；既有的 `canvas:attach` 只收工廠的 key，請加 `habitat:attach`，並讓 `renderer/components/task-terminal.tsx` 的 `attach` 依 key 選用。
- `settings.experimental.agentHabitat`（布林）：型別、`vibeflow:setSettings` 驗證。**關閉時所有會啟動 session 的 handler 都拒絕**；已在執行的不因關閉而被砍。
- 給 agent 的文字一律經過 `mailbox.ts`。`habitat:changed` 事件帶完整 snapshot。
- 內建主題 `habitat-farm.ts`（`export const FARM_THEME: HabitatTheme`）與 `habitat-office.ts`（`OFFICE_THEME`）由 Story 6 寫。檔案還不存在時先等，或用測試注入；不要自己建立這兩個檔案。
- 文件：`packages/core/IPC_API_MAP.md`、`test/README.md`、`docs/architecture-notes.md` 加一則。

## 驗收

- `test/habitat-theme.test.mjs`（格式檢查：缺欄、多欄、超限、名稱對不上、joint 循環、`__proto__` 之類的名稱）、`test/habitat.test.mjs`（用假的 `SessionBackend`：建立、喚醒帶個性、停止、再喚醒是接續、刪除清掉資料夾、主題好檔與壞檔、設定關閉時拒絕、id 不能跳出資料夾）。
- 每個 handler 的參數都驗證；只收 id，路徑只有 `projectPath` 一處，須是存在的絕對路徑目錄。
- `npx tsc --noEmit -p tsconfig.json` 與 `npm test` 通過。
