/**
 * The multi-card workspace: every running card in stacked groups, each group a
 * 2×2 area laid out by a preset. Pure and import-free, so core and the renderer
 * place cards by the same rules. Spec: docs/features/multi-card-workspace/.
 */

export type GridPreset = 'full' | 'lr' | 'tb' | 'l1r2' | 'r1l2' | 't1b2' | 'b1t2' | 'quad'
export type HalfSide = 'left' | 'right' | 'top' | 'bottom'

export interface WorkspaceGrid {
  /** Running cards' task ids, in display order. */
  order: string[]
  /** Group i's preset; null or missing = automatic, chosen by its card count. */
  groups: (GridPreset | null)[]
}

/** A pane's place in its group's 2×2 area, 1-based. */
export interface GridArea {
  col: 1 | 2
  row: 1 | 2
  cols: 1 | 2
  rows: 1 | 2
  /** Where the pane sits, as people read it. */
  label: string
}

export interface GridGroup {
  index: number
  preset: GridPreset
  auto: boolean
  panes: { taskId: string; area: GridArea }[]
}

const area = (col: 1 | 2, row: 1 | 2, cols: 1 | 2, rows: 1 | 2, label: string): GridArea => ({ col, row, cols, rows, label })

export const GRID_PRESETS: Record<GridPreset, { name: string; areas: GridArea[] }> = {
  full: { name: '單格', areas: [area(1, 1, 2, 2, '全畫面')] },
  lr: { name: '左右', areas: [area(1, 1, 1, 2, '左'), area(2, 1, 1, 2, '右')] },
  tb: { name: '上下', areas: [area(1, 1, 2, 1, '上'), area(1, 2, 2, 1, '下')] },
  l1r2: { name: '左一右二', areas: [area(1, 1, 1, 2, '左'), area(2, 1, 1, 1, '右上'), area(2, 2, 1, 1, '右下')] },
  r1l2: { name: '右一左二', areas: [area(2, 1, 1, 2, '右'), area(1, 1, 1, 1, '左上'), area(1, 2, 1, 1, '左下')] },
  t1b2: { name: '上一下二', areas: [area(1, 1, 2, 1, '上'), area(1, 2, 1, 1, '左下'), area(2, 2, 1, 1, '右下')] },
  b1t2: { name: '下一上二', areas: [area(1, 2, 2, 1, '下'), area(1, 1, 1, 1, '左上'), area(2, 1, 1, 1, '右上')] },
  quad: { name: '四格', areas: [area(1, 1, 1, 1, '左上'), area(2, 1, 1, 1, '右上'), area(1, 2, 1, 1, '左下'), area(2, 2, 1, 1, '右下')] },
}

export const HALF_PRESET: Record<HalfSide, GridPreset> = { left: 'l1r2', right: 'r1l2', top: 't1b2', bottom: 'b1t2' }

/** An automatic group holds up to four cards. */
export const AUTO_CAPACITY = 4
const AUTO_PRESET: Record<number, GridPreset> = { 1: 'full', 2: 'lr', 3: 'l1r2', 4: 'quad' }

export const EMPTY_GRID: WorkspaceGrid = { order: [], groups: [] }

export function isGridPreset(value: unknown): value is GridPreset {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(GRID_PRESETS, value)
}

export function groupCards(grid: WorkspaceGrid): GridGroup[] {
  const groups: GridGroup[] = []
  let at = 0
  for (let index = 0; at < grid.order.length; index++) {
    const chosen = grid.groups[index] ?? null
    const capacity = chosen ? GRID_PRESETS[chosen].areas.length : AUTO_CAPACITY
    const ids = grid.order.slice(at, at + capacity)
    at += ids.length
    const preset = chosen ?? AUTO_PRESET[ids.length]
    const areas = GRID_PRESETS[preset].areas
    groups.push({ index, preset, auto: !chosen, panes: ids.map((taskId, i) => ({ taskId, area: areas[i] })) })
  }
  return groups
}

