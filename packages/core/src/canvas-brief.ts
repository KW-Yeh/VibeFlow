/*
 * What a canvas session is told: the research's instructions, and a node's
 * first message built from only the outputs the node reads (AC-9).
 */
import {
  CHECK_LABELS,
  NODE_KIND_LABELS,
  OTHER_RESULT,
  QUICK_CRITERIA_MAX,
  RESEARCH_KIND_LABELS,
  ROUTE_LABELS,
  builtinTemplateId,
  signalsOf,
  type CanvasLock,
  type CriteriaContract,
  type LoopNode,
  type LoopTemplate,
  type NodeRun,
  type ResearchRoute,
  type ResearchKind,
  type ScopeQuestion,
} from './canvas'
import { readsCold, ROLE_LABELS, type RoleId } from './canvas-roles'
import { ARCHITECTURE_SECTIONS, BRIEF_SECTIONS, MAX_STORIES, STAGE_FILES, UX_SECTIONS, type StageRole } from './canvas-stages'
import { BOARD_CLI_SETUP } from './launch'
import { CATCH_MOMENTS } from './taste/types'

const VF_NOTE = '（VF 是下面定義的 shell 函式；VibeFlow 會在這一回合結束後才檢查，不會打斷你。）'

/** What each kind of research hands in, in the agent's words. */
export function researchOutputs(kind: ResearchKind): string[] {
  switch (kind) {
    case 'feature':
      return [
        '- spec.md：問題與目標、行為表（情境｜預期行為，包含失敗情境）、「## 不能改變的行為」段落、範圍「包含／不包含」、驗收條件（格式見下）。',
        '- plan.md：可以重用的既有元件、受影響的使用端、會留存的資料要不要 migration、實作順序。',
        '- tasks.json：建議拆成的任務（格式見下）。',
      ]
    case 'bug':
      return [
        '- spec.md：重現步驟、實際行為與預期行為、根因（附 `檔案:行號` 與觸發條件）、「## 不能改變的行為」段落、驗收條件（格式見下）；第一條驗收條件是「重現案例改為通過」。',
        '- plan.md：修法、受影響的範圍、要補的測試。',
        '- tasks.json：建議拆成的任務（格式見下）。',
      ]
    case 'refactor':
      return [
        '- spec.md：要改善什麼、怎麼判斷改善了、受影響範圍的測試覆蓋盤點，並寫明「所有既有行為不變」；附驗收條件（格式見下）。',
        '- plan.md：列出所有呼叫端、改動順序。',
        '- tasks.json：建議拆成的任務（格式見下）。',
      ]
    case 'investigation':
      return [
        '- conclusion.md：四個段落「## 結論」「## 證據」（附 `檔案:行號`）「## 排除了哪些可能」「## 還不確定的部分」。',
        '- 調查不拆任務。結論需要改東西時告訴使用者，由使用者決定是否轉成任務。',
      ]
  }
}

const TASKS_FORMAT = [
  '驗收條件的格式：放在「## 驗收條件」段落，每條一行「- AC-1：<可以驗證的結果>」，編號不重複，至少一條。驗收節點會逐條回報，所以每條都要能單獨判斷過或沒過。',
  '',
  'tasks.json 的格式：',
  '{ "tasks": [ { "key": "a", "title": "<短標題>", "base": "<base branch，可省略>", "after": ["<要先完成的 key>"], "loop": "feature|bug|refactor", "criteria": ["AC-1"], "note": "<這個任務的範圍>" } ] }',
  '一個任務做得完就只列一個；只有能獨立驗收的部分才拆開。',
  '每個任務都會拿到整份 spec 和 plan，所以拆成多個時，每個 note 都要寫清楚這個任務負責 plan 的哪幾步；同一步不要分給兩個任務。note 會原文交給執行與驗收的 agent。',
  'criteria 列出這個任務負責的驗收條件編號。拆成多個任務時每個都要寫，而且 spec 的每一條都要有任務負責；只有一個任務時可以省略，代表全部。',
]

/** How to tell the kinds apart; the order settles a tie on the safer side. */
function kindSignals(templates: readonly LoopTemplate[]): string[] {
  const signal = (id: 'bug' | 'refactor' | 'feature') => signalsOf(templates.find((t) => t.id === builtinTemplateId(id)) ?? { builtin: id })
  return [
    '判斷類型時依序比對，兩類都像時選排在前面的：',
    '1. 調查（investigation）：只要答案，沒有要求改東西。',
    `2. Bug 修正（bug）：${signal('bug')}`,
    `3. 重構（refactor）：${signal('refactor')}`,
    `4. 新功能（feature）：${signal('feature')}`,
    '理由用一句話寫出你依據什麼判斷；兩類都像時，寫出另一個可能的類型。研究途中發現判斷錯了，就重新回報類型並補齊產出。',
  ]
}

/** The person's own loops that say when to use them, one line each. */
const ownFlows = (templates: readonly LoopTemplate[]): string[] => templates.filter((t) => !t.builtin && signalsOf(t).trim()).map((t) => `- ${t.id}（${t.name}）：${signalsOf(t).trim()}`)

function customFlows(templates: readonly LoopTemplate[]): string[] {
  const own = ownFlows(templates)
  if (!own.length) return []
  return [
    '',
    '使用者另外設定了這些流程。任務符合其中一個的訊號時，類型仍照上面回報並寫出該類型的產出，但 tasks.json 的 loop 改寫成它的代號：',
    ...own,
  ]
}

const SCOPE_FORMAT = [
  'scope.json 的格式（調查不用寫）：',
  '{ "files": ["<預計修改的檔案，從專案根目錄算起>"], "contract": false, "data": false, "deps": false, "reversible": true, "checks": ["<執行前檢查的指令>"], "questions": [ { "question": "<要使用者決定的事>", "suggestion": "<你建議的選項>" } ] }',
  '- files 列出全部預計新增、修改或刪除的檔案，包含測試、lock 檔與 migration。開 PR 前會用實際的 diff 核對。',
  '- contract：會不會改到其他程式或使用者依賴的介面。',
  '- data：會不會改到重新啟動後仍會留存的資料。',
  '- deps：會不會新增、升級或移除相依套件。',
  '- reversible：能不能用一個 commit 還原。',
  '- checks：開始前在乾淨的 base 上應該要通過的指令，例如安裝、型別檢查、測試。只能用專案文件或設定檔裡已經有的指令，會在臨時的 worktree 從頭執行，需要先安裝就把安裝列在第一個。沒有就寫 []。',
  '- 不確定的那一項不要寫，不要猜。沒有要使用者決定的事時，questions 寫 []。',
]

