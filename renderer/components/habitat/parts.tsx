import { ArrowUp } from 'lucide-react'
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from 'react'

import type { AgentProfile, AgentStatus, Decision, PermissionRequest } from '../../../packages/agent-server/src/types'
import type { HabitatCli, HabitatStatus } from '../../../packages/core/src/habitat'
import { TaskEffortSelect } from '@/components/task-effort-slider'
import { useAgentModels, useModelEfforts } from '@/components/task-form-layout'
import { Button } from '@/components/ui/button'
import { fieldClass } from '@/components/ui/field'
import { IconButton } from '@/components/ui/icon-button'
import { Select } from '@/components/ui/select'
import { AGENT_WORD } from '@/lib/agent-view'
import { inkOn, insertMention, membersMatching, mentionAt, STATUS_WORD } from '@/lib/habitat-view'
import type { AgentEffort } from '@/lib/types'
import { agentServer } from '@/lib/use-agents'
import { useAction } from '@/lib/use-habitat'
import { cn } from '@/lib/utils'

/** What stands over the scene: nearly solid, so its text reads on a bright sky as on a dark floor. */
export const SURFACE = 'rounded-lg border border-border bg-background/92 shadow-lg'
export const FIELD = cn(fieldClass, 'px-2.5 py-1.5 text-sm')
export const DANGER = 'h-8 shrink-0 rounded-lg border border-destructive/50 px-3 text-sm text-destructive disabled:opacity-50'

export function Avatar({ agent, className }: { agent: Pick<AgentProfile, 'name' | 'color'>; className?: string }) {
  return (
    <span aria-hidden="true" className={cn('flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold', className)} style={{ background: agent.color, color: inkOn(agent.color) }}>
      {[...agent.name.trim()][0] ?? ''}
    </span>
  )
}

const WORDS = { ...STATUS_WORD, ...AGENT_WORD }
const MARK: Record<HabitatStatus | AgentStatus, string> = {
  asleep: 'ring-[1.5px] ring-inset ring-muted-foreground',
  idle: 'bg-muted-foreground',
  // The app's own colour for work, not the theme's accent, which may be close to the warning.
  working: 'bg-tag-blue',
  waiting: 'bg-warning',
  terminal: 'bg-tag-blue',
}

/** The state in a word, with a mark beside it. With `wordRef` the word is left empty, for who holds the ref to write. */
export function Status({ status, className, wordRef }: { status: HabitatStatus | AgentStatus; className?: string; wordRef?: Ref<HTMLSpanElement> }) {
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1.5 text-xs', status === 'waiting' ? 'text-warning' : 'text-muted-foreground', className)}>
      <span aria-hidden="true" className={cn('size-2 rounded-full', MARK[status])} />
      {wordRef ? <span ref={wordRef} /> : WORDS[status]}
    </span>
  )
}

export function Field({ label, note, children }: { label: string; note?: ReactNode; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-sm font-medium">{label}</span>
      {children}
      {note && <span className="text-xs text-muted-foreground">{note}</span>}
    </label>
  )
}

export function Problem({ children }: { children: ReactNode }) {
  return children ? <p role="alert" className="break-words text-sm text-destructive">{children}</p> : null
}

/** A strength from 0 to 100. `onDone` comes once the person lets go. */
export function Slider({ label, term, hint, value, mark, onInput, onDone, onPoint, ends }: {
  label: string
  term?: string
  hint?: string
  value: number
  /** Where the theme set it. */
  mark?: number
  onInput: (value: number) => void
  onDone?: () => void
  onPoint?: () => void
  /** What the two ends mean, under them. */
  ends?: [string, string]
}) {
  const id = useId()
  const moved = useRef(false)
  const done = () => {
    if (!moved.current) return
    moved.current = false
    onDone?.()
  }
  return (
    <div onPointerEnter={onPoint}>
      <div className="flex items-baseline gap-2">
        <label htmlFor={id} className="text-sm">{label}</label>
        {term && <span lang="en" className="min-w-0 truncate text-xs text-muted-foreground">{term}</span>}
        <span className="ml-auto text-xs tabular-nums text-muted-foreground">{value}</span>
      </div>
      <div className="relative">
        <input
          id={id}
          type="range"
          min={0}
          max={100}
          value={value}
          aria-describedby={hint ? `${id}-hint` : undefined}
          onFocus={onPoint}
          onChange={(event) => {
            moved.current = true
            onInput(Number(event.target.value))
          }}
          onPointerUp={done}
          onKeyUp={done}
          onBlur={done}
          className="relative z-10 block h-5 w-full cursor-pointer rounded-sm accent-primary outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        />
        {mark !== undefined && (
          // The thumb is 16px wide, so its middle never reaches the ends of the track.
          <span aria-hidden="true" className="absolute bottom-0 h-1 w-0.5 -translate-x-1/2 rounded-full bg-muted-foreground" style={{ left: `calc(8px + (100% - 16px) * ${mark / 100})` }} />
        )}
      </div>
      {ends && <div aria-hidden="true" className="flex justify-between text-xs text-muted-foreground"><span>{ends[0]}</span><span>{ends[1]}</span></div>}
      {hint && <span id={`${id}-hint`} hidden>{hint}</span>}
    </div>
  )
}

