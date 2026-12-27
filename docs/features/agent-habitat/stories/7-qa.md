# Story 7：整合與驗收

由沒有參與 Story 1 至 6 的 agent 進行。

- 在真正的 host 上（臨時 store、假的 agent CLI，做法見 `e2e/web.e2e.mjs`）逐條走過 spec 的驗收條件，並補 `e2e/web.e2e.mjs` 的一段：打開實驗功能 → 新增 agent → 喚醒 → 切換主題 → 改滑桿 → 重新整理後都還在；設計者寫好檔與壞檔。
- 12 個面向逐一 0／1 對照截圖。
- 找出 bug 並附重現方式；資安重點：主題資料、handler 驗證、路徑。
