# 來源

這個資料夾的方法改編自 [BMad Method](https://github.com/bmad-code-org/BMAD-METHOD)
commit `2047f07bc848a1f92fa28790237092cf3d260427`（2026-12-22），以 MIT 授權使用，
原始授權與商標聲明在 [LICENSE-BMAD](LICENSE-BMAD)。VibeFlow 與 BMad Code, LLC 無關，也未經其背書。

內容是改寫，不是複製：拿掉了人設、選單、ticket 指令與專案設定，換手與檢查改用工廠的機制。

Agent 棲地的建議 agent（`renderer/lib/habitat-view.ts` 的 `EXAMPLES`）沿用同一套角色分工，固定指示是這裡的角色檔再精簡；
個性是另外寫的。這裡沒有檔案的 Scrum Master 與技術寫手，只取角色名稱與職責。

| 檔案 | 改寫自（`skills/method/` 之下） |
|---|---|
| `analyst.md` | `bmad-agent-analyst`、`bmod-method/doc-templates/template-brief.md` |
| `pm.md` | `bmad-agent-pm`、`bmod-method/doc-templates/template-prd-epic.md` |
| `ux.md` | `bmad-agent-ux-designer`、`bmod-method/doc-templates/template-ux-epic.md` |
| `architect.md` | `bmad-agent-architect`、`bmod-method/doc-templates/template-arch-epic.md` |
| `po.md` | `bmad-agent-po`、`bmad-agent-po/references/slice.md` |
| `dev.md` | `bmad-agent-dev` |
| `reviewer.md` | `bmad-agent-dev/references/review-two-pass.md` |
| `methods/quick-spec.md` | `bmad-agent-dev/references/spec.md` |
| `methods/slicing.md` | `bmad-agent-po/references/slice.md`、`bmod-method/help/epic-sizing-and-inception.md` |
| `methods/assigning.md`（Agent 棲地的聊天室分工，工廠不用） | `bmad-agent-po/references/slice.md`、`validate-checks.md` |
| `methods/readiness.md` | `bmad-agent-po/references/validate-checks.md` |
| `methods/debug.md` | `bmad-agent-dev/references/debug.md` |
| `methods/refactor.md` | `bmad-agent-dev/references/refactor.md` |
| `methods/implement.md` | `bmad-agent-dev/references/simplify.md`、`verify-review.md` |
| `methods/verify.md` | `bmad-agent-dev/references/verify-review.md`、`bmad-code-review/references/verification-gap.md` |
| `methods/review.md` | `bmad-agent-dev/references/review-two-pass.md` |
| `methods/retro.md` | `bmad-retrospective/workflow.md` |
