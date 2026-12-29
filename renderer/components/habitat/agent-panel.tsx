import { useCallback, useEffect, useState } from 'react'

import { LIMITS, type AgentView, type MemoryStat, type MemoryVersion, type Proposal } from '../../../packages/agent-server/src/types'
import { FIELD, Problem } from '@/components/habitat/parts'
import { Button } from '@/components/ui/button'
import { stamp } from '@/lib/agent-view'
import { agentServer } from '@/lib/use-agents'
import { useAction } from '@/lib/use-habitat'
import { cn } from '@/lib/utils'

const BY: Record<MemoryVersion['by'], string> = { person: '你改的', agent: '它自己寫的', proposal: '接受的提案', start: '一開始' }

/** One memory file, an agent's own or what they all know of their person, and every version of it. */
export function MemoryEditor({ id, name, note, onDirty }: { id: string; name: string; note: string; onDirty: (dirty: boolean) => void }) {
  const [saved, setSaved] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [kept, setKept] = useState<{ versions: MemoryVersion[]; stats: MemoryStat[] }>({ versions: [], stats: [] })
  const [looking, setLooking] = useState<{ version: number; text: string } | null>(null)
  const { busy, error, run } = useAction()
  const changed = saved !== null && text !== saved
  const read = useCallback(() => run(async () => {
    const found = await agentServer().readMemory(id)
    setSaved(found)
    setText(found)
    setKept(await agentServer().memoryVersions(id))
  }), [id, run])
  useEffect(() => { void read() }, [read])
  useEffect(() => onDirty(changed), [changed, onDirty])
  useEffect(() => () => onDirty(false), [onDirty])
  const write = (next: string) => run(async () => {
    await agentServer().writeMemory(id, next)
    setSaved(next)
    setText(next)
    setLooking(null)
    setKept(await agentServer().memoryVersions(id))
  })
  const latest = kept.versions.reduce((max, v) => Math.max(max, v.version), 0)

  if (looking) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-2 px-4 py-3">
        <p className="text-xs text-muted-foreground">第 {looking.version} 版</p>
        <pre tabIndex={0} role="region" aria-label={`第 ${looking.version} 版的內容`} className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border px-2.5 py-1.5 font-mono text-sm leading-6 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">{looking.text}</pre>
        <Problem>{error}</Problem>
        <div className="flex items-center gap-2">
          <Button size="sm" className="text-sm" disabled={busy || looking.text === saved} onClick={() => void write(looking.text)}>還原成這一版</Button>
          <Button size="sm" variant="ghost" className="text-sm" onClick={() => setLooking(null)}>回目前的內容</Button>
        </div>
      </div>
    )
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-4 py-3">
      <p className="text-xs leading-5 text-muted-foreground">{note}</p>
      <textarea
        aria-label={name}
        rows={12}
        value={text}
        disabled={saved === null}
        maxLength={LIMITS.memory}
        placeholder={saved === null ? '讀取中…' : '還沒有記下任何事'}
        spellCheck={false}
        onChange={(event) => setText(event.target.value)}
        className={cn(FIELD, 'min-h-40 flex-1 resize-none font-mono leading-6')}
      />
      <Problem>{error}</Problem>
      <div className="flex items-center gap-2">
        <Button size="sm" className="text-sm" disabled={busy || !changed} onClick={() => void write(text)}>儲存</Button>
        {changed
          ? <Button size="sm" variant="ghost" className="text-sm" disabled={busy} onClick={() => setText(saved ?? '')}>復原變更</Button>
          : <Button size="sm" variant="ghost" className="text-sm" disabled={busy} onClick={() => void read()}>重新讀取</Button>}
      </div>
      {kept.versions.length > 0 && (
        <details className="shrink-0">
          <summary className="cursor-pointer rounded-sm text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50">版本（{kept.versions.length}）</summary>
          <ul className="mt-1 max-h-60 overflow-y-auto">
            {[...kept.versions].sort((a, b) => b.version - a.version).map((v) => {
              const stat = kept.stats.find((s) => s.version === v.version)
              return (
                <li key={v.version}>
                  <button type="button" disabled={busy || changed} title={changed ? '先儲存或復原目前的變更' : undefined} onClick={() => void run(async () => setLooking({ version: v.version, text: await agentServer().memoryVersion(id, v.version) }))} className="flex w-full items-baseline gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-foreground/5 focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50">
                    <span className="shrink-0 tabular-nums">第 {v.version} 版{v.version === latest && '（目前）'}</span>
                    <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{BY[v.by]}{stat && `・第一次就通過 ${stat.passed}／${stat.judged}`}</span>
                    <time dateTime={new Date(v.at).toISOString()} className="shrink-0 text-xs tabular-nums text-muted-foreground">{stamp(v.at)}</time>
                  </button>
                </li>
              )
            })}
          </ul>
        </details>
      )}
    </div>
  )
}

const LAYER: Record<Proposal['layer'], (name: string) => string> = { agent: (name) => `${name}的記憶`, user: () => '關於你，所有 agent 都會讀到', skill: () => '新的 skill，存進 Library' }

function ProposalCard({ proposal, name, onSource }: { proposal: Proposal; name: string; onSource: (goalId: string, seq: number) => void }) {
  const [text, setText] = useState(proposal.text)
  const { busy, error, run } = useAction()
  return (
    <li className="space-y-2 rounded-md border border-border px-3 py-3">
      <h3 className="break-words text-sm font-semibold">{proposal.title}</h3>
      <p className="text-xs text-muted-foreground">{LAYER[proposal.layer](name)}</p>
      <textarea aria-label={`提案內容：${proposal.title}`} rows={Math.min(10, Math.max(2, text.split('\n').length + 1))} value={text} onChange={(event) => setText(event.target.value)} className={cn(FIELD, 'block leading-6')} />
      <p className="whitespace-pre-wrap break-words text-xs leading-5 text-muted-foreground">為什麼：{proposal.why}</p>
      <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">來源：
        {proposal.sources.map((seq) => <button key={seq} type="button" onClick={() => onSource(proposal.goalId, seq)} className="rounded-sm text-primary underline-offset-2 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50">記錄 #{seq}</button>)}
      </p>
      <Problem>{error}</Problem>
      <div className="flex gap-2">
        <Button size="sm" className="text-sm" disabled={busy || !text.trim()} onClick={() => void run(() => agentServer().acceptProposal(proposal.id, text === proposal.text ? undefined : text))}>接受</Button>
        <Button size="sm" variant="ghost" className="text-sm" disabled={busy} title="之後不會再提同樣的事" onClick={() => void run(() => agentServer().rejectProposal(proposal.id))}>拒絕</Button>
      </div>
    </li>
  )
}

/** What the agents would like to remember from what they did; nothing of it counts until it is accepted. */
export function Proposals({ proposals, agents, onSource }: { proposals: readonly Proposal[]; agents: readonly AgentView[]; onSource: (goalId: string, seq: number) => void }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
      {proposals.length === 0
        ? <p className="text-sm leading-6 text-muted-foreground">沒有等你確認的提案。目標結束後，agent 會回顧做過的事，把值得記住的提出來。</p>
        : <ul className="space-y-3">{proposals.map((p) => <ProposalCard key={p.id} proposal={p} name={agents.find((a) => a.id === p.agentId)?.name ?? ''} onSource={onSource} />)}</ul>}
    </div>
  )
}