/** Group settings past the last group, and trailing automatic ones, say nothing. */
function trimGroups(grid: WorkspaceGrid): WorkspaceGrid {
  const count = groupCards(grid).length
  const groups = grid.groups.slice(0, count)
  while (groups.length && !groups[groups.length - 1]) groups.pop()
  return { order: grid.order, groups: groups.map((g) => g ?? null) }
}

/**
 * The grid matched to the cards that are running: cards that left drop out and
 * the rest move up; cards not placed yet join the end in `running`'s order.
 */
export function reconcileGrid(stored: Partial<WorkspaceGrid> | undefined, running: readonly string[]): WorkspaceGrid {
  const live = new Set(running)
  const seen = new Set<string>()
  const order: string[] = []
  for (const id of Array.isArray(stored?.order) ? stored.order : []) {
    if (typeof id !== 'string' || !live.has(id) || seen.has(id)) continue
    seen.add(id)
    order.push(id)
  }
  for (const id of running) if (!seen.has(id)) order.push(id)
  const groups = (Array.isArray(stored?.groups) ? stored.groups : []).map((g) => (isGridPreset(g) ? g : null))
  return trimGroups({ order, groups })
}

export function applyPreset(grid: WorkspaceGrid, groupIndex: number, preset: GridPreset | null): WorkspaceGrid {
  const groups = [...grid.groups]
  while (groups.length <= groupIndex) groups.push(null)
  groups[groupIndex] = preset
  return trimGroups({ order: grid.order, groups })
}

/** The card takes half its group; the group becomes one large pane and two small ones. */
export function moveToHalf(grid: WorkspaceGrid, taskId: string, side: HalfSide): WorkspaceGrid {
  const group = groupCards(grid).find((g) => g.panes.some((p) => p.taskId === taskId))
  if (!group) return grid
  const start = grid.order.indexOf(group.panes[0].taskId)
  const rest = grid.order.filter((id) => id !== taskId)
  rest.splice(start, 0, taskId)
  return applyPreset({ order: rest, groups: grid.groups }, group.index, HALF_PRESET[side])
}

/** Every group takes the same preset; null = every group automatic. */
export function applyToAll(grid: WorkspaceGrid, preset: GridPreset | null): WorkspaceGrid {
  if (!preset) return { order: grid.order, groups: [] }
  const count = Math.ceil(grid.order.length / GRID_PRESETS[preset].areas.length)
  return trimGroups({ order: grid.order, groups: Array.from({ length: count }, () => preset) })
}

export function swapCards(grid: WorkspaceGrid, a: string, b: string): WorkspaceGrid {
  const i = grid.order.indexOf(a)
  const j = grid.order.indexOf(b)
  if (i === -1 || j === -1 || i === j) return grid
  const order = [...grid.order]
  order[i] = b
  order[j] = a
  return { order, groups: grid.groups }
}

/** Why a value cannot be stored as the grid, or null. */
export function gridProblem(value: unknown): string | null {
  if (!value || typeof value !== 'object') return 'grid must be an object'
  const { order, groups } = value as Record<string, unknown>
  if (!Array.isArray(order) || !order.every((id) => typeof id === 'string')) return 'order must be a list of task ids'
  if (new Set(order).size !== order.length) return 'order lists a card twice'
  if (!Array.isArray(groups) || !groups.every((g) => g === null || isGridPreset(g))) return 'groups must be presets or null'
  if (groups.length > order.length) return 'more group settings than cards'
  return null
}

/** Running cards as the workspace rail lists them: each master followed by its own running cards. */
export function runningOrder(running: readonly { id: string; masterId?: string }[]): string[] {
  const ids = new Set(running.map((t) => t.id))
  const nested = (t: { masterId?: string }) => Boolean(t.masterId && ids.has(t.masterId))
  return running
    .filter((t) => !nested(t))
    .flatMap((t) => [t.id, ...running.filter((s) => s.masterId === t.id).map((s) => s.id)])
}
