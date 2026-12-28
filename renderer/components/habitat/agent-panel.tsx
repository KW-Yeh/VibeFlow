import { useEffect, useState } from 'react'

import { HABITAT_LIMITS, type HabitatSnapshot } from '../../../packages/core/src/habitat'
import { FIELD, Problem } from '@/components/habitat/parts'
import { Button } from '@/components/ui/button'
import { habitat, useAction } from '@/lib/use-habitat'
import { cn } from '@/lib/utils'

type Agent = HabitatSnapshot['agents'][number]

/** MEMORY.md, which the agent writes and its person may correct. */
export function AgentMemory({ agent, onDirty }: { agent: Agent; onDirty: (dirty: boolean) => void }) {
  const [saved, setSaved] = useState<string | null>(null)
  const [text, setText] = useState('')
  const { busy, error, run } = useAction()
  const changed = saved !== null && text !== saved
  const read = () => run(async () => {
    const found = await habitat().readMemory(agent.id)
    setSaved(found)
    setText(found)
  })
  useEffect(() => { void read() }, [agent.id])
  useEffect(() => onDirty(changed), [changed, onDirty])
  useEffect(() => () => onDirty(false), [onDirty])

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 px-4 py-3">
      <p className="text-xs text-muted-foreground">{agent.name}自己寫下的事。你可以修改，它下次讀取時就會照新的內容。</p>
      <textarea
        aria-label={`${agent.name}的記憶`}
        rows={16}
        value={text}
        disabled={saved === null}
        maxLength={HABITAT_LIMITS.memory}
        placeholder={saved === null ? '讀取中…' : '還沒有記下任何事'}
        spellCheck={false}
        onChange={(event) => setText(event.target.value)}
        className={cn(FIELD, 'min-h-0 flex-1 resize-none font-mono leading-6')}
      />
      <Problem>{error}</Problem>
      <div className="flex items-center gap-2">
        <Button size="sm" className="text-sm" disabled={busy || !changed} onClick={() => void run(async () => { await habitat().writeMemory(agent.id, text); setSaved(text) })}>儲存</Button>
        {changed
          ? <Button size="sm" variant="ghost" className="text-sm" disabled={busy} onClick={() => setText(saved ?? '')}>復原變更</Button>
          : <Button size="sm" variant="ghost" className="text-sm" disabled={busy} onClick={() => void read()}>重新讀取</Button>}
      </div>
    </div>
  )
}
