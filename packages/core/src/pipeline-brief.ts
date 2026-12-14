import path from 'node:path'
import { BOARD_CLI_SETUP } from './launch'
import { PIPELINE_FILES, STAGE_LABELS, STEP_LABELS, type PipelineStageId, type PipelineStep } from './pipeline'

export interface StageBriefInput {
  title: string
  description?: string
  stage: PipelineStageId
  step?: PipelineStep
  round: number
  maxRounds: number
  artifactsDir: string
  baseBranch: string
  /** Stages this pipeline runs, so a brief only points at files that will exist. */
  stages: readonly PipelineStageId[]
  locked?: string[]
  note?: string
  /** Implement: the verify report of the round that failed. */
  failedReport?: string
  /** Implement: locked files the last round changed, and the commit to restore them from. */
  touchedLocked?: { files: string[]; sha?: string }
  pr?: { number: number; url?: string }
  feedback?: number
  /** Triage: the unanswered review items as `review.mjs fetch` prints them. */
  pending?: string
  /** Fix: what the person decided on the items marked 需要你決定. */
  decisions?: { id: number; choice: 'fix' | 'reply' }[]
  /** Split: the master's related repos; fixCards: add fix cards after a failed integration check. */
  projects?: string[]
  fixCards?: boolean
  /** Integrate: each card of the split, where its work is. */
  children?: { key: string; title: string; projectPath: string; branch?: string; worktreePath?: string; artifactsDir?: string; pr?: string; template: string }[]
  /** 下班派工 is running this pipeline (D13). */
  night?: boolean
}

function file(input: StageBriefInput, name: string): string {
  return path.join(input.artifactsDir, name)
}

function lockedLines(locked: string[] | undefined): string[] {
  if (!locked?.length) return []
  return ['', '鎖定檔案（驗收測試階段寫的，你不能修改）：', ...locked.map((f) => `- ${f}`)]
}

function stageWork(input: StageBriefInput): string[] {
  const spec = file(input, PIPELINE_FILES.spec)
  const plan = file(input, PIPELINE_FILES.plan)
  const hasPlan = input.stages.includes('plan')
  const sources = hasPlan
    ? [`需求以 ${spec} 與 ${plan} 為準。`]
    : ['這個流程沒有規劃階段：上面的卡片描述就是需求。']
  const n = input.feedback ?? 1
  switch (input.stage) {
    case 'plan':
      return [
        '你負責「規劃」：理解需求，讀相關的程式碼與文件，寫出 spec、plan 與驗收測試。不要改產品程式碼。',
        `- ${spec}：問題與目標、範圍、可觀察的行為、驗收條件（AC-1、AC-2…，每條都要能用測試或操作驗證），以及需要使用者決定的待確認事項。`,
        `- ${plan}：現有程式碼調查、方案與取捨、要改的檔案、驗證命令。`,
        '- 依驗收條件寫自動化測試，放在專案慣用的測試位置；只新增或修改測試檔與測試資料。跑一次，確認新的測試現在是失敗的（功能還沒做）。',
        `- ${file(input, PIPELINE_FILES.tests)}：每個測試對應哪條驗收條件、目前的失敗摘要。專案沒有可用的測試方式時，在這裡說明怎麼驗證，不 commit。`,
        '- commit 這些測試，結束時 worktree 要乾淨。這段 commit 動到的檔案會被鎖定，實作階段不能修改。',
        '有需要使用者決定的事，寫進 spec 的待確認事項，不要停下來問。',
      ]
    case 'implement': {
      const lines = [
        `你負責「實作」（第 ${input.round} / ${input.maxRounds} 輪）。依需求實作，讓驗收測試通過。`,
        ...sources,
        '- 跑專案的檢查（型別、測試），commit 所有變更，結束時 worktree 要乾淨。不要 push，也不要開 PR。',
        '- 測試本身有問題時，在最後的回覆說明，不要修改它。',
        ...lockedLines(input.locked),
      ]
      if (input.failedReport) lines.push('', `上一輪驗收沒有通過，先讀驗收報告：${file(input, input.failedReport)}`)
      if (input.touchedLocked?.files.length) {
        lines.push('', '上一輪改到了鎖定檔案，先把它們還原：', ...input.touchedLocked.files.map((f) => `- ${f}`))
        if (input.touchedLocked.sha) lines.push(`還原方式：git checkout ${input.touchedLocked.sha} -- <檔案>，再 commit。`)
      }
      return lines
    }
    case 'verify':
      return [
        `你負責「驗收」（第 ${input.round} / ${input.maxRounds} 輪）。不要修改產品程式碼。`,
        ...sources,
        `- 跑驗收測試與專案的檢查，對照每條驗收條件檢查這個 branch 的變更（git diff origin/${input.baseBranch}...HEAD）。`,
        `- 把報告寫到 ${file(input, PIPELINE_FILES.verify(input.round))}：每條驗收條件是否通過與證據、跑過的命令與結果、問題清單（檔案:行、原因、建議）。`,
        '- 只能修改鎖定檔案（驗收測試本身有錯時）；改了要 commit。其他檔案一律不動。',
        ...lockedLines(input.locked),
        '',
        '結束時用 --verdict pass（全部驗收條件通過）或 --verdict fail 回報。',
      ]
    case 'pr':
      return [
        '你負責「開 PR」。push 這個 branch，開一個 Draft PR（標題用英文，內文依專案慣例）。',
        `內文附上驗收條件，以及最後一份驗收報告的摘要（在 ${input.artifactsDir}）。`,
        '不要啟動 pr-watch，PR 的 comment 由系統監聽。',
      ]
    case 'feedback':
      return feedbackWork(input, n)
    case 'split':
      return splitWork(input)
    case 'integrate':
      return integrateWork(input)
    case 'dispatch':
    case 'children':
      return []
  }
}

