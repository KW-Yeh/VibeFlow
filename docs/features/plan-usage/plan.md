# Plan：Agent 頁面的方案用量 widget

## 設計

讀檔放在 core（`packages/core/src/plan-usage.ts`），renderer 只透過 handler 取結果，符合「前端只經 handler table 接觸 core」。函式接受檔案路徑與目前時間，方便測試；handler 固定讀 `os.homedir()/.claude/usage-snapshot.json`，不從前端接受路徑。

回傳型別：

```ts
type PlanUsageWindow = { usedPercent: number; resetsAt: number | null; reset: boolean }
type PlanUsageSnapshot =
  | { status: 'missing'; path: string }
  | { status: 'invalid'; path: string }
  | { status: 'ok'; path: string; capturedAt: number | null; fiveHour: PlanUsageWindow | null; sevenDay: PlanUsageWindow | null }
```

時間轉成毫秒；`reset` 由 core 依 `now > resetsAt` 判定。

### 取捨

- **輪詢 60 秒，不用 fs.watch 推事件。** 檔案只在 CLI 有活動時更新，分鐘級延遲足夠；省下 watcher 的生命週期管理。
- **做成造型 widget，而不是固定區塊。** 與既有儀表板一致，造型可決定順序與標題。代價是已明確列出 widget 的造型看不到它，在 spec 註明。這是加法變更：既有 `skin.json` 仍通過驗證，不需 migration。

## 預計修改

| 檔案 | 修改內容 |
|---|---|
| `packages/core/src/plan-usage.ts`（新增） | `readPlanUsage(path, now)`、`planUsagePath()`、型別 |
| `packages/core/src/service.ts` | `usage:planSnapshot` handler |
| `packages/core/src/client.ts` | `usage.planSnapshot()` |
| `packages/core/IPC_API_MAP.md` | 新增一列 |
| `packages/core/src/skins.ts` | `SKIN_WIDGETS` 加 `plan-usage` |
| `packages/core/src/launch.ts` | 造型說明列出的 widget 加上 `plan-usage` |
| `renderer/lib/types.ts`、`renderer/lib/api.ts` | 型別 re-export、`getPlanUsage()` |
| `renderer/components/agent-crew/crew-dashboard.tsx` | `PlanUsage` widget |
| `test/plan-usage.test.mjs`（新增）、`test/README.md` | AC-1 |
| `docs/README.md`、`docs/feature-map.md` | 索引與路徑 |

## Codex 整合（2026-12-14）

1. 沿用模型清單的 App Server 初始化與逾時清理，獨立呼叫 account/rateLimits/read。合併同時查詢，短暫快取於記憶體，不變更持久化格式。
2. 檢查 service、client、Web bridge 與所有 widget 使用端。保留 Claude 的 handler，新增 Codex 查詢，兩者共用進度條。
3. 驗證區間判別、錯誤隔離與程序關閉。跑兩份型別檢查、單元測試、Web build 與實際瀏覽器 E2E。
