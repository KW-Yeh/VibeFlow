import type { CanvasTask, CanvasTasteScoring } from '@/lib/types'

export interface ProductGroup {
  projectPath: string
  projectName: string
  /** Newest first. */
  tasks: CanvasTask[]
  latest: number
}

/** 成品區: finished tasks by project folder, the project with the latest finish first, newest first inside. */
export function groupProducts(tasks: readonly CanvasTask[]): ProductGroup[] {
  const groups = new Map<string, ProductGroup>()
  for (const task of tasks) {
    if (task.status !== 'done') continue
    const at = task.doneAt ?? 0
    const group = groups.get(task.projectPath) ?? { projectPath: task.projectPath, projectName: task.projectName, tasks: [], latest: 0 }
    group.tasks.push(task)
    group.latest = Math.max(group.latest, at)
    groups.set(task.projectPath, group)
  }
  const list = [...groups.values()]
  for (const g of list) g.tasks.sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0))
  return list.sort((a, b) => b.latest - a.latest)
}

export const PRODUCTS_SHOWN = 5

const SCORING_LABELS: Record<CanvasTasteScoring, string> = {
  queued: '品味評分排隊中',
  running: '品味評分中',
  done: '品味評分完成',
  failed: '品味評分失敗',
  skipped: '沒有可評的材料',
}

export function tasteScoringLabel(task: Pick<CanvasTask, 'tasteScoring' | 'tasteCandidates'>): string {
  if (!task.tasteScoring) return '品味評分沒有紀錄'
  if (task.tasteScoring === 'done') return `評出 ${task.tasteCandidates ?? 0} 個品味候選`
  return SCORING_LABELS[task.tasteScoring]
}

const COLLAPSED_KEY = 'vibeflow.canvas.outputs.collapsed'

export function readCollapsedProjects(): Set<string> {
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(COLLAPSED_KEY) ?? '[]')
    return new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [])
  } catch {
    return new Set()
  }
}

export function writeCollapsedProjects(paths: ReadonlySet<string>): void {
  try {
    window.localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...paths]))
  } catch {
    // storage unavailable: the groups just open expanded next time
  }
}