function splitWork(input: StageBriefInput): string[] {
  const spec = file(input, PIPELINE_FILES.spec)
  const split = file(input, PIPELINE_FILES.split)
  const format = [
    `${split} 的格式：`,
    '{"cards": [{"key": "api", "title": "…", "description": "這張卡要做什麼、範圍、驗收條件", "project": "<專案的絕對路徑>", "baseBranch": "main", "branch": "（可省略）", "after": ["其他卡的 key"], "template": "full|implement"}]}',
    '- template：full＝規劃、實作、驗收、開 PR、PR 回饋；implement＝不規劃，直接實作。只有改動小、需求已經寫清楚的卡才用 implement。',
    '- after：要等哪些卡。不同專案的前置開好 PR 就算完成；同一個專案的前置要等它的 PR merge，所以同一個專案的卡盡量拆成互不依賴。',
    '- branch 通常省略，由系統產生；指定時不能和專案裡既有的 branch 重複。',
  ]
  if (input.fixCards) {
    return [
      '整合驗收沒有通過（見 Artifacts 的 integration.md 與上面使用者的意見）。你負責加上「修正卡」。',
      `- 在 ${split} 原有的卡後面加上修正卡（新的 key），原有的卡一張都不要改、不要刪。`,
      ...format,
      '- 不要建卡，也不要啟動卡片；系統會檢查後建出新加的卡。',
    ]
  }
  return [
    '你負責「拆分」。這是一張 master 卡，沒有 repo，不寫程式碼。讀需求與相關專案（唯讀），把工作拆成子卡。',
    ...(input.projects?.length ? ['相關專案：', ...input.projects.map((p) => `- ${p}`)] : []),
    `- ${spec}：整體需求、各專案的分工，以及專案之間的契約（API 形狀、事件名稱、資料格式）。子卡的描述會附上這份 spec。`,
    `- ${split}：每張子卡一項。`,
    ...format,
    '- 每張子卡只屬於一個專案，彼此不改同一批檔案。',
    '- 不要建卡，也不要啟動卡片；系統會檢查拆分後建卡，各自走階段流程。',
    '有需要使用者決定的事，寫進 spec 的待確認事項，不要停下來問。',
  ]
}

function integrateWork(input: StageBriefInput): string[] {
  const list = (input.children ?? []).map((c) => [
    `- ${c.key}「${c.title}」：${c.projectPath}${c.branch ? `，branch ${c.branch}` : ''}${c.pr ? `，PR ${c.pr}` : ''}`,
    ...(c.worktreePath ? [`  工作目錄（唯讀）：${c.worktreePath}`] : []),
    ...(c.artifactsDir ? [`  這張卡的 spec 與驗收報告：${c.artifactsDir}`] : []),
  ].join('\n'))
  return [
    `你負責「整合驗收」。子卡都已開 PR。對照 ${file(input, PIPELINE_FILES.spec)} 的契約，檢查各專案的變更有沒有對上：API 形狀、事件名稱、資料格式、設定與部署順序。不要修改任何 repo。`,
    '子卡：',
    ...list,
    `- 用 git diff origin/<base>...HEAD 看各子卡的變更（在它的工作目錄執行）。`,
    `- 把報告寫到 ${file(input, PIPELINE_FILES.integration)}：每條契約是否對上與證據、發現的問題（專案、檔案:行、原因、建議由哪張卡修）。`,
    '結束時用 --verdict pass（全部對上）或 --verdict fail 回報。',
  ]
}

