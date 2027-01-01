import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { useState } from 'react'

import type { AgentProfile } from '../../../packages/agent-server/src/types'
import { Avatar, Problem, SURFACE } from '@/components/habitat/parts'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { detectAgents } from '@/lib/api'
import { blankDraft, EXAMPLES, EXAMPLES_SHOWN, turnPage } from '@/lib/habitat-view'
import { agentServer } from '@/lib/use-agents'
import { useAction } from '@/lib/use-habitat'
import { cn } from '@/lib/utils'

const PAGES = Math.ceil(EXAMPLES.length / EXAMPLES_SHOWN)

/** Makes one of the suggested roles, run by the CLI there is. Answers its id. */
export async function makeAgent(example: (typeof EXAMPLES)[number]): Promise<string> {
  const found = await detectAgents().catch(() => [])
  const cli = found.length && !found.some((a) => a.id === 'claude') ? 'codex' : 'claude'
  const { characters: _none, ...blank } = blankDraft(example.color, cli)
  return (await agentServer().saveAgent({ ...blank, ...example, strengths: [...example.strengths], temperament: { ...example.temperament } })).id
}

/** The suggested roles, a few at a time, each made in one click; or one's own. It stays until closed, so more than one can be taken. */
export function Welcome({ agents, onOwn, onClose, className }: { agents: readonly Pick<AgentProfile, 'name'>[]; onOwn: () => void; onClose: () => void; className?: string }) {
  const [page, setPage] = useState(0)
  const { busy, error, run } = useAction()
  const turn = (by: 1 | -1) => setPage((now) => turnPage(now, by, EXAMPLES.length))
  return (
    <section data-habitat-cover aria-label="建議的角色" className={cn(SURFACE, 'pointer-events-auto max-h-full w-full max-w-3xl overflow-y-auto p-4', className)}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold">{agents.length ? '還要再加一個嗎？' : '這裡還沒有人住'}</h2>
          <p className="text-sm text-muted-foreground">每個角色負責工作的一個階段，可以在聊天室一起討論。建立後都能再修改。</p>
        </div>
        <IconButton aria-label="關閉" onClick={onClose}><X className="size-4" /></IconButton>
      </div>
      {/* All pages lie on top of each other, so turning one does not change the height. */}
      <div className="mt-3 grid">
        {Array.from({ length: PAGES }, (_, at) => (
          <ul key={at} aria-hidden={at !== page} className={cn('col-start-1 row-start-1 grid gap-x-5 gap-y-3 @min-[760px]/habitat:grid-cols-3', at !== page && 'invisible')}>
            {EXAMPLES.slice(at * EXAMPLES_SHOWN, (at + 1) * EXAMPLES_SHOWN).map((example) => {
              const done = agents.some((a) => a.name === example.name)
              return (
                <li key={example.name} className="flex flex-col gap-1.5">
                  <div className="flex items-center gap-2">
                    <Avatar agent={example} />
                    <span className="shrink-0 text-sm font-medium">{example.name}</span>
                    <span className="min-w-0 truncate text-xs text-muted-foreground">{example.strengths.join('、')}</span>
                  </div>
                  <p className="text-xs leading-5 text-muted-foreground @max-[760px]/habitat:line-clamp-2 @min-[760px]/habitat:flex-1">{example.personality}</p>
                  <Button size="sm" variant="outline" className="self-start text-sm" disabled={busy || done} aria-label={`建立${example.name}`} onClick={() => void run(() => makeAgent(example))}>{done ? '已建立' : '建立'}</Button>
                </li>
              )
            })}
          </ul>
        ))}
      </div>
      <Problem>{error}</Problem>
      <div className="mt-2 flex items-center gap-1">
        <Button size="sm" variant="ghost" className="-ml-2.5 text-sm" onClick={onOwn}>自己設定一個…</Button>
        <span className="flex-1" />
        <IconButton aria-label="上一頁角色" title="上一頁" onClick={() => turn(-1)}><ChevronLeft className="size-4" /></IconButton>
        <span role="status" className="min-w-10 text-center text-xs tabular-nums text-muted-foreground">{page + 1} / {PAGES}</span>
        <IconButton aria-label="下一頁角色" title="下一頁" onClick={() => turn(1)}><ChevronRight className="size-4" /></IconButton>
      </div>
    </section>
  )
}