const QUICK_FORMAT = [
  '- spec.md：只有四個段落，每段一到幾行。',
  '  - 「## 要改什麼」：現在怎樣、改成怎樣、改哪裡（附 `檔案:行號`）。是 bug 時寫出重現方式與根因。',
  '  - 「## 不能改變的行為」：沒有就寫「無」。',
  `  - 「## 驗收條件」：每條一行「- AC-1：<可以驗證的結果>」，最多 ${QUICK_CRITERIA_MAX} 條。`,
  '  - 「## 怎麼驗證」：要跑的測試或指令，以及要看哪個畫面。',
  '- scope.json（格式見下）。',
  '- 不寫 plan.md 與 tasks.json，VibeFlow 會產生一張任務。',
  '- 這個規模只允許一個非測試檔案，而且不動對外介面、留存資料與相依套件。',
]

const LARGE_ROLES = [
  '報大型時，用 --with 列出需要的角色，可以是 ux、architect、兩個都要（ux,architect），都不需要就不寫：',
  '- ux：會新增或改變畫面。',
  '- architect：有幾個部分會分開做，介面、資料或做法不先說好就會不相容。',
  '沒有列進去的角色，在 --reason 寫出為什麼不需要。',
]

const SIZING = [
  '判斷規模要先看過會改到的程式碼，不要只看需求的字數。兩種都像時選小的那個，理由寫出另一個可能：',
  '- 先釐清（clarify）：目標、對象或值不值得做還不清楚，問使用者一兩個問題也補不起來。由分析師先釐清，不用 --kind。',
  '- 小改動（quick）：一處行為，照專案現有的做法就能完成，不動對外介面、留存資料與相依套件，非測試檔案只改一個。',
  '- 一般（standard）：一個可以單獨驗收的能力，拆成一張或幾張任務。',
  '- 大型（large）：兩個以上可以單獨驗收的能力，或跨模組的契約、資料、架構改動。由產品經理、UX 設計師、架構師、產品負責人依序規劃。',
  '',
  ...LARGE_ROLES,
]

const BATCHES_FORMAT = [
  'batches.json 的格式：',
  '{ "batches": [ { "key": "a", "title": "<短標題>", "goal": "<做完之後什麼會成立>", "after": ["<要先完成的批次 key>"], "criteria": ["AC-1"] } ] }',
  `- 一批是一塊可以單獨上線的能力，由 1 到 ${MAX_STORIES} 個 story 組成。第一個就是 tasks.json 拆的那一批，不能等別批。`,
  '- spec.md 的每一條驗收條件剛好屬於一批。',
  '- after 只寫真正的前提：沒有先後關係的批次可以同時進行。',
]

/** Which file one role of a large order writes and what goes into it. */
function stageFormat(role: RoleId, kind: ResearchKind | undefined, roles: readonly RoleId[], templates: readonly LoopTemplate[]): string[] {
  const list = (names: readonly string[]) => names.map((n) => `「## ${n}」`).join('')
  switch (role) {
    case 'analyst':
      return [
        `- brief.md：段落${list(BRIEF_SECTIONS)}。沒有內容的段落寫「無」。`,
        '- 「建議」第一行寫「做」「不做」或「先驗證」，再寫理由。需要驗證時寫出怎麼驗證、看到什麼就算成立。',
        '- 還需要使用者決定的事先問，問完再寫。',
      ]
    case 'pm':
      return [
        ...researchOutputs(kind ?? 'feature').slice(0, 1),
        '- spec.md 另外加上「## 待確認事項」：你替使用者選了預設值的事，每條附上你的建議。沒有就寫「無」。',
        ...(roles.includes('ux') ? [] : ['- 這次沒有 UX 設計師：有畫面會改變時，畫面、狀態與文案也由你寫進 spec.md。']),
        ...(roles.includes('architect') ? [] : ['- 這次沒有架構師：分開做會不相容的介面或資料，由你寫進 spec.md 的「## 共用決策」。']),
        '',
        TASKS_FORMAT[0],
      ]
    case 'ux':
      return [`- ux.md：段落${list(UX_SECTIONS)}。沒有內容的段落寫「無」。每個畫面標出對應的驗收條件編號（AC-1）。`]
    case 'architect':
      return [`- architecture.md：段落${list(ARCHITECTURE_SECTIONS)}。沒有內容的段落寫「無」。「共用決策」每一條寫出規定、適用在哪裡、防止什麼問題。`]
    default:
      return [
        '- batches.json：把整張訂單切成批次（格式見下）。整張一次做得完時不用寫。',
        ...researchOutputs(kind ?? 'feature').slice(1).map((l) => (l.startsWith('- tasks.json') ? '- tasks.json：第一批的 story（格式見下）。其他批等前一批合併後才細拆，現在不用拆。' : l)),
        '',
        ...BATCHES_FORMAT,
        '',
        ...TASKS_FORMAT.slice(2), ...customFlows(templates), '', ...SCOPE_FORMAT, '- files 等欄位只算第一批；questions 要收進 spec.md「待確認事項」的每一條。',
      ]
  }
}

/** One role's part of a large order. `role` is its duty and method. */
export function stageGuide(input: { role: RoleId; text: string; kind?: ResearchKind; roles: readonly RoleId[]; templates: readonly LoopTemplate[] }): string {
  return [
    ...(input.text ? [input.text, ''] : []),
    '專案資料夾唯讀。現在只規劃，不修改程式。',
    '',
    '## 要寫的檔案',
    '',
    ...stageFormat(input.role, input.kind, input.roles, input.templates),
  ].join('\n')
}

