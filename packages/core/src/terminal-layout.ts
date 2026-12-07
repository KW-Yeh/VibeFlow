/**
 * Quadrant layouts for terminals: the 終端機 page (groups of four cells, any
 * number of groups) and each card's workspace (one group, at most four).
 * Pure and import-free, so the renderer and core place terminals by the same rules.
 *
 * Cells: 0 top-left, 1 top-right, 2 bottom-left, 3 bottom-right.
 */

export type CellIndex = 0 | 1 | 2 | 3
/** one = a cell; row = the cell and the one to its right; col = the cell and the one below; all = the whole group. */
export type CellSpan = 'one' | 'row' | 'col' | 'all'

export interface LayoutCell {
  sessionKey: string
  group: number
  cell: CellIndex
  span: CellSpan
}

export interface TerminalLayouts {
  page: LayoutCell[]
  /** Keyed by task id. The card's own terminal uses the task id as its session key. */
  workspace: Record<string, LayoutCell[]>
}

/** Where a dragged terminal is dropped: a cell, or the edge between two adjacent cells. */
export type DropTarget =
  | { group: number; cell: CellIndex }
  | { group: number; edge: 'top' | 'bottom' | 'left' | 'right' }

export const WORKSPACE_LIMIT = 4

const CELLS: readonly CellIndex[] = [0, 1, 2, 3]

const EDGE_REGION: Record<'top' | 'bottom' | 'left' | 'right', { cell: CellIndex; span: CellSpan }> = {
  top: { cell: 0, span: 'row' },
  bottom: { cell: 2, span: 'row' },
  left: { cell: 0, span: 'col' },
  right: { cell: 1, span: 'col' },
}

export function isValidAnchor(cell: number, span: string): boolean {
  switch (span) {
    case 'one': return cell === 0 || cell === 1 || cell === 2 || cell === 3
    case 'row': return cell === 0 || cell === 2
    case 'col': return cell === 0 || cell === 1
    case 'all': return cell === 0
    default: return false
  }
}

/** The cells a placement covers. */
export function coveredCells(cell: CellIndex, span: CellSpan): CellIndex[] {
  switch (span) {
    case 'one': return [cell]
    case 'row': return [cell, (cell + 1) as CellIndex]
    case 'col': return [cell, (cell + 2) as CellIndex]
    case 'all': return [0, 1, 2, 3]
  }
}

function occupants(cells: LayoutCell[], group: number): Map<CellIndex, string> {
  const map = new Map<CellIndex, string>()
  for (const c of cells) {
    if (c.group !== group) continue
    for (const i of coveredCells(c.cell, c.span)) map.set(i, c.sessionKey)
  }
  return map
}

/** Groups renumbered 0..n-1 in order, empty ones dropped. */
function compactGroups(cells: LayoutCell[]): LayoutCell[] {
  const groups = Array.from(new Set(cells.map((c) => c.group))).sort((a, b) => a - b)
  const index = new Map(groups.map((g, i) => [g, i]))
  return cells.map((c) => ({ ...c, group: index.get(c.group)! }))
}

/**
 * One group with no free cell: shrink the placement that reaches furthest
 * right and down, and hand the freed space to `key`.
 */
function placeByShrinking(cells: LayoutCell[], group: number, key: string): LayoutCell[] | null {
  const spanning = cells
    .filter((c) => c.group === group && c.span !== 'one')
    .sort((a, b) => Math.max(...coveredCells(b.cell, b.span)) - Math.max(...coveredCells(a.cell, a.span)))
  const target = spanning[0]
  if (!target) return null
  const rest = cells.filter((c) => c !== target)
  if (target.span === 'all') {
    return [...rest, { ...target, cell: 0, span: 'col' }, { sessionKey: key, group, cell: 1, span: 'col' }]
  }
  const [kept, freed] = coveredCells(target.cell, target.span)
  return [...rest, { ...target, cell: kept, span: 'one' }, { sessionKey: key, group, cell: freed, span: 'one' }]
}

function firstFreeCell(cells: LayoutCell[], group: number): CellIndex | undefined {
  const taken = occupants(cells, group)
  return CELLS.find((i) => !taken.has(i))
}

/**
 * A new terminal on the 終端機 page. By default it takes a whole free row (full
 * width), else any free cell, else a new group. `size: 'one'` is the layout
 * stores had before rows were the default: the first free cell, four to a group.
 */
