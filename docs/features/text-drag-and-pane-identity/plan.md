# Plan：文字拖曳送字與 pane 身分標示

1. 移除訊息 UI：刪 `message-*` 元件、`use-card-messages`、`card-messages.ts` 與其測試；`service.ts` 的 `vibeflow:sendMessage` 改成直接 `mailbox.deliver`；`client.ts`、`api.ts`、`types.ts`、`kanban-board.tsx`、`workspace-task-rail.tsx` 拿掉接線；`master-cards.test.mjs` 刪紀錄相關測試。
2. 版面：`placeInPage(page, key, size)` 預設找空的一排；`reconcilePage` 同樣帶 `size`，store 遷移傳 `'one'`。
3. 拖曳：`renderer/lib/terminal-text-drag.ts`（換算、判斷、清理）；`task-terminal.tsx` 的 `enableSelectionDrag` 在選取區按下時接手，host 暫時 `draggable`；drop 端接受 `text/plain`，用 `term.paste`。
4. 身分標示：`task-workspace-panel.tsx` 標題列標籤、`kanban-board.tsx` 的 `WorkspaceSurface` 加 `family` 細條。
5. 文件：`feature-map.md`、`IPC_API_MAP.md`、`cli-reference.md`、`docs/README.md`、`test/README.md`。
6. 驗證：兩個 tsc、`npm test`、`build:web`、`test:e2e`，再在 dev Web UI 實測。