/** What a planning session writes and how, once the size and the kind are known. `role` is its duty and method. */
export function planGuide(input: { route: ResearchRoute; kind: ResearchKind; role: string; batch?: boolean; templates: readonly LoopTemplate[] }): string {
  const { route, kind, role, templates } = input
  const head = role ? [role, ''] : []
  if (kind === 'investigation') return [...head, '## 要寫的檔案', '', ...researchOutputs(kind)].join('\n')
  return [
    ...head,
    ...(kind === 'feature' ? [] : ['專案資料夾唯讀：重現或盤點用的腳本寫在目前的工作目錄。現在只規劃，不修改程式。', '']),
    ...(input.batch ? [
      '## 這一批的規格',
      '',
      '- 只規劃這一批。spec.md 只放這一批負責的驗收條件，沿用 order-spec.md 的編號，不要重新編號。',
      `- 拆成 1 到 ${MAX_STORIES} 個 story。`,
      '- 先讀前面批次實際合併的程式碼，以它為準，不要只看當初的計畫。',
      '- architecture.md 的共用決策不成立時，停下來寫出矛盾問使用者。使用者決定後，把結果寫進 spec.md 的「## 共用決策的變更」，之後的批次會照它做。沒有就不用寫這一段。',
      '',
    ] : []),
    '## 要寫的檔案',
    '',
    ...(route === 'quick' ? [...QUICK_FORMAT, '', ...SCOPE_FORMAT] : [...researchOutputs(kind), '', ...TASKS_FORMAT, ...customFlows(templates), '', ...SCOPE_FORMAT]),
  ].join('\n')
}

/** The size or the kind changed while planning; what is written so far is still there. */
export function planChangedMessage(what: string, guided: boolean, guide: string | null, large = false): string {
  if (large) return [`使用者把這份規劃指定成${what}，不能改。用 VF canvas research route large --kind <類型> --with <需要的角色> --reason "<理由>" 回報，之後由各角色接手，你不用寫檔案。`, ...LARGE_ROLES].join('\n')
  if (guide === null) return `使用者把這份規劃指定成${what}，不能改。${guided ? `判斷類型後用 VF canvas research kind 回報，再讀 ${GUIDE_FILE}。` : '依這個規模寫出產出。'}`
  return [`使用者把這份規劃改成${what}。工作目錄裡已經寫好、還用得到的檔案沿用；用不到的刪掉。`, guided ? `先讀 ${GUIDE_FILE}（已經更新），依它補齊產出，再執行 VF canvas research done。` : guide].join('\n\n')
}

/** In the planning folder: how to write what is owed. */
export const GUIDE_FILE = 'guide.md'

export interface ResearchBriefInput {
  title: string
  background: string
  projectPath: string
  kind?: ResearchKind
  /** The person chose the size. */
  route?: ResearchRoute
  /** The guide is written already: nothing is left to judge. */
  guided?: boolean
  /** A role that takes over, with what it is given and who may be asked to redo their part. */
  stage?: { role: RoleId; given: readonly { file: string; owner: StageRole }[]; back: readonly RoleId[]; note?: string; again: boolean }
  /** One batch of a large order that was confirmed before. */
  batch?: { order: string; title: string; goal?: string; criteria: readonly string[]; files: readonly string[] }
  /** The order was cleared up first: what came out is in brief.md. */
  briefed?: boolean
  templates?: readonly LoopTemplate[]
  /** Paths the agent can read. */
  attachments?: string[]
  canWrite: boolean
}

const attachmentLines = (files: readonly string[] | undefined) =>
  files?.length ? ['', '使用者附上的檔案，先讀過再開始：', ...files.map((f) => `- ${f}`)] : []

/** The research session's system prompt: read-only in the project, outputs in its own folder. */
export function researchSystemPrompt(input: ResearchBriefInput): string {
  const lines = [
    '你在 VibeFlow 工廠規劃一個任務。研究只讀不寫：',
    `- 專案資料夾 ${input.projectPath} 唯讀，不能修改、不能建立 branch、不能 commit。`,
    '- 產出只寫在目前的工作目錄（研究資料夾）。',
    '- 不確定的地方可以直接問使用者。',
    '',
    '判斷準則：',
    '- 只決定分開做會不相容的事，其餘留給實作。',
    '- 替使用者選的預設值標成假設，寫進 scope.json 的 questions。',
    '- 調查時，事實和推論分開寫，並列出能推翻結論的證據。',
  ]
  if (input.stage?.given.length) lines.push(`- ${input.stage.given.map((g) => g.file).join('、')} 是前面的角色定案的檔案，只能讀，不能改。`)
  if (!input.canWrite) {
    lines.push('', '這次啟動無法使用 VibeFlow CLI；寫完產出後告訴使用者，由使用者在工廠上處理。')
    return lines.join('\n')
  }
  if (input.stage) {
    const { back } = input.stage
    lines.push(
      '',
      ...BOARD_CLI_SETUP,
      '',
      `寫完你負責的檔案：VF canvas research done ${VF_NOTE}`,
      '檢查沒過時 VibeFlow 會告訴你缺什麼，補齊後再回報一次。通過後直接結束這一回合，VibeFlow 會換下一個角色。',
      ...(back.length ? [`前面的檔案有缺口，擋住你的工作：VF canvas research back <${back.join('|')}> --reason "<缺什麼、為什麼擋住>"，然後結束這一回合。只有真的擋住時才退回。`] : [])
    )
    return lines.join('\n')
  }
  lines.push(
    '',
    ...BOARD_CLI_SETUP,
    '',
    '回報規模與類型：VF canvas research route <quick|standard|large|clarify> --kind <feature|bug|refactor> --reason "<判斷的理由>"',
    '只回報類型（調查，或使用者已經指定規模）：VF canvas research kind <feature|bug|refactor|investigation> --reason "<判斷的理由>"',
    `回報後 VibeFlow 會把要寫的檔案、格式與方法放進工作目錄的 ${GUIDE_FILE}，讀過再寫產出。報大型或先釐清時改由其他角色接手，你不用寫檔案，直接結束這一回合。`,
    `寫完產出：VF canvas research done ${VF_NOTE}`,
    '檢查沒過時 VibeFlow 會告訴你缺什麼，補齊後再回報一次。',
    '回報之後使用者又提問或要你修改時，研究會回到「研究中」。回答或改完檔案後，一定要再執行一次 VF canvas research done，不要因為之前回報過就略過。'
  )
  return lines.join('\n')
}

