import { ChevronDown, ChevronRight, Download, Loader2, Pencil, Plus, RotateCcw, Sparkles, Trash2, TriangleAlert } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import { DialogShell } from '@/components/ui/dialog-shell'
import { fieldClass } from '@/components/ui/field'
import { SECTION_LABEL } from '@/components/ui/section-label'
import { assignedCards, cardUsage } from '@/lib/agent-crew'
import {
  deleteMemberSkill,
  getMemberProfile,
  getMemberVersion,
  markMemberSeen,
  removeAgent,
  retroMember,
  tidyMember,
  rollbackMember,
  saveMemberSkill,
  setMemberExperience,
} from '@/lib/api'
import type {
  AgentSeat,
  BoardState,
  MemberProfile,
  MemberVersion,
  MemberVersionMeta,
  ResolvedSkin,
  SeatStatus,
  Task,
  TaskProgress,
} from '@/lib/types'
import { cn } from '@/lib/utils'

import { errorMessage, formatTokens, SeatAvatar, StatusPill, tokensTotal } from './crew-parts'
import { downloadMembers } from './member-transfer'
import { GuardSection, ProposalSection, VersionChanges } from './member-rules'

const EXPERIENCE_MAX = 4000
const RETRO_EXPERIENCE_MAX = 1500
const SKILL_COUNT_MAX = 10
const VERSIONS_SHOWN = 3
const NEW_SKILL = (name: string) => `---\nname: ${name}\ndescription: 什麼時候用這個 skill\n---\n\n`

function versionLabel(v: MemberVersionMeta): string {
  if (v.source.kind === 'retro') return `覆盤「${v.source.title}」${v.summary ? `：${v.summary}` : ''}`
  if (v.source.kind === 'tidy') return `整理${v.summary ? `：${v.summary}` : ''}`
  if (v.summary) return v.summary
  return v.source.kind === 'rollback' ? `回到 v${v.source.from}` : v.source.kind === 'import' ? '匯入' : '你編輯'
}

