/* Where the server keeps things, and the plain file work on them. */
import fs from 'node:fs'
import path from 'node:path'
import { isId } from './store'
import type { Goal, ServerAgent } from './types'

export function createPaths(dir: string) {
  const inside = (kind: string, id: string) => {
    if (!isId(id)) throw new Error(`not an id: ${String(id)}`)
    return path.join(dir, kind, id)
  }
  const agent = (a: Pick<ServerAgent, 'id' | 'dir'>) => a.dir ?? inside('agents', a.id)
  return {
    dir,
    bin: path.join(dir, 'bin'),
    agent,
    memory: (a: Pick<ServerAgent, 'id' | 'dir'>) => path.join(agent(a), 'MEMORY.md'),
    user: path.join(dir, 'USER.md'),
    history: (key: string) => inside('history', key),
    goal: (g: Pick<Goal, 'id'>) => inside('goals', g.id),
    work: (g: Pick<Goal, 'id'>) => path.join(inside('goals', g.id), 'work'),
    report: (g: Pick<Goal, 'id'>) => path.join(inside('goals', g.id), 'report.md'),
    shared: (threadId: string) => inside('shared', threadId),
    outputs: (threadId: string) => inside('outputs', threadId),
  }
}
export type Paths = ReturnType<typeof createPaths>

export function readText(file: string): string {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return ''
    throw err
  }
}

export function removeFolder(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

/** What an agent writes only to hand it in with `vf-agent`: no result of its work. */
export const HANDED_IN = ['.criteria.json', '.plan.md', '.order.md']

/** Files below `dir` as relative paths, links not followed. */
export function listFiles(dir: string, max = 200): string[] {
  const out: string[] = []
  const walk = (at: string) => {
    if (!fs.existsSync(at)) return
    for (const entry of fs.readdirSync(at, { withFileTypes: true })) {
      if (out.length >= max) return
      if (['node_modules', '.git', ...HANDED_IN].includes(entry.name)) continue
      const full = path.join(at, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.isFile()) out.push(path.relative(dir, full).split(path.sep).join('/'))
    }
  }
  walk(dir)
  return out
}