export function researchPrompt(input: ResearchBriefInput): string {
  const lines = [`想做的事：${input.title}`]
  if (input.background.trim()) lines.push('', '背景與限制：', input.background.trim())
  lines.push(...attachmentLines(input.attachments))
  lines.push('', `專案：${input.projectPath}`, '')
  if (input.stage) {
    const { role, given, note, again } = input.stage
    return [
      ...lines,
      `這份規劃由幾個角色依序完成，現在輪到${ROLE_LABELS[role]}。`,
      ...(given.length ? ['', '前面定案的檔案，先讀過：', ...given.map((g) => `- ${g.file}`)] : []),
      ...(note ? ['', note] : []),
      ...(again ? ['', `你負責的 ${STAGE_FILES[role]!.join('、')} 已經寫過一版。對照前面檔案現在的內容，只改受影響的部分；沒有影響就不用改。`] : []),
      '',
      `讀工作目錄的 ${GUIDE_FILE}，依它做完你負責的部分並回報完成。`,
    ].join('\n')
  }
  if (input.briefed) lines.push('這件事已經先釐清過，結論在工作目錄的 brief.md，先讀過，依它的方向規劃。', '')
  if (input.batch) {
    const { order, title, goal, criteria, files } = input.batch
    lines.push(
      `這是大型訂單「${order}」的一批：${title}。${goal ?? ''}`,
      `負責的驗收條件：${criteria.join('、')}`,
      '',
      '整張訂單已經定案的檔案，先讀過，不要改：',
      ...files.map((f) => `- ${f}`),
      '前面批次的 PR 已經合併，但專案資料夾可能還沒更新：用 git log、git show 看遠端的 base branch（例如 origin/main）。',
      ''
    )
    if (input.guided) return [...lines, `讀工作目錄的 ${GUIDE_FILE}，依它寫出這一批的產出並回報完成。`].join('\n')
  }
  const { kind, route } = input
  const chosen = [route && `規模：${ROUTE_LABELS[route]}（使用者指定，不能改）`, kind && `類型：${RESEARCH_KIND_LABELS[kind]}（使用者指定，不能改）`].filter(Boolean)
  if (chosen.length) lines.push(...chosen as string[], '')
  if (!input.canWrite) return [...lines, ...inlinePlan(input)].join('\n')
  if (input.guided) {
    return [...lines, `先用自己的話重述任務，再讀工作目錄的 ${GUIDE_FILE}，依它研究專案、需要時發問，寫出產出並回報完成。`].join('\n')
  }
  lines.push(
    '1. 先用自己的話重述任務，看過專案裡會改到的地方。',
    route === 'large' ? `2. 判斷需要的角色${kind ? '' : '與類型'}並回報（VF canvas research route large），然後結束這一回合。` : route ? '2. 判斷類型並回報（VF canvas research kind）。' : kind ? `2. 判斷規模並回報（VF canvas research route，不用 --kind）。` : '2. 判斷規模與類型並回報（VF canvas research route）。只要答案的調查不分規模，只回報類型。',
    `3. 讀 ${GUIDE_FILE}，依它研究專案、需要時發問，寫出產出並回報完成。途中發現判斷錯了，就重新回報，再讀一次更新後的 ${GUIDE_FILE}。`
  )
  if (route === 'large') lines.push('', ...LARGE_ROLES)
  if (!route) {
    const own = ownFlows(input.templates ?? [])
    lines.push('', ...(input.briefed ? SIZING.filter((l) => !l.includes('（clarify）')) : SIZING), ...(own.length ? ['', '使用者自己設定的流程。任務符合其中一個的訊號時，規模不要選小改動：', ...own] : []))
  }
  if (!kind) lines.push('', ...kindSignals(input.templates ?? []))
  return lines.join('\n')
}

/** Without the CLI nothing can be handed over later: the agent gets every format at once. */
function inlinePlan({ kind, route, templates = [] }: ResearchBriefInput): string[] {
  if (route === 'quick' && kind !== 'investigation') return ['研究專案、需要時發問，然後寫出：', ...QUICK_FORMAT, '', ...SCOPE_FORMAT]
  const lines = kind ? ['先用自己的話重述任務，再研究專案，然後寫出：'] : ['先用自己的話重述任務，判斷它是哪一類，再研究專案，然後依類型寫出產出：', '', ...kindSignals(templates)]
  lines.push(...customFlows(templates), '', '各類型要寫出的檔案：')
  for (const k of kind ? [kind] : (['feature', 'bug', 'refactor', 'investigation'] as const)) lines.push(`${RESEARCH_KIND_LABELS[k]}（${k}）：`, ...researchOutputs(k))
  return [...lines, '', ...TASKS_FORMAT, '', ...SCOPE_FORMAT]
}

/** Planning was cut off, or the person says to carry on. */
export const PLAN_GO_ON = '接著完成剛才的規劃。先看工作目錄裡已經寫好的檔案，從中斷的地方繼續；寫完產出後照常執行 VF canvas research done。'

/** Planning ended its turn without reporting: what is still missing, said once. */
export function planReminder(problems: readonly string[]): string {
  return [
    '規劃還沒回報完成，產出還缺：',
    ...problems.map((p) => `- ${p}`),
    '',
    '補齊後執行 VF canvas research done。如果你在等使用者回答，就把問題完整寫在最後的回覆裡停下，不要回報。',
  ].join('\n')
}

/** A step's session came back after it was cut off. */
export const STEP_GO_ON = '剛才的 session 中斷了，現在接回同一個對話。先用 git status 和 git log 看目前做到哪裡，再從中斷的地方接著做，不要從頭重來；完成後照常執行 VF canvas node done。'

/** Locked files an agent changed, and what they held before it did. */
export interface Restore {
  files: string[]
  /** The last hand-off. */
  sha?: string
  /** Files the person had changed since then, by what they left in them ('' = deleted). */
  theirs?: Record<string, string>
}

