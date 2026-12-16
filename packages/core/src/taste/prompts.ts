import type { CheckResult, VerifyFinding } from './parse'
import type { TasteEntry, TasteLayer } from './types'

export const LAYER_LABELS: Record<TasteLayer, string> = {
  code: '程式碼結構',
  static: '靜態分析',
  verify: '驗證程式',
  doc: '文件',
}

export interface ScoringMaterial { taskTitle: string; diffSummary: string; userMessages: string[]; prComments: string[] }

const LAYER_RULES = [
  '品味可以落實在四層，越上面越早抓到違反：',
  '1. code（程式碼結構）：唯一入口的函式、wrapper 模組、型別，讓錯的寫法寫不出來。',
  '2. static（靜態分析）：lint、typecheck、grep 測試，存檔或 typecheck 時抓到。',
  '3. verify（驗證程式）：測試、e2e、驗證腳本，跑測試時抓到。',
  '4. doc（文件）：寫進 AGENTS.md／CLAUDE.md 的專案規範，只能靠人或 agent 讀到。',
]

const squeeze = (lines: (string | false | undefined)[]) => lines.filter((l) => l !== false && l !== undefined).join('\n').replace(/\n{3,}/g, '\n\n').trim()

function entryLine(e: TasteEntry): string {
  const where = e.enforcement ? `（${LAYER_LABELS[e.enforcement.layer]}：${e.enforcement.where || '位置未記錄'}${e.enforcement.command ? `，檢查指令 ${e.enforcement.command}` : ''}）` : ''
  return `- [${e.id}] ${e.statement}${e.why ? ` ── 為什麼：${e.why}` : ''}${where}`
}

export function verifierPrompt(i: { entries: TasteEntry[]; checks: CheckResult[]; diff: string }): string {
  const promoted = i.entries.filter((e) => e.status === 'promoted' && !e.mergedInto)
  return squeeze([
    '你是 VibeFlow 的品味驗收者。檢查下面這張卡片的 diff 有沒有違反這個專案已落實的品味，也指出明顯的壞品味。',
    '只看 diff 改到的地方；不要提風格偏好，只提會讓程式出錯、難以維護或違反下列品味的問題。',
    '',
    '已落實的品味：',
    ...(promoted.length ? promoted.map(entryLine) : ['（還沒有）']),
    '',
    '機器檢查的結果：',
    ...(i.checks.length ? i.checks.map((c) => `- [${c.entryId}] ${c.command}：${c.ok ? '通過' : `失敗\n${c.output.slice(0, 2000)}`}`) : ['（沒有可執行的檢查）']),
    '',
    'diff：',
    i.diff || '（沒有變更）',
    '',
    '最後只輸出一個 ```json 區塊，格式：',
    '```json',
    '{"findings":[{"entryId":"違反的品味 id，沒有對應時為 null","file":"檔案路徑","problem":"一句話說明問題","fix":"一句話說明怎麼修","fromCheck":true}]}',
    '```',
    'fromCheck 只在問題來自上面失敗的機器檢查時為 true。沒有問題時輸出 {"findings":[]}。',
  ])
}

export function scorerPrompt(i: { candidates: TasteEntry[]; known: TasteEntry[]; material: ScoringMaterial }): string {
  const m = i.material
  return squeeze([
    '你是 VibeFlow 的品味評分者。一張卡片剛完成，下面是從它收集到的品味候選與證據。',
    '為每個候選打分，也可以從證據裡找出新的候選。使用者在對話裡的修正與 PR review 留言是最強的訊號：它們代表使用者實際在意的事。',
    '',
    '打分三項，各 0–2：',
    '- recurs：會不會在其他卡片重複出現。',
    '- notDerivable：只讀程式碼推不推得出來（推不出來的分數高）。',
    '- costly：違反時代價高不高。',
    '加總 4 分以上，才附上升級提案 proposal。',
    '',
    ...LAYER_RULES,
    '',
    'proposal 的 targetLayer 選能落實的最高層；不是 code 時，whyNotHigher 必須說明為什麼不能更高。',
    'badExample 寫一個落實後必須能抓到的錯誤寫法，通常就是證據本身。',
    '和已知品味重複的候選，填 mergeInto 為那條品味的 id。',
    '',
    '已知的品味：',
    ...(i.known.length ? i.known.map(entryLine) : ['（還沒有）']),
    '',
    '這次的候選：',
    ...(i.candidates.length
      ? i.candidates.map((c) => `${entryLine(c)}\n  證據：${c.evidence.map((e) => e.excerpt || e.ref || e.kind).join('；')}`)
      : ['（沒有，請只從證據找）']),
    '',
    `卡片：${m.taskTitle}`,
    '',
    '使用者在對話裡的訊息（修正訊號）：',
    ...(m.userMessages.length ? m.userMessages.map((t) => `- ${t.slice(0, 800)}`) : ['（沒有）']),
    '',
    'PR review 留言：',
    ...(m.prComments.length ? m.prComments.map((t) => `- ${t.slice(0, 800)}`) : ['（沒有）']),
    '',
    'diff 摘要：',
    m.diffSummary || '（沒有）',
    '',
    '最後只輸出一個 ```json 區塊，格式：',
    '```json',
    '{"items":[{"id":"候選 id，新找到的為 null","statement":"一句話的規則","why":"為什麼","scope":"project 或 personal","score":{"recurs":0,"notDerivable":0,"costly":0},"mergeInto":"選填","proposal":{"targetLayer":"code|static|verify|doc","whyNotHigher":"","change":"要新增的模組、規則、測試或文件段落","badExample":"錯誤寫法"}}]}',
    '```',
  ])
}

