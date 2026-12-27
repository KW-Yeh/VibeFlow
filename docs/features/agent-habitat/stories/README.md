# Story 的共同規則

每張 story 由一個只讀這份規則、[spec.md](../spec.md)、[plan.md](../plan.md)、自己那張 story 與合約檔的 agent 完成。

- **只改自己負責的檔案。** 其他檔案同時有人在改。要改合約或別人的檔案時，不要動手，寫進回報。
- **不要執行 git 寫入操作**（add、commit、stash、checkout）；提交由整合者做。不要執行 `npm install`、`npm run build:web`。
- 遵守根目錄 `AGENTS.md`：`packages/` 只用可抹除的 TypeScript；介面文字用繁體中文；程式碼註解用英文，只寫程式碼本身看不出來的事；不加沒用到的彈性。
- 做完前在自己的範圍跑 typecheck 與測試，畫面相關的要實際截圖並自己看過。
- 回報（200 字內）：做了什麼、怎麼驗證的、沒做到或沒驗證的、需要別人改的合約。