export function placeInPage(page: LayoutCell[], key: string, size: 'row' | 'one' = 'row'): LayoutCell[] {
  if (page.some((c) => c.sessionKey === key)) return page
  const groups = Array.from(new Set(page.map((c) => c.group))).sort((a, b) => a - b)
  if (size === 'row') {
    for (const group of groups) {
      const taken = occupants(page, group)
      for (const cell of [0, 2] as const) {
        if (!taken.has(cell) && !taken.has((cell + 1) as CellIndex)) return [...page, { sessionKey: key, group, cell, span: 'row' }]
      }
    }
  }
  for (const group of groups) {
    const free = firstFreeCell(page, group)
    if (free !== undefined) return [...page, { sessionKey: key, group, cell: free, span: 'one' }]
  }
  const next = groups.length ? groups[groups.length - 1] + 1 : 0
  return [...page, { sessionKey: key, group: next, cell: 0, span: size === 'row' ? 'row' : 'one' }]
}

/** The workspace of a card with only its own terminal. */
export function soloWorkspace(taskId: string): LayoutCell[] {
  return [{ sessionKey: taskId, group: 0, cell: 0, span: 'all' }]
}

/**
 * A new terminal in a card's workspace: a free cell, else room made by
 * shrinking a terminal that spans two or more cells. Null when the workspace
 * already holds `WORKSPACE_LIMIT` terminals.
 */
export function placeInWorkspace(cells: LayoutCell[] | undefined, taskId: string, key: string): LayoutCell[] | null {
  const current = cells && cells.length ? cells : soloWorkspace(taskId)
  if (current.some((c) => c.sessionKey === key)) return current
  if (current.length >= WORKSPACE_LIMIT) return null
  const free = firstFreeCell(current, 0)
  if (free !== undefined) return [...current, { sessionKey: key, group: 0, cell: free, span: 'one' }]
  return placeByShrinking(current, 0, key)
}

/** The page without `key`; groups left empty disappear. */
export function removeFromPage(page: LayoutCell[], key: string): LayoutCell[] {
  if (!page.some((c) => c.sessionKey === key)) return page
  return compactGroups(page.filter((c) => c.sessionKey !== key))
}

/** The workspace without `key`; the card's own terminal alone takes the whole area again. */
export function removeFromWorkspace(cells: LayoutCell[], taskId: string, key: string): LayoutCell[] {
  if (!cells.some((c) => c.sessionKey === key)) return cells
  const rest = cells.filter((c) => c.sessionKey !== key)
  return rest.length === 1 && rest[0].sessionKey === taskId ? soloWorkspace(taskId) : rest
}

/** The placement covering exactly `covered`, if one exists. */
function placementOf(covered: CellIndex[]): { cell: CellIndex; span: CellSpan } | null {
  const sorted = [...covered].sort((a, b) => a - b)
  if (sorted.length === 1) return { cell: sorted[0], span: 'one' }
  if (sorted.length === 4) return { cell: 0, span: 'all' }
  if (sorted.length !== 2) return null
  const [a, b] = sorted
  if (b === a + 1 && a % 2 === 0) return { cell: a, span: 'row' }
  if (b === a + 2) return { cell: a, span: 'col' }
  return null
}

/**
 * `key` spans `region`. Terminals partly inside it keep the part outside;
 * terminals wholly inside it move to a free cell of the group, shrinking a
 * spanning terminal for room when none is free. Null when they do not fit.
 */
function spanTo(cells: LayoutCell[], key: string, group: number, region: { cell: CellIndex; span: CellSpan }): LayoutCell[] | null {
  const moving = cells.find((c) => c.sessionKey === key)!
  const taken = coveredCells(region.cell, region.span)
  const next: LayoutCell[] = [{ ...moving, group, cell: region.cell, span: region.span }]
  const displaced: LayoutCell[] = []
  for (const c of cells) {
    if (c.sessionKey === key) continue
    if (c.group !== group) { next.push(c); continue }
    const rest = coveredCells(c.cell, c.span).filter((i) => !taken.includes(i))
    if (!rest.length) { displaced.push(c); continue }
    const kept = placementOf(rest)
    if (!kept) return null
    next.push({ ...c, ...kept })
  }
  for (const c of displaced) {
    let free = firstFreeCell(next, group)
    if (free === undefined) {
      const wide = next.find((n) => n.group === group && n.sessionKey !== key && n.span !== 'one')
      if (!wide) return null
      const [kept, freed] = coveredCells(wide.cell, wide.span)
      next[next.indexOf(wide)] = { ...wide, cell: kept, span: 'one' }
      free = freed
    }
    next.push({ ...c, group, cell: free, span: 'one' })
  }
  return next
}

