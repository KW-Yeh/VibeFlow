import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { fieldClass } from '@/components/ui/field'
import { SECTION_LABEL } from '@/components/ui/section-label'
import { deleteMemberGuard, resolveMemberProposal, saveMemberGuard } from '@/lib/api'
import type { Guard, GuardSpec, MemberProfile, MemberVersion, Proposal, RetroChangeRecord } from '@/lib/types'
import { cn } from '@/lib/utils'

type Act = <T>(fn: () => Promise<T>, after?: (value: T) => void) => Promise<void>

const TAG = 'shrink-0 rounded-sm border px-1.5 text-[11px] leading-5'

function guardTarget(g: GuardSpec): string {
  return g.type === 'command' ? `含「${g.match}」` : g.match
}

function guardOrigin(g: Guard): string {
  if (g.source.kind === 'user') return '你新增'
  return g.source.title ? `核准自覆盤「${g.source.title}」` : '核准自提議'
}

function proposalOrigin(p: Proposal): string {
  if (p.from.tidy) return '來自整理'
  return p.from.title ? `來自覆盤「${p.from.title}」` : '來自覆盤'
}

/** Proposals a retro made (agent-team D22): nothing takes effect until the person approves it. */
export function ProposalSection({ agentId, profile, busy, locked, act, onProfile }: {
  agentId: string
  profile: MemberProfile
  busy: boolean
  locked: boolean
  act: Act
  onProfile: (p: MemberProfile | null) => void
}) {
  if (profile.proposals.length === 0) return null
  return (
    <section className="space-y-2" aria-label="提議">
      <div className="flex items-center gap-2">
        <h3 className={SECTION_LABEL}>提議 · 覆盤建議的變更，你核准才生效</h3>
        <span className="rounded-full bg-warning px-2 text-xs font-medium leading-5 text-background">{profile.proposals.length}</span>
      </div>
      {locked && <p className="text-xs text-muted-foreground">覆盤進行中，結束後才能處理提議。</p>}
      <ul className="space-y-2">
        {profile.proposals.map((p) => (
          <ProposalCard key={p.id} agentId={agentId} proposal={p} disabled={busy || locked} act={act} onProfile={onProfile} />
        ))}
      </ul>
    </section>
  )
}

function ProposalCard({ agentId, proposal, disabled, act, onProfile }: {
  agentId: string
  proposal: Proposal
  disabled: boolean
  act: Act
  onProfile: (p: MemberProfile | null) => void
}) {
  const [dropLine, setDropLine] = useState(false)
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(proposal.kind === 'promote' ? proposal.text : '')
  const resolve = (input: { accept: boolean; guard?: GuardSpec; text?: string }) =>
    void act(() => resolveMemberProposal({ agentId, id: proposal.id, ...input, ...(input.accept && dropLine ? { dropInstructionLine: true } : {}) }), onProfile)

  const dropLineBox = proposal.kind === 'guard' && proposal.instructionLine && (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-1" checked={dropLine} onChange={(e) => setDropLine(e.target.checked)} />
      <span>同時從指示刪掉這句：<span className="text-muted-foreground">「{proposal.instructionLine}」</span></span>
    </label>
  )

  return (
    <li className="space-y-2 rounded-lg border border-border bg-card px-3 py-2.5 text-sm">
      {proposal.kind === 'guard' ? (
        <>
          <div className="flex items-center gap-2">
            <span className={cn(TAG, 'border-warning/45 text-warning')}>新守則</span>
            <span className="min-w-0 font-medium">禁止{proposal.guard.type === 'command' ? `指令${guardTarget(proposal.guard)}` : `使用 skill「${proposal.guard.match}」`}</span>
          </div>
          <p>理由：{proposal.guard.reason}</p>
          {proposal.quote && <p className="rounded-md bg-background px-2.5 py-1.5 text-xs text-muted-foreground">依據（{proposalOrigin(proposal)}）：「{proposal.quote}」</p>}
        </>
      ) : (
        <>
          <div className="flex items-center gap-2">
            <span className={cn(TAG, 'border-primary/45 text-primary')}>升格成指示</span>
            <span className="min-w-0 font-medium">「{proposal.text}」</span>
          </div>
          <p>理由：{proposal.reason}。核准後加到指示最後面，原本那條經驗刪掉。</p>
          <p className="text-xs text-muted-foreground">{proposalOrigin(proposal)}</p>
        </>
      )}

      {editing && proposal.kind === 'guard' ? (
        <GuardForm
          title="修改後核准守則"
          initial={proposal.guard}
          submitLabel="核准"
          disabled={disabled}
          extra={dropLineBox}
          onCancel={() => setEditing(false)}
          onSubmit={(guard) => resolve({ accept: true, guard })}
        />
      ) : editing && proposal.kind === 'promote' ? (
        <div className="space-y-1.5">
          <textarea className={cn(fieldClass, 'h-auto min-h-16 py-2')} aria-label="加到指示的文字" value={text} onChange={(e) => setText(e.target.value)} autoFocus />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setEditing(false)}>取消</Button>
            <Button size="sm" disabled={disabled || !text.trim()} onClick={() => resolve({ accept: true, text: text.trim() })}>核准</Button>
          </div>
        </div>
      ) : (
        <>
          {dropLineBox}
          <div className="flex gap-2">
            <Button size="sm" disabled={disabled} onClick={() => resolve({ accept: true })}>核准</Button>
            <Button variant="outline" size="sm" disabled={disabled} onClick={() => setEditing(true)}>修改後核准</Button>
            <Button variant="ghost" size="sm" disabled={disabled} onClick={() => resolve({ accept: false })}>拒絕</Button>
          </div>
        </>
      )}
    </li>
  )
}