/** A member's side panel (agent-team D4–D8): instruction, experience and its versions, skills, cards. */
export function SeatDetail({
  seat,
  index,
  status,
  skin,
  board,
  progress,
  onEdit,
  session,
  onOpenWorkspace,
  onOpenSheet,
  onClose,
}: {
  seat: AgentSeat
  index: number
  status: SeatStatus
  skin: ResolvedSkin
  board: BoardState
  progress: Record<string, TaskProgress | null | undefined>
  onEdit: () => void
  /** The member's session link or the button that opens one. */
  session: ReactNode
  onOpenWorkspace: (taskId: string) => void
  onOpenSheet: (taskId: string) => void
  onClose: () => void
}) {
  const [profile, setProfile] = useState<MemberProfile | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [experienceDraft, setExperienceDraft] = useState<string | null>(null)
  const [openVersion, setOpenVersion] = useState<MemberVersion | null>(null)
  const [allVersions, setAllVersions] = useState(false)
  const [skillDraft, setSkillDraft] = useState<{ name: string; content: string; isNew: boolean } | null>(null)
  const running = assignedCards(seat, board)
  const history = board.done.filter((t) => t.agentId === seat.id).slice(0, 5)
  const retroRunning = seat.retro?.state === 'running'
  const unseen = (seat.version ?? 0) > (seat.seenVersion ?? 0)

  useEffect(() => {
    let live = true
    void getMemberProfile(seat.id).then((p) => { if (live && p) setProfile(p) }).catch((e) => { if (live) setError(errorMessage(e)) })
    return () => { live = false }
  }, [seat.id, seat.version, seat.retro?.state])

  // Opening the panel is looking at the newest version.
  useEffect(() => {
    if (unseen) void markMemberSeen(seat.id).catch(() => {})
  }, [seat.id, unseen])

  async function act<T>(fn: () => Promise<T>, after?: (value: T) => void) {
    setBusy(true)
    setError(null)
    try {
      const value = await fn()
      after?.(value)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const keepProfile = (p: MemberProfile | null) => { if (p) setProfile(p) }

  const retroTitle = seat.retro ? [...board.done, ...board.in_progress, ...board.backlog].find((t) => t.id === seat.retro!.taskId)?.title : undefined

  return (
    <DialogShell
      title={seat.name}
      description={profile ? `經驗 v${profile.version}` : undefined}
      showHeader
      motionVariant="drawer"
      saving={busy}
      onClose={onClose}
      contentClassName="max-w-lg"
      bodyClassName="space-y-5"
      footer={
        confirming ? (
          <div className="space-y-2">
            <p className="text-sm">
              {running.length
                ? `「${seat.name}」的 ${running.length} 張卡片會留在看板上繼續執行，只是不再屬於任何成員。它的指示、經驗、版本與 skill 會一起刪除。`
                : `移除「${seat.name}」？它的指示、經驗、版本與 skill 會一起刪除，歷史卡片保留。要留著就先匯出。`}
            </p>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfirming(false)} disabled={busy}>取消</Button>
              <Button variant="destructive" onClick={() => void act(() => removeAgent(seat.id), onClose)} disabled={busy}>
                {busy && <Loader2 className="animate-spin" />}
                確認移除
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <div className="flex justify-between gap-2">
              <Button variant="ghost" onClick={() => setConfirming(true)}><Trash2 />移除</Button>
              <div className="flex min-w-0 gap-2">
                {session}
                <Button variant="outline" onClick={() => void act(() => downloadMembers({ agentIds: [seat.id] }, seat.name))}><Download />匯出</Button>
                <Button variant="outline" onClick={onEdit}><Pencil />編輯</Button>
              </div>
            </div>
          </div>
        )
      }
    >
      <div className="flex items-center gap-3">
        <SeatAvatar skin={skin} seat={seat} index={index} status={status.status} size={72} />
        <div className="min-w-0 flex-1 space-y-1">
          <StatusPill skin={skin} status={status} />
          <p className="text-xs text-muted-foreground">同時上限 {status.limit}{seat.retroUsage ? ` · 覆盤用量 ${formatTokens(tokensTotal(seat.retroUsage))} tokens` : ''}</p>
        </div>
      </div>

      {profile && <ProposalSection agentId={seat.id} profile={profile} busy={busy} locked={retroRunning} act={act} onProfile={keepProfile} />}

      <section className="space-y-1.5">
        <h3 className={SECTION_LABEL}>指示（只有你能改）</h3>
        <p className="whitespace-pre-wrap rounded-md bg-muted/40 px-2.5 py-2 text-sm">
          {profile ? profile.instructions.trim() || <span className="text-muted-foreground">還沒有指示。按「編輯」寫下它負責什麼。</span> : '…'}
        </p>
      </section>

      <section className="space-y-1.5">
        <div className="flex items-center gap-2">
          <h3 className={SECTION_LABEL}>經驗 · 覆盤自動更新</h3>
          {experienceDraft === null && profile && (
            <Button
              variant="outline"
              size="sm"
              className={cn('ml-auto', seat.tidyDue && 'border-warning/50 text-warning')}
              disabled={busy || retroRunning}
              title={retroRunning ? '覆盤結束後才能整理' : '把主題知識移進 skill、刪掉重複的條目，結果會存成新版本'}
              onClick={() => void act(() => tidyMember(seat.id))}
            >
              <Sparkles />整理
            </Button>
          )}
          {experienceDraft === null && profile && (
            <Button variant="ghost" size="sm" disabled={retroRunning} title={retroRunning ? '覆盤結束後才能編輯' : undefined} onClick={() => setExperienceDraft(profile.experience)}>
              <Pencil />編輯
            </Button>
          )}
        </div>
        {seat.tidyDue && profile && experienceDraft === null && !retroRunning && (
          <p className="flex items-start gap-2 rounded-md bg-warning/10 px-2.5 py-2 text-xs text-warning">
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
            <span>經驗 {[...profile.experience.trim()].length.toLocaleString()} 字，超過覆盤上限 {RETRO_EXPERIENCE_MAX.toLocaleString()} 字。按「整理」把只跟某個主題有關的條目移進 skill，下次覆盤也會先整理。</span>
          </p>
        )}
        {experienceDraft === null ? (
          <p className="whitespace-pre-wrap rounded-md bg-muted/40 px-2.5 py-2 text-sm">
            {profile ? profile.experience.trim() || <span className="text-muted-foreground">還沒有經驗。卡片完成後，覆盤會把學到的寫在這裡。</span> : '…'}
          </p>
        ) : (
          <div className="space-y-1.5">
            <textarea className={cn(fieldClass, 'h-auto min-h-32 py-2')} aria-label="經驗" value={experienceDraft} onChange={(e) => setExperienceDraft(e.target.value)} autoFocus />
            <div className="flex items-center gap-2">
              <span className={cn('text-xs', experienceDraft.length > EXPERIENCE_MAX ? 'text-destructive' : 'text-muted-foreground')}>{experienceDraft.length} / {EXPERIENCE_MAX}</span>
              <Button variant="ghost" size="sm" className="ml-auto" onClick={() => setExperienceDraft(null)}>取消</Button>
              <Button
                size="sm"
                disabled={busy || experienceDraft.length > EXPERIENCE_MAX}
                onClick={() => void act(() => setMemberExperience({ agentId: seat.id, experience: experienceDraft }), (p) => { keepProfile(p); setExperienceDraft(null) })}
              >
                儲存成新版本
              </Button>
            </div>
          </div>
        )}
        {seat.retro?.state === 'running' && (
          <p role="status" className="flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" />{seat.retro.tidy ? '正在整理經驗…' : `正在覆盤「${retroTitle ?? seat.retro.taskId}」…`}</p>
        )}
        {seat.retro?.state === 'failed' && (
          <div role="alert" className="flex items-start gap-2 rounded-md bg-destructive/15 px-2.5 py-2 text-xs text-destructive">
            <p className="min-w-0 flex-1">{seat.retro.tidy ? '整理' : `覆盤「${retroTitle ?? seat.retro.taskId}」`}失敗，經驗沒有變：{seat.retro.error}</p>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void act(() => {
              const failed = seat.retro
              return failed?.taskId ? retroMember({ agentId: seat.id, taskId: failed.taskId }) : tidyMember(seat.id)
            })}>
              <RotateCcw />重試
            </Button>
          </div>
        )}
      </section>

      {profile && <GuardSection agentId={seat.id} profile={profile} busy={busy} act={act} onProfile={keepProfile} />}

      <section className="space-y-1.5">
        <div className="flex items-center gap-2">
          <h3 className={SECTION_LABEL}>成員 skill{profile ? ` · ${profile.skills.length} / ${SKILL_COUNT_MAX}` : ''}</h3>
          {!skillDraft && (
            <Button variant="ghost" size="sm" className="ml-auto" disabled={retroRunning} onClick={() => setSkillDraft({ name: '', content: '', isNew: true })}>
              <Plus />新增
            </Button>
          )}
        </div>
        {profile && profile.skills.length === 0 && !skillDraft && <p className="text-sm text-muted-foreground">還沒有 skill。覆盤會把反覆用到的做法寫成 skill。</p>}
        <ul className="space-y-1">
          {profile?.skills.map((s) => (
            <li key={s.name} className="flex items-center gap-2 rounded-md bg-muted/40 px-2.5 py-1.5 text-sm">
              <span className="min-w-0 flex-1 truncate">{s.name} <span className="text-xs text-muted-foreground">· {s.by === 'retro' ? '覆盤寫的' : s.by === 'tidy' ? '整理寫的' : s.by === 'import' ? '匯入' : '你寫的'}{Object.keys(s.files).length > 1 ? ` · ${Object.keys(s.files).length} 個檔案` : ''}</span></span>
              <Button variant="ghost" size="sm" disabled={retroRunning} onClick={() => setSkillDraft({ name: s.name, content: s.files['SKILL.md'] ?? '', isNew: false })}>編輯</Button>
              <Button variant="ghost" size="sm" aria-label={`刪除 skill ${s.name}`} disabled={busy || retroRunning} onClick={() => void act(() => deleteMemberSkill({ agentId: seat.id, name: s.name }), keepProfile)}>
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
        {skillDraft && (
          <div className="space-y-1.5 rounded-md border border-border p-2.5">
            {skillDraft.isNew ? (
              <input
                className={fieldClass}
                aria-label="skill 名稱"
                placeholder="skill 名稱（a-z、0-9、-）"
                value={skillDraft.name}
                onChange={(e) => {
                  const name = e.target.value
                  setSkillDraft((d) => d && { ...d, name, content: !d.content || d.content === NEW_SKILL(d.name) ? NEW_SKILL(name) : d.content })
                }}
                autoFocus
              />
            ) : (
              <p className="text-sm font-medium">{skillDraft.name}/SKILL.md</p>
            )}
            <textarea className={cn(fieldClass, 'h-auto min-h-40 py-2 font-mono text-xs')} aria-label="SKILL.md" value={skillDraft.content} onChange={(e) => setSkillDraft((d) => d && { ...d, content: e.target.value })} />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setSkillDraft(null)}>取消</Button>
              <Button
                size="sm"
                disabled={busy || !skillDraft.name.trim()}
                onClick={() => void act(() => saveMemberSkill({ agentId: seat.id, name: skillDraft.name.trim(), content: skillDraft.content }), (p) => { keepProfile(p); setSkillDraft(null) })}
              >
                儲存成新版本
              </Button>
            </div>
          </div>
        )}
      </section>

      {profile && profile.versions.length > 0 && (
        <section className="space-y-1.5">
          <h3 className={SECTION_LABEL}>版本</h3>
          <ul className="space-y-1">
            {[...profile.versions].reverse().slice(0, allVersions ? undefined : VERSIONS_SHOWN).map((v) => {
              const open = openVersion?.n === v.n
              return (
                <li key={v.n} className="rounded-md bg-muted/40 text-sm">
                  <div className="flex items-center gap-1 px-1.5 py-1">
                    <button
                      type="button"
                      aria-expanded={open}
                      onClick={() => (open ? setOpenVersion(null) : void act(() => getMemberVersion({ agentId: seat.id, n: v.n }), (full) => setOpenVersion(full)))}
                      className="flex min-w-0 flex-1 items-center gap-1 rounded-sm px-1 py-0.5 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    >
                      {open ? <ChevronDown className="size-3.5 shrink-0" /> : <ChevronRight className="size-3.5 shrink-0" />}
                      <span className="shrink-0 tabular-nums">v{v.n}</span>
                      <span className="min-w-0 truncate text-muted-foreground">{versionLabel(v)}</span>
                    </button>
                    {v.n === profile.version ? (
                      <span className="px-2 text-xs text-muted-foreground">目前</span>
                    ) : (
                      <Button variant="ghost" size="sm" disabled={busy || retroRunning} onClick={() => void act(() => rollbackMember({ agentId: seat.id, n: v.n }), keepProfile)}>回到這版</Button>
                    )}
                  </div>
                  {open && openVersion && <VersionChanges version={openVersion} />}
                </li>
              )
            })}
          </ul>
          {profile.versions.length > VERSIONS_SHOWN && (
            <Button variant="ghost" size="sm" onClick={() => setAllVersions((v) => !v)}>
              {allVersions ? `只顯示最近 ${VERSIONS_SHOWN} 版` : `顯示全部（${profile.versions.length}）`}
            </Button>
          )}
        </section>
      )}

      {(seat.librarySkills?.length ?? 0) > 0 && (
        <section className="space-y-1.5">
          <h3 className={SECTION_LABEL}>Library skill</h3>
          <p className="text-sm">{seat.librarySkills!.join('、')}</p>
        </section>
      )}

      <section className="space-y-2">
        <h3 className={SECTION_LABEL}>進行中的卡片（{running.length}）</h3>
        {running.length === 0 ? (
          <p className="text-sm text-muted-foreground">沒有進行中的卡片。</p>
        ) : (
          <ul className="space-y-2">
            {running.map((t) => <CardRow key={t.id} task={t} progress={progress[t.id]} live onOpen={() => onOpenWorkspace(t.id)} />)}
          </ul>
        )}
      </section>

      <section className="space-y-2">
        <h3 className={SECTION_LABEL}>最近完成</h3>
        {history.length === 0 ? (
          <p className="text-sm text-muted-foreground">還沒有完成的卡片。</p>
        ) : (
          <ul className="space-y-2">
            {history.map((t) => (
              <CardRow
                key={t.id}
                task={t}
                progress={undefined}
                onOpen={() => onOpenSheet(t.id)}
                retro={
                  t.retro?.at ? (
                    <span className="text-xs text-muted-foreground">{t.retro.version ? `已覆盤 v${t.retro.version}` : '已覆盤，沒有新經驗'}</span>
                  ) : seat.retro?.taskId === t.id ? null : (
                    <Button variant="ghost" size="sm" disabled={busy} onClick={() => void act(() => retroMember({ agentId: seat.id, taskId: t.id }))}>覆盤</Button>
                  )
                }
              />
            ))}
          </ul>
        )}
      </section>
    </DialogShell>
  )
}

function CardRow({ task, progress, live, onOpen, retro }: { task: Task; progress?: TaskProgress | null; live?: boolean; onOpen: () => void; retro?: React.ReactNode }) {
  const todos = progress?.todos
  const done = todos?.filter((t) => t.status === 'completed').length ?? 0
  const tokens = tokensTotal(cardUsage(task, Boolean(live), { [task.id]: progress }))
  return (
    <li className="flex items-center gap-1 rounded-md bg-muted/40 pr-1.5">
      <button
        type="button"
        onClick={onOpen}
        className="min-w-0 flex-1 space-y-0.5 rounded-md px-2.5 py-2 text-left outline-none transition-colors motion-reduce:transition-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <span className="block truncate text-sm">{task.title}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {task.projectName}{task.branch ? ` · ${task.branch}` : ''}
          {todos?.length ? ` · todo ${done}/${todos.length}` : ''}
          {tokens ? ` · ${formatTokens(tokens)} tokens` : ''}
        </span>
      </button>
      {retro}
    </li>
  )
}
