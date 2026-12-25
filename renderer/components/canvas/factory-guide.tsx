import { ClipboardCheck, FileSearch, GitPullRequestDraft, Hammer } from 'lucide-react'

import { setFactoryDraft, requestFactoryFocus } from '@/lib/factory-draft'

const STAGES = [
  { icon: FileSearch, title: '規劃', text: '讀專案、寫規格。不確定的地方會停下來問你。' },
  { icon: ClipboardCheck, title: '你確認', text: '看驗收條件與範圍，想改的直接寫。' },
  { icon: Hammer, title: '自動執行', text: '實作、驗收、審查，沒過會自己退回重做。' },
  { icon: GitPullRequestDraft, title: 'Draft PR', text: '開好 PR，接著處理留言、CI 與衝突。' },
]

const EXAMPLES = [
  '匯出報表時，加上目前的篩選條件',
  '搜尋結果超過 200 筆時畫面會卡住，不能改 API 格式',
  '為什麼首頁第一次打開要等 5 秒？',
]

/** The first visit: what happens to a sentence written above, and three to start from. */
export function FactoryGuide() {
  return (
    <section aria-label="工廠怎麼運作" className="flex flex-col gap-6">
      <ol className="grid gap-px overflow-hidden rounded-xl border border-border bg-border @min-[560px]/list:grid-cols-2 @min-[960px]/list:grid-cols-4">
        {STAGES.map((stage, i) => (
          <li key={stage.title} className="flex flex-col gap-2 bg-card p-4">
            <span className="flex items-center gap-2">
              <stage.icon aria-hidden="true" className="size-4 text-primary" />
              <span className="text-sm font-semibold">{i + 1}. {stage.title}</span>
            </span>
            <span className="text-sm text-muted-foreground">{stage.text}</span>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted-foreground">試試看：</span>
        {EXAMPLES.map((example) => (
          <button
            key={example}
            type="button"
            onClick={() => {
              setFactoryDraft({ text: example })
              requestFactoryFocus('composer')
            }}
            className="rounded-full border border-border px-3 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {example}
          </button>
        ))}
      </div>
    </section>
  )
}