/** Guards the host stops before the agent runs them (agent-team D21). */
export function GuardSection({ agentId, profile, busy, act, onProfile }: {
  agentId: string
  profile: MemberProfile
  busy: boolean
  act: Act
  onProfile: (p: MemberProfile | null) => void
}) {
  const [draft, setDraft] = useState<{ id?: string; spec: GuardSpec } | null>(null)
  const save = (spec: GuardSpec) =>
    void act(() => saveMemberGuard({ agentId, guard: { ...spec, ...(draft?.id ? { id: draft.id } : {}) } }), (p) => { onProfile(p); if (p) setDraft(null) })

  return (
    <section className="space-y-1.5">
      <div className="flex items-center gap-2">
        <h3 className={SECTION_LABEL}>守則 · 系統在 agent 執行前擋下</h3>
        {!draft && (
          <Button variant="ghost" size="sm" className="ml-auto" onClick={() => setDraft({ spec: { type: 'command', match: '', reason: '' } })}>
            <Plus />新增
          </Button>
        )}
      </div>
      {profile.guards.length === 0 && !draft && <p className="text-sm text-muted-foreground">還沒有守則。一定不能做的指令或 skill 寫在這裡，系統會在 agent 執行前擋下。</p>}
      <ul className="space-y-1">
        {profile.guards.map((g) => (
          <li key={g.id} className="flex items-center gap-2 rounded-md border border-border px-2.5 py-1.5 text-sm">
            <span className={cn(TAG, 'border-input text-muted-foreground')}>{g.type === 'command' ? '指令' : 'skill'}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate">{guardTarget(g)}</span>
              <span className="block truncate text-xs text-muted-foreground">{g.reason} · {guardOrigin(g)}</span>
            </span>
            {!profile.codexEnforced && <span className="shrink-0 text-xs text-muted-foreground" title="Codex 卡片只把守則寫進啟動說明，不會擋下">Codex 只提示</span>}
            <Button variant="ghost" size="sm" aria-label={`編輯守則 ${g.match}`} disabled={busy} onClick={() => setDraft({ id: g.id, spec: { type: g.type, match: g.match, reason: g.reason } })}>
              <Pencil />
            </Button>
            <Button variant="ghost" size="sm" aria-label={`刪除守則 ${g.match}`} disabled={busy} onClick={() => void act(() => deleteMemberGuard({ agentId, id: g.id }), onProfile)}>
              <Trash2 />
            </Button>
          </li>
        ))}
      </ul>
      {draft && (
        <GuardForm
          key={draft.id ?? 'new'}
          title={draft.id ? '編輯守則' : '新增守則'}
          initial={draft.spec}
          submitLabel="儲存"
          disabled={busy}
          onCancel={() => setDraft(null)}
          onSubmit={save}
        />
      )}
    </section>
  )
}