/** A doc-layer taste that keeps getting caught: ask for a higher layer, or why the doc layer is the highest. */
export function reproposePrompt(e: TasteEntry, recent: string[]): string {
  return squeeze([
    '你是 VibeFlow 的品味評分者。下面這條品味已經寫在專案文件裡，但最近 8 週仍反覆被抓到違反，代表文件擋不住它。',
    '請提出比文件更高一層的落實方式；如果文件層真的已是最高，說明原因。',
    '',
    ...LAYER_RULES,
    '',
    '品味：',
    entryLine(e),
    '',
    '最近抓到違反的證據：',
    ...(recent.length ? recent.map((t) => `- ${t}`) : ['（沒有留下片段）']),
    '',
    '最後只輸出一個 ```json 區塊，格式：',
    '```json',
    `{"items":[{"id":"${e.id}","statement":"同上或改寫得更精確","why":"為什麼","score":{"recurs":2,"notDerivable":0,"costly":0},"proposal":{"targetLayer":"code|static|verify","whyNotHigher":"","change":"","badExample":""}}]}`,
    '```',
    '文件層已是最高時，省略 proposal，改填 "reason"。',
  ])
}

export function upgradeCardText(e: TasteEntry): { title: string; description: string } {
  const p = e.proposal
  const layer = p?.targetLayer ?? 'doc'
  return {
    title: `品味升級：${e.statement}`,
    description: squeeze([
      `把這條品味落實到「${LAYER_LABELS[layer]}」層（${layer}）。`,
      '',
      `規則：${e.statement}`,
      e.why ? `為什麼：${e.why}` : '',
      p?.change ? `要做的變更：${p.change}` : '',
      p?.whyNotHigher ? `為什麼不能更高：${p.whyNotHigher}` : '',
      '',
      '已知的錯誤範例（落實後必須能抓到它）：',
      '```',
      p?.badExample ?? '',
      '```',
      '',
      '要求：',
      layer === 'code'
        ? '- 證明錯誤寫法無法通過 typecheck，或根本無法表達。'
        : layer === 'doc'
          ? '- 寫進 AGENTS.md（或專案慣用的 CLAUDE.md），寫成一般的專案規範。'
          : '- 證明規則或測試對上面的錯誤範例會失敗，對正確寫法會通過。',
      '- 落實的內容要讓沒有 VibeFlow 的隊友也看得懂：lint 訊息、測試名稱、文件段落都寫成一般的專案規範，不要出現品味 id、分數或「見帳本」之類的字。',
      '- PR 描述照常寫給隊友看。',
      `- 完成後執行 \`vibeflow taste enforce --layer ${layer} --where <檔案、規則 id 或測試名稱> [--command <檢查指令>]\` 回報落實位置。`,
    ]),
  }
}

export function withdrawCardText(e: TasteEntry, reason: string): { title: string; description: string } {
  return {
    title: `撤回品味：${e.statement}`,
    description: squeeze([
      '這條品味已被廢除，請移除它在 repo 裡的落實。',
      '',
      `規則：${e.statement}`,
      `廢除理由：${reason}`,
      e.enforcement ? `目前落實在：${LAYER_LABELS[e.enforcement.layer]}，${e.enforcement.where || '位置未記錄，請在 repo 裡找'}` : '',
      '',
      '只移除這條規則的落實（程式碼結構、lint 規則、測試或文件段落），不要順手改其他東西。PR 描述寫給隊友看。',
    ]),
  }
}

export function retroCardText(errorText: string): { title: string; description: string } {
  const first = errorText.trim().split('\n')[0].slice(0, 60)
  return {
    title: `回溯：${first}`,
    description: squeeze([
      '一個錯誤在上線後才被發現。請找出原因並修正，然後想一想：什麼品味能更早抓到它？',
      '',
      '錯誤描述：',
      errorText.trim(),
      '',
      '修正之後，把能更早抓到它的品味記成候選：',
      '`vibeflow taste add --statement "<一句話的規則>" --why "<為什麼>" --moment production`',
    ]),
  }
}

export function findingsMessage(f: VerifyFinding[], round: number, maxRounds: number): string {
  return squeeze([
    `品味驗收第 ${round}/${maxRounds} 輪找到 ${f.length} 個問題，請修正後結束這個回合：`,
    '',
    ...f.map((x, i) => `${i + 1}. ${x.file ? `${x.file}：` : ''}${x.problem}\n   修法：${x.fix}`),
  ])
}
