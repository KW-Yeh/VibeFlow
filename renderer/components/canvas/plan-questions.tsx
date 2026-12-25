import { fieldClass } from '@/components/ui/field'
import type { PlanDraft } from '@/lib/plan-draft'
import { cn } from '@/lib/utils'

/** What the plan assumed, each one open to change where it is read. */
export function PlanQuestions({ draft }: { draft: PlanDraft }) {
  if (!draft.questions.length) return null
  return (
    <ol className="flex flex-col gap-2.5">
      {draft.questions.map((q, i) => {
        const changed = draft.answers[i].trim() !== '' && draft.answers[i].trim() !== q.suggestion
        return (
          <li key={q.question} className="flex flex-col gap-1">
            <label className="flex flex-col gap-1 text-sm">
              <span className="break-words"><span className="tabular-nums text-muted-foreground">{i + 1}. </span>{q.question}</span>
              <textarea
                rows={1}
                value={draft.answers[i]}
                onChange={(event) => draft.setAnswer(i, event.target.value)}
                className={cn(fieldClass, 'field-sizing-content max-h-40 resize-none px-2 py-1.5 text-sm', changed && 'border-primary/60')}
              />
            </label>
            {changed && <span className="text-xs text-muted-foreground">原本的建議：{q.suggestion}</span>}
          </li>
        )
      })}
    </ol>
  )
}