function GuardForm({ title, initial, submitLabel, disabled, extra, onCancel, onSubmit }: {
  title: string
  initial: GuardSpec
  submitLabel: string
  disabled: boolean
  extra?: React.ReactNode
  onCancel: () => void
  onSubmit: (spec: GuardSpec) => void
}) {
  const [spec, setSpec] = useState<GuardSpec>(initial)
  const match = spec.match.trim()
  const ready = [...match].length >= 3 && Boolean(spec.reason.trim())
  return (
    <div className="space-y-2.5 rounded-md border border-border p-2.5" role="group" aria-label={title}>
      <p className="text-sm font-medium">{title}</p>
      <label className="block space-y-1">
        <span className={SECTION_LABEL}>擋下的對象</span>
        <select className={fieldClass} value={spec.type} onChange={(e) => setSpec((s) => ({ ...s, type: e.target.value as GuardSpec['type'] }))}>
          <option value="command">指令包含這段文字</option>
          <option value="skill">skill 名稱是</option>
        </select>
      </label>
      <label className="block space-y-1">
        <span className={SECTION_LABEL}>比對文字</span>
        <input className={fieldClass} value={spec.match} maxLength={200} onChange={(e) => setSpec((s) => ({ ...s, match: e.target.value.replace(/[\r\n]/g, '') }))} autoFocus />
        <span className="block text-xs text-muted-foreground">3 到 200 個字元，不能換行。只比對文字，不支援正規表示式。</span>
      </label>
      <label className="block space-y-1">
        <span className={SECTION_LABEL}>理由（擋下時 agent 會看到）</span>
        <input className={fieldClass} value={spec.reason} maxLength={300} onChange={(e) => setSpec((s) => ({ ...s, reason: e.target.value }))} />
      </label>
      {extra}
      <p className="rounded-md bg-background px-2.5 py-1.5 text-xs text-muted-foreground">Claude 卡片會在執行前擋下；Codex 卡片只把守則寫進啟動說明，不會擋。守則不是安全邊界，agent 仍可能用別的寫法繞過。</p>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" onClick={onCancel}>取消</Button>
        <Button size="sm" disabled={disabled || !ready} onClick={() => onSubmit({ type: spec.type, match, reason: spec.reason.trim() })}>{submitLabel}</Button>
      </div>
    </div>
  )
}

const CHANGE_TAG: Record<RetroChangeRecord['op'], { label: string; tone: string }> = {
  addEntry: { label: '新增', tone: 'border-success/45 text-success' },
  editEntry: { label: '修改', tone: 'border-primary/45 text-primary' },
  removeEntry: { label: '刪除', tone: 'border-destructive/45 text-destructive' },
  saveSkill: { label: '寫 skill', tone: 'border-tag-teal/45 text-tag-teal' },
  removeSkill: { label: '刪 skill', tone: 'border-destructive/45 text-destructive' },
  mergeIntoSkill: { label: '合併成 skill', tone: 'border-tag-teal/45 text-tag-teal' },
}

function changeText(c: RetroChangeRecord): string {
  switch (c.op) {
    case 'addEntry': return `「${c.text}」`
    case 'editEntry': return `「${c.from}」→「${c.text}」`
    case 'removeEntry': return `「${c.from}」`
    case 'saveSkill':
    case 'removeSkill': return c.name
    case 'mergeIntoSkill': return `${c.name} ← ${[c.entries.length ? `${c.entries.length} 條經驗` : '', c.skills.length ? c.skills.join('、') : ''].filter(Boolean).join('、')}`
  }
}

/** One version, opened: the retro's changes with their reasons, then the experience it left. */
export function VersionChanges({ version }: { version: MemberVersion }) {
  return (
    <div className="space-y-1.5 border-t border-border px-3 py-2 text-xs">
      {version.changes?.length ? (
        <ul className="space-y-1">
          {version.changes.map((c, i) => (
            <li key={i} className="flex items-baseline gap-2">
              <span className={cn(TAG, CHANGE_TAG[c.op].tone)}>{CHANGE_TAG[c.op].label}</span>
              <span className="min-w-0 break-words">{changeText(c)}<span className="text-muted-foreground">：{c.reason}</span></span>
            </li>
          ))}
        </ul>
      ) : null}
      {version.droppedProposals ? <p className="text-muted-foreground">另有 {version.droppedProposals} 個提議因待確認已滿而略過</p> : null}
      <details>
        <summary className="cursor-pointer text-primary">這版的完整經驗</summary>
        <p className="mt-1 whitespace-pre-wrap">{version.experience.trim() || '（沒有經驗）'}</p>
        <p className="mt-1 text-muted-foreground">skill：{Object.keys(version.skills).join('、') || '無'}{version.changedSkills.length ? `（這版改了 ${version.changedSkills.join('、')}）` : ''}</p>
      </details>
    </div>
  )
}