/**
 * Drop `key` on `target`. A cell taken by another terminal swaps the two
 * (place and size); a free cell takes `key` at one cell; an edge makes `key`
 * span both cells beside it, making room for whatever was there. Null when the
 * drop is not allowed.
 */
export function moveCell(cells: LayoutCell[], key: string, target: DropTarget): LayoutCell[] | null {
  const moving = cells.find((c) => c.sessionKey === key)
  if (!moving) return null
  let next: LayoutCell[]
  if ('cell' in target) {
    if (!CELLS.includes(target.cell)) return null
    const occupant = occupants(cells, target.group).get(target.cell)
    if (occupant === key) return cells
    if (occupant) {
      const other = cells.find((c) => c.sessionKey === occupant)!
      next = cells.map((c) =>
        c.sessionKey === key ? { ...c, group: other.group, cell: other.cell, span: other.span }
          : c.sessionKey === occupant ? { ...c, group: moving.group, cell: moving.cell, span: moving.span }
            : c)
    } else {
      next = cells.map((c) => (c.sessionKey === key ? { ...c, group: target.group, cell: target.cell, span: 'one' } : c))
    }
  } else {
    const region = EDGE_REGION[target.edge]
    if (!region) return null
    const spanned = spanTo(cells, key, target.group, region)
    if (!spanned) return null
    next = spanned
  }
  return compactGroups(next)
}

/** Why a layout is malformed, or null when it is fine. */
export function layoutProblem(cells: unknown, opts: { maxTerminals?: number; singleGroup?: boolean } = {}): string | null {
  if (!Array.isArray(cells)) return 'layout must be an array'
  if (opts.maxTerminals !== undefined && cells.length > opts.maxTerminals) return `at most ${opts.maxTerminals} terminals`
  const keys = new Set<string>()
  const taken = new Map<string, string>()
  for (const raw of cells) {
    if (!raw || typeof raw !== 'object') return 'layout cell must be an object'
    const c = raw as Record<string, unknown>
    if (typeof c.sessionKey !== 'string' || !c.sessionKey) return 'sessionKey must be a string'
    if (keys.has(c.sessionKey)) return `duplicate sessionKey ${c.sessionKey}`
    keys.add(c.sessionKey)
    if (typeof c.group !== 'number' || !Number.isInteger(c.group) || c.group < 0) return 'group must be a non-negative integer'
    if (opts.singleGroup && c.group !== 0) return 'workspace layouts have one group'
    if (typeof c.cell !== 'number' || typeof c.span !== 'string' || !isValidAnchor(c.cell, c.span)) return 'invalid cell or span'
    for (const i of coveredCells(c.cell as CellIndex, c.span as CellSpan)) {
      const slot = `${c.group}:${i}`
      if (taken.has(slot)) return `cell ${i} of group ${c.group} is taken twice`
      taken.set(slot, c.sessionKey)
    }
  }
  return null
}

/**
 * The page layout matched to the terminals that exist: unknown keys dropped,
 * missing ones placed in order. Stores migrated from before layouts existed pass
 * `size: 'one'` and get one cell per terminal in their saved order.
 */
export function reconcilePage(page: LayoutCell[] | undefined, keys: string[], size: 'row' | 'one' = 'row'): LayoutCell[] {
  const known = new Set(keys)
  let next = compactGroups((page ?? []).filter((c) => known.has(c.sessionKey)))
  for (const key of keys) next = placeInPage(next, key, size)
  return next
}

/**
 * A card's workspace matched to its terminals: the card's own and its forks.
 * Forks that do not fit stay off the workspace.
 */
export function reconcileWorkspace(cells: LayoutCell[] | undefined, taskId: string, forkKeys: string[]): LayoutCell[] {
  const known = new Set([taskId, ...forkKeys])
  let next = (cells ?? []).filter((c) => known.has(c.sessionKey) && c.group === 0)
  if (!next.some((c) => c.sessionKey === taskId)) {
    const placed = next.length ? placeInWorkspace(next, taskId, taskId) : soloWorkspace(taskId)
    next = placed ?? soloWorkspace(taskId)
  }
  if (next.length === 1) next = soloWorkspace(taskId)
  return next
}