function restoreLines({ files, sha, theirs = {} }: Restore): string[] {
  const handedOver = files.filter((f) => !(f in theirs))
  return [
    '鎖定的檔案被改到了，這些檔案不能改：',
    ...files.map((f) => `- ${f}`),
    ...(handedOver.length ? [`還原成上一次換手時的內容：git checkout ${sha ?? '<上一次換手時的 commit>'} -- ${handedOver.map((f) => (/\s/.test(f) ? `"${f}"` : f)).join(' ')}`] : []),
    ...files.filter((f) => f in theirs).map((f) => (theirs[f]
      ? `${f} 要還原成使用者改過的版本（git show ${theirs[f].slice(0, 12)}）。Git 裡找不到這個版本時，只撤掉你自己的修改。`
      : `${f} 是使用者刪掉的，不要放回來。`)),
    '然後用別的方式完成這個節點。',
  ]
}

/** The hand-off check missed something the agent can still do; it stays in the same session. */
export function unfinishedMessage(problems: readonly string[], files: readonly string[], judge: boolean, restore?: Restore): string {
  return [
    '這一步還不能換手，還缺：',
    ...problems.map((p) => `- ${p}`),
    ...(files.length ? ['', '相關檔案：', ...files.slice(0, 30).map((f) => `- ${f}`)] : []),
    ...(restore ? ['', ...restoreLines(restore)] : []),
    '',
    `在這個對話裡補好，再執行一次 VF canvas node done${judge ? ' --verdict pass|fail' : ''}。報告沒有變就不用重附 --report。不該進版本庫的檔案刪掉或加進 .gitignore，不要硬 commit。只處理你在這一步改的檔案，沒有列出來的變動不是你的，不要動，也不要刪。`,
    '沒辦法補的話，把原因寫在最後的回覆裡停下，不要回報。',
  ].join('\n')
}

export interface AdjustBriefInput {
  title: string
  text: string
  /** The flow the person asked for. */
  kind?: ResearchKind
  currentKind?: ResearchKind
  version: number
  projectPath: string
  worktreePath?: string
  baseSha?: string
  stage?: string
  ownCriteria?: string[]
  note?: string
  /** A small change: its spec is short and has no plan. */
  quick?: boolean
  siblings: string[]
  canWrite: boolean
}

/** The session that weighs a person's change against the spec: read-only outside its own folder. */
export function adjustSystemPrompt(input: AdjustBriefInput): string {
  const lines = [
    '你在 VibeFlow 工廠評估使用者對一張進行中任務的調整。只評估，不寫程式碼：',
    `- 專案 ${input.projectPath}${input.worktreePath ? ` 與任務的 worktree ${input.worktreePath}` : ''} 唯讀，不能修改、不能 commit。`,
    '- 產出只寫在目前的工作目錄。裡面的 spec.md、plan.md、scope.json 是目前版本的副本，直接改成新版。',
  ]
  if (!input.canWrite) return [...lines, '', '這次啟動無法使用 VibeFlow CLI；評估完在最後的回覆說明結果。'].join('\n')
  return [
    ...lines,
    '',
    ...BOARD_CLI_SETUP,
    '',
    '回報：VF canvas adjust done --effect <none|spec|separate|flow> [--kind <feature|bug|refactor>] [--reason "<理由>"]',
    VF_NOTE,
    '檢查沒過時 VibeFlow 會告訴你缺什麼，補齊後再回報一次。使用者再補充時，更新同一份草稿並再回報一次。',
  ].join('\n')
}

export function adjustPrompt(input: AdjustBriefInput): string {
  const kind = input.kind ?? input.currentKind
  return [
    `任務：${input.title}（目前規格 v${input.version}${input.stage ? `，進行到「${input.stage}」` : '，還沒開始'}）`,
    ...(input.note ? [`這張任務的範圍：${input.note}`] : []),
    ...(input.ownCriteria?.length ? [`這張負責的驗收條件：${input.ownCriteria.join('、')}`] : []),
    ...(input.siblings.length ? [`同一份規劃的其他任務：${input.siblings.map((t) => `「${t}」`).join('、')}`] : []),
    ...(input.worktreePath && input.baseSha ? [`目前的改動：git -C '${input.worktreePath}' diff ${input.baseSha}`] : []),
    '',
    '## 使用者寫的內容',
    input.text,
    '',
    '## 判斷',
    '讀 spec.md、plan.md 和目前的改動，選一種：',
    '- none：沒有改到規格，例如提示做法或補背景。不用寫檔案。',
    '- spec：改到行為、驗收條件或範圍。更新 spec.md、plan.md、scope.json，並寫 adjust.json。',
    '- separate：可以獨立完成，和這張任務的目標無關。寫 adjust.json，不改規格。',
    '- flow：任務的類型變了，應該換流程。更新規格並補齊新類型需要的段落，帶 --kind。',
    '不確定有沒有改到規格時，選 spec。內容互相矛盾或看不懂時，把問題寫在最後的回覆停下來，不要回報。',
    '',
    'adjust.json 的格式：',
    '{ "changes": ["<規格差異，一條一句>"], "keeps": ["<已完成而且可以保留的部分>"], "tests": false, "affects": ["<也要跟著改的其他任務的標題>"], "separate": "<另開任務時要做什麼>" }',
    '- tests：已經寫好的測試需要跟著改時寫 true。',
    '- 驗收條件沿用原本的編號；新增的接著編，刪掉的編號不要再用。',
    ...(input.quick ? ['', '這張是「小改動」，沒有 plan.md。調整後還是小改動時（--effect spec），規格維持：', ...QUICK_FORMAT, '', '超過這個範圍就用 --effect flow 改成一般流程，spec.md 改寫成完整的規格，並新增 plan.md。'] : []),
    ...(kind && kind !== 'investigation' ? ['', `${RESEARCH_KIND_LABELS[kind]}的規格要包含：`, ...researchOutputs(kind)] : []),
    '',
    ...SCOPE_FORMAT,
  ].join('\n')
}

export interface PriorReport {
  nodeName: string
  seq: number
  verdict?: 'pass' | 'fail'
  text: string
  /** From a step that writes the code: a judge must not be led by it. */
  fromWriter?: boolean
}