export interface RunChoice {
  agentCli: HabitatCli
  model?: string
  effort?: AgentEffort
}

/** Which CLI, model and effort, for an agent or a theme's designer. */
export function RunFields({ value, onChange }: { value: RunChoice; onChange: (patch: Partial<RunChoice>) => void }) {
  const models = useAgentModels(value.agentCli)
  const effort = (value.effort ?? 'auto') as AgentEffort
  const latest = useRef(onChange)
  latest.current = onChange
  const setEffort = useCallback((next: AgentEffort) => latest.current({ effort: next === 'auto' ? undefined : next }), [])
  const levels = useModelEfforts(models, value.agentCli, value.model ?? '', effort, setEffort)
  const listed = models ?? []
  return (
    <div className="grid grid-cols-2 gap-3">
      <Field label="CLI">
        <Select
          aria-label="CLI"
          value={value.agentCli}
          onChange={(agentCli) => onChange({ agentCli, model: undefined, effort: undefined })}
          className={FIELD}
          options={[{ value: 'claude', label: 'Claude' }, { value: 'codex', label: 'Codex' }]}
        />
      </Field>
      <Field label="推理強度">
        <TaskEffortSelect value={effort} onChange={setEffort} levels={levels} className={FIELD} />
      </Field>
      <div className="col-span-2">
        <Field label="模型">
          <Select
            aria-label="模型"
            value={value.model ?? ''}
            onChange={(model) => onChange({ model: model || undefined })}
            className={FIELD}
            options={[
              { value: '', label: 'CLI 預設' },
              ...(value.model && !listed.some((m) => m.id === value.model) ? [{ value: value.model, label: value.model }] : []),
              ...listed.map((m) => ({ value: m.id, label: m.label })),
            ]}
          />
        </Field>
      </div>
    </div>
  )
}

// What was typed and not sent outlives the panel it was typed in.
const unsent = new Map<string, string>()

