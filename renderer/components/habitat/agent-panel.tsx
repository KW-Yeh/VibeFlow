import { useEffect, useState } from 'react'

import { HABITAT_LIMITS, type HabitatSnapshot } from '../../../packages/core/src/habitat'
import { AGENT_LABELS } from '@/components/canvas/cloud-select'
import { Problem, TellBox, FIELD } from '@/components/habitat/parts'
import { Button } from '@/components/ui/button'
import { habitat, useAction } from '@/lib/use-habitat'
import { cn } from '@/lib/utils'
import { basenameFromPath } from '@/lib/workspace-path'

type Agent = HabitatSnapshot['agents'][number]

/** How it is, what it last said, and a place to talk to it. */
export function AgentAbout({ agent, onTerminal }: { agent: Agent; onTerminal: () => void }) {
  const { busy, error, run } = useAction()
  const asleep = agent.status === 'asleep'
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 text-sm">
        {agent.status === 'waiting' ? (
          <div className="space-y-2 rounded-md border border-warning/50 px-3 py-2.5">
            <p className="font-medium text-warning">在等你回答</p>
            {agent.line && <p className="break-words">{agent.line}</p>}
            <p className="text-xs text-muted-foreground">要允許權限或選擇選項，請到終端機。</p>
            <Button size="sm" variant="outline" className="text-sm" onClick={onTerminal}>打開終端機</Button>
          </div>
        ) : agent.line && (
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">{agent.status === 'working' ? '正在說' : '最近說'}</p>
            <p className="break-words leading-6">{agent.line}</p>
          </div>
        )}
        {agent.personality && (
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">個性</p>
            <p className="whitespace-pre-wrap break-words leading-6">{agent.personality}</p>
          </div>
        )}
        {agent.strengths.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-xs text-muted-foreground">專長</p>
            <ul className="flex flex-wrap gap-1.5">{agent.strengths.map((word) => <li key={word} className="rounded-sm border border-border px-2 py-0.5">{word}</li>)}</ul>
          </div>
        )}
        <p className="break-words text-xs text-muted-foreground" title={agent.projectPath}>
          {[AGENT_LABELS[agent.agentCli], agent.model, agent.projectPath && `專案 ${basenameFromPath(agent.projectPath)}`].filter(Boolean).join(' · ')}
        </p>
      </div>
      <div className="shrink-0 space-y-2 border-t border-border px-4 py-3">
        <Problem>{error}</Problem>
        <TellBox of={agent.id} label={`傳訊息給${agent.name}`} placeholder={asleep ? `跟${agent.name}說話，它會先醒來` : `跟${agent.name}說話`} busy={busy} onSend={(text) => run(() => habitat().tellAgent(agent.id, text))} />
        <div className="flex items-center gap-2">
          {asleep
            ? <Button size="sm" variant="outline" className="text-sm" disabled={busy} onClick={() => void run(() => habitat().startAgent(agent.id))}>{busy ? '處理中…' : '喚醒'}</Button>
            : <Button size="sm" variant="outline" className="text-sm" disabled={busy} onClick={() => void run(() => habitat().stopAgent(agent.id))}>{busy ? '處理中…' : '停止'}</Button>}
          <span className="text-xs text-muted-foreground">{!asleep ? '停止後記憶和對話都會留著' : agent.startedAt ? '醒來後會接續上次的對話' : '還沒有對話過'}</span>
        </div>
      </div>
    </div>
  )
}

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