export interface NodeBriefInput {
  taskTitle: string
  /** The duty and method of the step's role. */
  role?: string
  /** Where spec.md is, for a step that opens it itself. */
  specFile?: string
  /** The task's share of the research. */
  note?: string
  /** The other tasks split from the same research. */
  siblings?: { title: string; note?: string; criteria?: string[] }[]
  /** The criteria this task answers for, when the split says so. */
  ownCriteria?: string[]
  /** 驗收: the criteria its report must answer one by one. */
  contract?: CriteriaContract
  /** 驗收: what it failed last time, checked first. */
  lastFailed?: string[]
  loopName: string
  node: LoopNode
  /** Index of the node among the loop's nodes, from 1. */
  position: number
  total: number
  spec: string | null
  plan: string | null
  criteria: string
  reports: PriorReport[]
  baseSha?: string
  branch?: string
  /** The report this node was sent back with. */
  feedback?: string
  /** Locked files and the node that locked them. */
  locks: CanvasLock[]
  lockNames: Record<string, string>
  /** Locked files an earlier session changed: they go back first. */
  restore?: Restore
  /** Uncommitted in the worktree as this session starts. */
  found?: { others: string[]; unfinished: string[] }
  pr?: { number: number; url: string }
  /** watch_pr: what the PR watcher saw. */
  prEvent?: string
  /** Absent = 1. */
  specVersion?: number
  /** A night shift: nobody is there to answer. */
  unattended?: boolean
  /** Planned files the base changed since; the first step checks the plan still holds. */
  baseMoved?: string[]
  /** What the person added on the way without changing the spec. */
  hints?: string[]
  /** Paths of the files the person attached. */
  attachments?: string[]
  /** retro: one line per earlier run. */
  history?: string[]
  /** Decisions the plan left open, settled the way the research suggested. */
  assumptions?: ScopeQuestion[]
  /** The person saw them when confirming the plan. */
  assumptionsConfirmed?: boolean
  canWrite: boolean
}

function writeRule(node: LoopNode): string {
  if (node.write === 'none') return '寫入權限：唯讀。不能修改任何檔案（可以執行指令、跑測試）。'
  if (node.write === 'tests') {
    return `寫入權限：只改測試。只能改符合這些樣式的檔案：${(node.testPatterns ?? []).join('、') || '測試檔'}。`
  }
  return '寫入權限：可改程式碼。'
}

const NAMED = 30
const named = (files: readonly string[]) => `${files.slice(0, NAMED).join('、')}${files.length > NAMED ? `…等 ${files.length} 個` : ''}`

const CLIP = 12000
function clip(text: string): string {
  return text.length > CLIP ? `${text.slice(0, CLIP)}\n…（以下省略）` : text
}

/** Every task of a research carries the whole spec and plan, so a split one is told which part is its own. */
function scopeLines(input: NodeBriefInput): string[] {
  const note = input.note?.trim()
  const siblings = input.siblings ?? []
  const own = input.ownCriteria?.length ? [`負責的驗收條件：${input.ownCriteria.join('、')}`] : []
  if (!siblings.length) return note || own.length ? ['', '## 這張任務的範圍', ...(note ? [note] : []), ...own] : []
  return [
    '',
    '## 這張任務的範圍',
    `spec 和 plan 涵蓋整個研究，研究拆成 ${siblings.length + 1} 張任務。這張只負責：`,
    note || input.taskTitle,
    ...own,
    '',
    '其他任務負責，不要在這張做：',
    ...siblings.map((s) => `- 「${s.title}」${s.note?.trim() ? `：${s.note.trim()}` : ''}${s.criteria?.length ? `（${s.criteria.join('、')}）` : ''}`),
    '',
    '屬於其他任務的驗收條件不算這張的缺漏，在報告裡註明「不在這張任務」。',
    ...(input.node.judge ? ['這個任務的 diff 如果做了其他任務的部分，而這張不需要它也能運作，判定 fail 並列出是哪些改動。'] : []),
  ]
}

/** How a 驗收 report answers its criteria; also what a refused report is told. */
export function criteriaReportFormat(contract: CriteriaContract): string[] {
  return [
    '報告裡每一條驗收條件各寫一行，證據寫執行的指令與結果，或在頁面上看到的內容：',
    ...contract.ids.map((id) => `${id}: pass 或 fail｜<證據；fail 時寫怎麼重現、相關檔案>`),
    ...(contract.allowNa ? ['屬於其他任務的條件寫「n/a｜不在這張任務」。'] : []),
    `驗收條件以外的問題（例如專案的檢查沒過）寫成「${OTHER_RESULT}: fail｜<原因>」。`,
    '任何一行是 fail，就要判定 fail；判定 fail 時至少要有一行 fail。',
    '沒辦法驗證的條件不要寫 pass：把原因寫在最後的回覆裡停下來問使用者，先不要回報。',
  ]
}

