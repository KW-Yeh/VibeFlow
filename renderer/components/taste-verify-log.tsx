import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { SECTION_LABEL } from '@/components/ui/section-label'
import { readArtifact, verifyTaste } from '@/lib/api'
import { verifyDisplay } from '@/lib/taste'
import type { Task, TaskArtifact } from '@/lib/types'
import { cn } from '@/lib/utils'

interface RoundFile {
  round: number
  checks: { entryId: string; command: string; ok: boolean; output: string }[]
  findings: { entryId: string | null; file?: string; problem: string; fix: string; fromCheck: boolean }[]
}

const ROUND_FILE = /^taste-verify-(\d+)\.json$/

function useRounds(taskId: string, artifacts: TaskArtifact[]): RoundFile[] {
  const files = artifacts
    .filter((a) => ROUND_FILE.test(a.name))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
  const signature = files.map((a) => `${a.name}:${a.modifiedAt}`).join('|')
  const [rounds, setRounds] = useState<RoundFile[]>([])
  useEffect(() => {
    let active = true
    void Promise.all(
      files.map(async (a) => {
        const content = await readArtifact(taskId, a.name)
        try {
          return content?.text ? (JSON.parse(content.text) as RoundFile) : null
        } catch {
          return null
        }
      })
    ).then((all) => {
      if (active) setRounds(all.filter((r): r is RoundFile => r !== null))
    })
    return () => {
      active = false
    }
  }, [taskId, signature])
  return rounds
}

/** The inspector's 驗收紀錄: only history; deciding happens in the decision bar. */
export function TasteVerifyLog({ task, artifacts }: { task: Task; artifacts: TaskArtifact[] }) {
  const rounds = useRounds(task.id, artifacts)
  const display = verifyDisplay(task.tasteVerify)
  const busy = display?.tone === 'active'
  const [error, setError] = useState<string | null>(null)
  const start = () => {
    setError(null)
    verifyTaste(task.id).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
  }
  return (
    <div className="space-y-4 text-sm">
      <div className="flex items-center gap-2">
        <span className={cn('font-medium', display?.tone === 'needs_you' && 'text-warning')}>{display ? display.label : '尚未驗收'}</span>
        {display?.detail && <span className="text-muted-foreground">{display.detail}</span>}
      </div>
      <Button size="sm" variant="outline" disabled={busy} onClick={start}>
        {task.tasteVerify ? '再驗收一次' : '開始驗收'}
      </Button>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {rounds.map((r) => (
        <section key={r.round} aria-label={`第 ${r.round} 輪`} className="space-y-2">
          <h3 className={SECTION_LABEL}>第 {r.round} 輪</h3>
          {r.checks.length > 0 && (
            <ul className="space-y-1">
              {r.checks.map((c, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span className={cn('shrink-0 text-xs font-semibold', c.ok ? 'text-success' : 'text-destructive')}>{c.ok ? '通過' : '未通過'}</span>
                  <code className="min-w-0 break-all text-xs">{c.command}</code>
                </li>
              ))}
            </ul>
          )}
          {r.findings.length === 0 ? (
            <p className="text-muted-foreground">沒有發現</p>
          ) : (
            <ul className="space-y-1.5">
              {r.findings.map((f, i) => (
                <li key={i}>
                  <p>{f.problem}</p>
                  <p className="text-xs text-muted-foreground">{f.file ? `${f.file}・` : ''}{f.fix}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  )
}