export function TellBox({ of, label, placeholder, busy, members = [], onSend, instead, under }: {
  /** Whose words these are: each keeps its own unsent text. */
  of: string
  label: string
  placeholder: string
  busy: boolean
  /** Who an `@` can name; none = no list. */
  members?: readonly Pick<AgentProfile & { id: string }, 'id' | 'name' | 'color'>[]
  /** Whether it was sent. */
  onSend: (text: string) => Promise<boolean>
  /** Offered while it works: stop what it is at and do this. */
  instead?: (text: string) => Promise<boolean>
  /** What stands below it, given what is typed so far and a way to send that, or nothing, to somewhere else. */
  under?: (text: string, send: (by: (text: string) => Promise<boolean>) => void) => ReactNode
}) {
  const [text, setText] = useState(() => unsent.get(of) ?? '')
  const [caret, setCaret] = useState<number | null>(null)
  const [active, setActive] = useState(0)
  // The `@` whose list was closed or picked from; it stays closed while that one is typed on.
  const [dismissed, setDismissed] = useState<number | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const moveTo = useRef<number | null>(null)
  const listId = useId()

  const mention = caret === null ? null : mentionAt(text, caret)
  const matches = mention && mention.start !== dismissed ? membersMatching(members, mention.query) : []
  const chosen = Math.min(active, matches.length - 1)
  const optionId = (index: number) => `${listId}-${index}`

  const change = (next: string) => {
    setText(next)
    if (next) unsent.set(of, next)
    else unsent.delete(of)
  }
  const follow = (field: HTMLTextAreaElement) => {
    const at = field.selectionStart === field.selectionEnd ? field.selectionStart : null
    const next = at === null ? null : mentionAt(field.value, at)
    if (next?.query !== mention?.query || next?.start !== mention?.start) setActive(0)
    setDismissed((was) => (was === next?.start ? was : null))
    setCaret(at)
  }
  const pick = (name: string) => {
    if (!mention) return
    const next = insertMention(text, mention, name)
    change(next.text)
    setCaret(next.caret)
    setDismissed(mention.start)
    moveTo.current = next.caret
  }
  useLayoutEffect(() => {
    if (moveTo.current === null) return
    box.current?.setSelectionRange(moveTo.current, moveTo.current)
    moveTo.current = null
  }, [text])
  useEffect(() => {
    if (chosen >= 0) document.getElementById(optionId(chosen))?.scrollIntoView({ block: 'nearest' })
  }, [chosen])

  const send = async (by = onSend, empty = false) => {
    const sent = text.trim()
    // Waking an agent takes a while; what was typed since is another message.
    if ((sent || empty) && !busy && (await by(sent)) && unsent.get(of) === text) {
      change('')
      setDismissed(null)
    }
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return
    if (mention && matches.length) {
      const by = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
      const takes = (event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey
      if (by || takes || event.key === 'Escape') {
        event.preventDefault()
        if (by) setActive((chosen + by + matches.length) % matches.length)
        else if (takes) pick(matches[chosen].name)
        else setDismissed(mention.start)
        return
      }
    }
    if (event.key !== 'Enter' || event.shiftKey) return
    event.preventDefault()
    void send()
  }
  return (
    <>
    <div className="relative">
      {matches.length > 0 && (
        <ul id={listId} role="listbox" aria-label="點名成員" className="absolute inset-x-0 bottom-full z-10 mb-1 max-h-48 overflow-y-auto rounded-md border border-border bg-popover p-1 text-sm text-popover-foreground shadow-lg">
          {matches.map((member, index) => (
            <li
              key={member.id}
              id={optionId(index)}
              role="option"
              aria-selected={index === chosen}
              onMouseDown={(event) => event.preventDefault()}
              onPointerMove={() => setActive(index)}
              onClick={() => pick(member.name)}
              className={cn('flex cursor-pointer select-none items-center gap-2 rounded-sm px-2 py-1.5', index === chosen && 'bg-accent text-accent-foreground')}
            >
              <Avatar agent={member} className="size-6 text-xs" />
              <span className="min-w-0 truncate">{member.name}</span>
            </li>
          ))}
        </ul>
      )}
      <textarea
        ref={box}
        aria-label={label}
        aria-autocomplete={members.length ? 'list' : undefined}
        aria-controls={matches.length ? listId : undefined}
        aria-activedescendant={matches.length ? optionId(chosen) : undefined}
        rows={2}
        value={text}
        placeholder={placeholder}
        onChange={(event) => {
          change(event.target.value)
          follow(event.target)
        }}
        onSelect={(event) => follow(event.currentTarget)}
        onBlur={() => setCaret(null)}
        onKeyDown={onKeyDown}
        className={cn(FIELD, 'block resize-none pr-11 [scrollbar-width:none]')}
      />
      <IconButton aria-label="送出" title="送出（Enter）" disabled={busy || !text.trim()} onClick={() => void send()} className="absolute bottom-1.5 right-1.5 bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground">
        <ArrowUp className="size-4" />
      </IconButton>
    </div>
    {instead && text.trim() && <Button size="sm" variant="outline" className="mt-2 text-sm" disabled={busy} onClick={() => void send(instead)}>停下並改做這個</Button>}
    {under?.(text.trim(), (by) => void send(by, true))}
    </>
  )
}

/** Left and right go through the tabs, as in any tab list. */
export function Tabs<T extends string>({ label, tabs, value, onChange }: { label: string; tabs: readonly { id: T; label: string }[]; value: T; onChange: (next: T) => void }) {
  const step = (event: KeyboardEvent<HTMLElement>) => {
    const by = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (!by) return
    event.preventDefault()
    const at = (tabs.findIndex((t) => t.id === value) + by + tabs.length) % tabs.length
    event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[at].focus()
    onChange(tabs[at].id)
  }
  return (
    <div role="tablist" aria-label={label} onKeyDown={step} className="flex gap-1">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          role="tab"
          aria-selected={tab.id === value}
          tabIndex={tab.id === value ? 0 : -1}
          onClick={() => onChange(tab.id)}
          className={cn('rounded-sm px-2 py-1 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50', tab.id === value ? 'bg-foreground/10 font-medium text-foreground' : 'text-muted-foreground hover:text-foreground')}
        >
          {tab.label}
        </button>
      ))}
    </div>
  )
}

/** What an agent wants to do and may not without its person: all of it, and the answers. Whoever answers first decides. */
export function PermissionAsk({ name, request, goal = false }: { name: string; request: PermissionRequest; /** It is for a goal, which can be let do more of the same. */ goal?: boolean }) {
  const { busy, error, run } = useAction()
  const answer = (decision: Decision) => void run(() => agentServer().answer(request.id, decision))
  return (
    <section aria-label={`${name}要你允許`} className="space-y-2 rounded-md border border-warning/50 px-3 py-2.5 text-sm">
      <p><span className="font-medium text-warning">{name}要你允許</span>：{request.tool}</p>
      <pre role="region" aria-label="請求的完整內容" tabIndex={0} className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-sm bg-foreground/5 px-2.5 py-2 font-mono text-xs leading-5 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">{request.text}</pre>
      <Problem>{error}</Problem>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" className="text-sm" disabled={busy} onClick={() => answer('once')}>允許一次</Button>
        {goal && <Button size="sm" variant="outline" className="h-auto min-h-8 whitespace-normal py-1 text-left text-sm" disabled={busy} title={request.scope} onClick={() => answer('goal')}>這個工作都允許：{request.scope}</Button>}
        <Button size="sm" variant="ghost" className="text-sm" disabled={busy} onClick={() => answer('deny')}>拒絕</Button>
      </div>
    </section>
  )
}