/** The first message of a node's session: only what the node reads, plus how to finish. */
export function nodeBrief(input: NodeBriefInput): string {
  const { node } = input
  const lines = [
    `任務：${input.taskTitle}`,
    `你在 VibeFlow 工廠「${input.loopName}」閉環的第 ${input.position}/${input.total} 個節點「${node.name}」（${NODE_KIND_LABELS[node.kind]}）。這是一個新的 session，只做這個節點的事。`,
  ]
  // The step's own words come after the role's, and win.
  if (input.role) lines.push('', input.role, '', '以上和下面的內容不一致時，以下面的為準。')
  if (node.prompt.trim()) lines.push('', '## 基本限制', node.prompt.trim())
  if (node.principles?.length) lines.push('', '## 判斷準則', ...node.principles.map((p) => `- ${p}`))
  const cold = Boolean(input.specFile) && readsCold(node)
  if (!cold) lines.push(...scopeLines(input))
  lines.push('', writeRule(node))
  if (input.unattended) {
    lines.push(
      '',
      '## 現在是夜班，沒有人在線',
      '- 需要使用者決定時，把問題完整寫在最後的回覆停下來，不要回報完成。使用者早上會回答。',
      '- 有兩種可行的做法，而且選錯可以用一個 commit 還原時，選比較保守的那一種，寫進報告和 PR 的「假設」。會改變規格的行為或驗收條件時不適用，要停下來。',
      '- 不要 merge、force push、推到共用分支或送出 PR 回覆，也不要改規格沒寫的 lock 檔與 migration。'
    )
  }
  if (input.baseMoved?.length) {
    lines.push('', '## 先核對規格', `規格寫好之後，base 上這些檔案已經變了：${input.baseMoved.join('、')}。先看改了什麼，確認規格仍然成立再動手；不成立就把原因寫在最後的回覆停下來，不要回報完成。`)
  }
  if (input.locks.length) {
    lines.push('', '## 鎖定的檔案（不能修改）')
    for (const lock of input.locks) lines.push(`- 「${input.lockNames[lock.nodeId] ?? lock.nodeId}」節點：${lock.files.join('、')}`)
  }
  const { others = [], unfinished = [] } = input.found ?? {}
  if (others.length) lines.push('', '## 不是你的變動', `worktree 裡這些還沒 commit 的變動是使用者留下的，或使用者同意先不處理的。不要改、不要 commit、不要刪，它們不影響完成條件：${named(others)}`)
  if (unfinished.length) lines.push('', '## 上一個 session 沒做完的變動', `這些檔案改了但還沒 commit：${named(unfinished)}。先看內容，能用就接著做，不能用就還原。`)
  if (node.skills?.length) lines.push('', `這個節點使用的 skill：${node.skills.join('、')}`)
  const reasons = [input.restore && restoreLines(input.restore).join('\n'), input.feedback?.trim() && clip(input.feedback.trim())].filter(Boolean)
  if (reasons.length) lines.push('', '## 退回的原因（最優先）', reasons.join('\n\n'))
  if (input.prEvent) lines.push('', '## PR 狀況', input.prEvent)
  if (input.pr) lines.push('', `PR：#${input.pr.number} ${input.pr.url}`)
  if (input.pr && node.kind === 'open_pr') lines.push('這個 branch 已經有 PR：push 新的 commit 並更新 PR 內文，不要另開一個。')
  if (!cold && node.reads.includes('spec') && input.spec?.trim()) lines.push('', `## spec.md（規格 v${input.specVersion ?? 1}）`, clip(input.spec.trim()), '', '規格的內容互相衝突，或要做的事和規格衝突時，把衝突寫在最後的回覆停下來問使用者，不要自己選一邊，也不要回報完成。使用者在對話裡要求的內容和規格衝突時，指出衝突，請使用者改用工廠的「追加或調整」。')
  if (cold) lines.push('', '## 第二段才讀', '看完 diff、記下第一段的發現之後，才打開規格：', input.specFile!, ...scopeLines(input))
  if (input.hints?.length && !node.judge) lines.push('', '## 使用者的補充（規格沒有改變）', ...input.hints.map((h) => `- ${h}`))
  if (input.attachments?.length && node.reads.includes('spec')) lines.push('', '## 使用者附上的檔案', ...input.attachments.map((f) => `- ${f}`))
  if (input.assumptions?.length && (node.reads.includes('spec') || node.reads.includes('plan'))) {
    lines.push(
      '',
      input.assumptionsConfirmed ? '## 使用者已確認的選擇' : '## 假設（使用者還沒看過）',
      ...input.assumptions.map((a) => `- ${a.question} → ${a.suggestion}`),
      ...(node.kind === 'open_pr' && !input.assumptionsConfirmed ? ['把這些假設逐條列在 PR 內文的「假設」段落。'] : [])
    )
  }
  if (node.reads.includes('criteria') && input.criteria.trim()) lines.push('', '## 驗收條件', input.criteria.trim())
  if (node.reads.includes('plan') && input.plan?.trim()) lines.push('', '## plan.md', clip(input.plan.trim()))
  const reports = input.reports.filter((r) => !(node.judge && r.fromWriter))
  if (node.reads.includes('reports') && reports.length) {
    lines.push('', '## 前面節點的報告')
    for (const r of reports) {
      lines.push('', `### ${r.nodeName}（第 ${r.seq} 次執行${r.verdict ? `，判定 ${r.verdict}` : ''}）`, clip(r.text.trim()))
    }
  }
  if (node.reads.includes('diff') && input.baseSha) {
    lines.push('', '## 這個任務的 diff', `用 git diff ${input.baseSha}..HEAD 看這個任務到目前為止的改動${input.branch ? `（branch ${input.branch}）` : ''}。`)
  }
  if (input.history?.length) lines.push('', '## 這次的節點歷程', ...input.history.map((h) => `- ${h}`))
  if (node.kind === 'retro') {
    lines.push('', `寫品味候選：VF taste add --store-path "$VIBEFLOW_STORE_DIR" --project "$VIBEFLOW_PROJECT_PATH" --moment <${CATCH_MOMENTS.join('|')}> --statement "<做法>" --why "<為什麼>"`)
  }
  if (input.contract && input.lastFailed?.length) {
    lines.push('', '## 上次沒過的條件', `${input.lastFailed.join('、')}。先驗這幾條，但其他條件也要全部重驗，修正可能弄壞原本通過的部分。`)
  }
  const checks = node.checks.map((c) => CHECK_LABELS[c])
  lines.push('', '## 完成條件', ...(checks.length ? checks.map((c) => `- ${c}`) : ['- 做完這個節點的事']))
  if (!input.canWrite) {
    lines.push('', '這次啟動無法使用 VibeFlow CLI；做完時在最後的回覆說明結果，使用者會在工廠上處理。')
    return lines.join('\n')
  }
  const needsReport = node.judge || node.checks.includes('report') || Boolean(node.deliverable?.sections.length)
  const verdict = node.judge ? ' --verdict pass|fail' : ''
  lines.push(
    '',
    '## 結束時',
    ...BOARD_CLI_SETUP,
    needsReport
      ? `  VF canvas node done${verdict} --report - <<'REPORT'\n<報告內容>\nREPORT`
      : '  VF canvas node done',
    VF_NOTE,
    node.kind === 'watch_pr'
      ? '回報後這個 session 會留著等 PR 的下一個狀況，到時候直接送進這個對話，處理完再執行一次。'
      : '換手時這個 session 會結束，不等還在背景執行的指令；還需要它的結果就等它跑完再回報，不需要就先停掉。'
  )
  if (node.kind === 'verify') {
    lines.push('', '有畫面的條件要截圖存到 "$VIBEFLOW_ARTIFACTS_DIR"，檔名以條件編號開頭（例如 AC-2-empty.png），並把檔名寫進證據。使用者會直接看這些圖；沒有畫面就不用。')
  }
  if (input.contract) lines.push('', '## 報告格式（不符合會被拒絕）', ...criteriaReportFormat(input.contract))
  else if (node.judge) lines.push('判定 fail 時，報告要寫清楚哪一條沒過、怎麼重現，讓退回的節點照著改。')
  lines.push(...deliverableFormat(node))
  return lines.join('\n')
}