function feedbackWork(input: StageBriefInput, n: number): string[] {
  const feedback = file(input, PIPELINE_FILES.feedback(n))
  const pr = input.pr ? `PR #${input.pr.number}${input.pr.url ? `（${input.pr.url}）` : ''}` : '這個 branch 的 PR'
  switch (input.step) {
    case 'fix': {
      const lines = [
        `你負責 ${pr} 回饋的「修正」。分流報告在 ${feedback}。`,
        '- 修正 decision 為 fix 的項目，跑專案的檢查，commit 並 push（一般 push，不要 force）。',
        '- 在同一個檔案裡，為每個修正過的項目填上 reply（說明怎麼改的）與 commit（short sha）。其他欄位不要動。',
        '- 不要在 GitHub 上回覆，回覆由使用者確認後送出。',
        ...lockedLines(input.locked),
      ]
      const fix = input.decisions?.filter((d) => d.choice === 'fix').map((d) => d.id) ?? []
      if (fix.length) lines.push('', `使用者決定這些項目也要改：${fix.join('、')}；把它們的 decision 改成 fix 再處理。`)
      return lines
    }
    case 'reverify':
      return [
        `你負責 ${pr} 回饋修正後的「重新驗收」（第 ${input.round} / ${input.maxRounds} 輪）。不要修改產品程式碼。`,
        `- 分流報告在 ${feedback}，檢查每個 fix 項目是否確實修好，並跑專案的檢查。`,
        `- 把報告寫到 ${file(input, PIPELINE_FILES.verifyFeedback(n, input.round))}。`,
        '結束時用 --verdict pass 或 --verdict fail 回報。',
      ]
    case 'rebase':
      return [
        `${pr} 與 base branch（${input.baseBranch}）衝突，或必須跟上它。`,
        `- worktree 要乾淨。git fetch origin ${input.baseBranch} 後 git merge origin/${input.baseBranch}。`,
        '- 合併順利：跑專案的檢查，通過後一般 push（不要 force）。',
        '- 有衝突：git merge --abort，在最後的回覆列出衝突的檔案，不要 push。',
      ]
    default:
      return [
        `你負責 ${pr} 回饋的「分流」。下面是還沒回覆的 review 項目。逐則判斷，不要改程式碼，也不要在 GitHub 上回覆。`,
        `把結果寫到 ${feedback}，格式：`,
        '{"items": [{"id": <comment id>, "kind": "inline|conversation|review", "author": "...", "path": "...", "line": 12, "body": "原文", "decision": "fix|wrong|out_of_scope|ask", "reason": "判斷理由", "reply": "擬好的回覆"}]}',
        '- decision：fix＝要改；wrong＝誤判；out_of_scope＝超出這個 PR 的範圍；ask＝需要使用者決定。',
        '- fix 的 reply 留空，由修正的人補；其他的 reply 寫好要回給 reviewer 的說明。',
        '',
        input.pending?.trim() || '（沒有取得 review 清單，請用 gh 讀這個 PR 還沒回覆的 comment）',
      ]
  }
}

/** The first message of a stage's session: the card, the stage's work and how to report. */
export function stageBrief(input: StageBriefInput): string {
  const label = STAGE_LABELS[input.stage] + (input.step ? `・${STEP_LABELS[input.step]}` : '')
  const lines = [
    `這張卡正在走 VibeFlow 的階段流程，你負責「${label}」。前面的階段由其他成員完成，產出放在 Artifacts：${input.artifactsDir}`,
    ...(input.night ? ['', '現在是夜班：沒有人可以回答問題。不要停下來問，照最合理的解讀做，把假設寫進報告或 spec 的待確認事項；不要啟動 pr-watch。'] : []),
    '',
    `任務標題：${input.title}`,
  ]
  const description = input.description?.trim()
  if (description) lines.push('', '## 卡片描述', description)
  const note = input.note?.trim()
  if (note) lines.push('', '## 使用者的意見（最優先）', note)
  lines.push('', '## 這個階段要做的事', ...stageWork(input))
  const verdict = input.stage === 'verify' || input.stage === 'integrate' || input.step === 'reverify' ? ' --verdict pass|fail' : ''
  lines.push(
    '',
    '## 結束時',
    ...BOARD_CLI_SETUP,
    `做完後執行：VF task stage done --store-path "$VIBEFLOW_STORE_DIR"${verdict}`,
    '回報後就結束這一回合。系統會在你結束回合後檢查完成條件，交給下一個成員；沒有回報，流程會停下來等使用者。'
  )
  return lines.join('\n')
}
