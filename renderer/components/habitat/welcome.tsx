import { X } from 'lucide-react'
import { useState } from 'react'

import { Avatar, Problem, SURFACE } from '@/components/habitat/parts'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { detectAgents } from '@/lib/api'
import { blankDraft, EXAMPLES } from '@/lib/habitat-view'
import { habitat, useAction } from '@/lib/use-habitat'
import { cn } from '@/lib/utils'

/** What an empty habitat offers: three agents made in one click, or one's own. It stays until closed, so more than one can be taken. */
export function Welcome({ onOwn, onClose, className }: { onOwn: () => void; onClose: () => void; className?: string }) {
  const [made, setMade] = useState<string[]>([])
  const { busy, error, run } = useAction()
  const create = (example: (typeof EXAMPLES)[number]) => run(async () => {
    const found = await detectAgents().catch(() => [])
    const cli = found.length && !found.some((a) => a.id === 'claude') ? 'codex' : 'claude'
    await habitat().saveAgent({ ...blankDraft(example.color, cli), ...example, strengths: [...example.strengths], temperament: { ...example.temperament } })
    setMade((names) => [...names, example.name])
  })
  return (
    <section data-habitat-cover aria-label="開始使用" className={cn(SURFACE, 'pointer-events-auto max-h-full w-full max-w-3xl overflow-y-auto p-4', className)}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold">{made.length ? '還要再加一個嗎？' : '這裡還沒有人住'}</h2>
          <p className="text-sm text-muted-foreground">選一個開始，或自己設定。個性會影響它說話的方式，也看得出它走動的樣子。</p>
        </div>
        <IconButton aria-label="關閉" onClick={onClose}><X className="size-4" /></IconButton>
      </div>
      <ul className="mt-3 grid gap-x-5 gap-y-3 @min-[760px]/habitat:grid-cols-3">
        {EXAMPLES.map((example) => {
          const done = made.includes(example.name)
          return (
            <li key={example.name} className="flex flex-col gap-1.5">
              <div className="flex items-center gap-2">
                <Avatar agent={example} />
                <span className="text-sm font-medium">{example.name}</span>
                <span className="min-w-0 truncate text-xs text-muted-foreground">{example.strengths.join('、')}</span>
              </div>
              <p className="text-xs leading-5 text-muted-foreground @max-[760px]/habitat:line-clamp-2 @min-[760px]/habitat:flex-1">{example.personality}</p>
              <Button size="sm" variant="outline" className="self-start text-sm" disabled={busy || done} aria-label={`建立${example.name}`} onClick={() => void create(example)}>{done ? '已建立' : '建立'}</Button>
            </li>
          )
        })}
      </ul>
      <Problem>{error}</Problem>
      <Button size="sm" variant="ghost" className="-ml-2.5 mt-2 text-sm" onClick={onOwn}>自己設定一個…</Button>
    </section>
  )
}