/** How a step's report is laid out; also what a refused report is told. */
export function deliverableFormat(node: Pick<LoopNode, 'kind' | 'deliverable'>): string[] {
  const { deliverable } = node
  if (!deliverable?.sections.length) return []
  return [
    '',
    `## ${deliverable.name}的格式（不符合會被拒絕）`,
    ...(node.kind === 'open_pr' ? ['PR 內文要有以下段落，回報時把 PR 內文的全文放進報告：'] : ['報告要有以下段落，沒有內容的寫「無」：']),
    ...deliverable.sections.map((s) => `## ${s}`),
  ]
}

/** A later PR event, for the session that handled the earlier ones. */
export function prEventMessage(event: string, canWrite: boolean, node?: Pick<LoopNode, 'kind' | 'deliverable'>): string {
  const lines = ['PR 有新的狀況，在這個對話裡接著處理：', '', event, '', '基本限制、寫入權限與完成條件跟之前一樣。']
  if (!canWrite) return [...lines, '做完時在最後的回覆說明結果。'].join('\n')
  return [...lines, '這個狀況處理完，再回報一次：', ...BOARD_CLI_SETUP, ...(node?.deliverable?.sections.length ? ["  VF canvas node done --report - <<'REPORT'\n<只寫這次狀況的處理紀錄>\nREPORT", VF_NOTE, ...deliverableFormat(node)] : ['  VF canvas node done', VF_NOTE])].join('\n')
}

/** A one-line summary of a finished run for the retro and the history tab. */
export function runLine(run: NodeRun, rounds?: number): string {
  const bits = [run.nodeName, run.result ?? '進行中']
  if (run.verdict) bits.push(`判定 ${run.verdict}`)
  if (rounds) bits.push(`退回 ${rounds} 次`)
  return bits.join(' · ')
}

export interface CloudBriefInput extends Pick<NodeBriefInput, 'taskTitle' | 'note' | 'siblings' | 'ownCriteria' | 'spec' | 'plan' | 'branch' | 'feedback' | 'hints' | 'assumptions' | 'baseMoved'> {
  /** The branch the PR goes to; absent = the repository's default. */
  base?: string
  /** What the PR's description must contain for VibeFlow to know it. */
  mark: string
  /** Names of the files the person attached, which stay on their computer. */
  attachments?: string[]
}

/**
 * The whole task for one cloud session. It sees the repository and nothing else
 * of this computer, so everything it needs is written out, and nothing of
 * VibeFlow's own commands is mentioned.
 */
export function cloudBrief(input: CloudBriefInput): string {
  const siblings = input.siblings ?? []
  const own = input.ownCriteria ?? []
  return [
    `任務：${input.taskTitle}`,
    '',
    '你要在雲端獨立完成這張任務，從寫程式到開好 Draft PR。規劃已經做完並經過確認，沒有人在線上回答問題。',
    '',
    '## 怎麼做',
    `1. 從分支 ${input.branch ?? '目前的分支'} 開始。環境指定你用別的分支時，就用它指定的分支，但要包含 ${input.branch ?? '這個分支'} 的內容。`,
    '2. 照 spec 與 plan 實作。spec 是約束，plan 是建議；範圍外的發現只記錄，不處理。',
    '3. 補上對應的測試，跑專案自己的檢查，並逐條驗證驗收條件。沒過就修到通過。',
    `4. commit、push，然後開一個 Draft PR${input.base ? `，base 是 ${input.base}` : ''}。專案有 PR 範本就照範本寫，並寫出每條驗收條件怎麼驗證、哪些沒有驗證。`,
    `5. PR 說明的最後一行原封不動寫上：${input.mark}`,
    '',
    '開 PR 是最後一步：全部做完才開，開了之後不要再 push，後續會由別人接手。不要 merge、force push 或推到共用分支。',
    '有兩種可行的做法時選比較保守的，寫進 PR 的「假設」。規格有矛盾、沒辦法做下去時，把原因寫在最後的回覆停下，不要開 PR。',
    ...(input.note || own.length || siblings.length ? [
      '',
      '## 這張任務的範圍',
      ...(input.note ? [input.note] : []),
      ...(own.length ? [`負責的驗收條件：${own.join('、')}`] : []),
      ...(siblings.length ? ['spec 和 plan 涵蓋整個規劃。其他任務負責的部分不要在這張做：', ...siblings.map((t) => `- 「${t.title}」${t.note?.trim() ? `：${t.note.trim()}` : ''}${t.criteria?.length ? `（${t.criteria.join('、')}）` : ''}`)] : []),
    ] : []),
    ...(input.feedback ? ['', '## 這次要處理的內容', input.feedback] : []),
    ...(input.hints?.length ? ['', '## 使用者補充', ...input.hints.map((h) => `- ${h}`)] : []),
    ...(input.assumptions?.length ? ['', '## 已經決定的事', ...input.assumptions.map((q) => `- ${q.question} → ${q.suggestion}`)] : []),
    ...(input.baseMoved?.length ? ['', `規劃之後 base 又改過這些檔案，先確認 plan 還適用：${named(input.baseMoved)}`] : []),
    ...(input.attachments?.length ? ['', `使用者附了檔案（${input.attachments.join('、')}），留在使用者的電腦上，你看不到；需要的內容以 spec 為準。`] : []),
    ...(input.spec ? ['', '## spec', input.spec] : []),
    ...(input.plan ? ['', '## plan', input.plan] : []),
  ].join('\n')
}
