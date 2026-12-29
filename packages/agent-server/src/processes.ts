/*
 * Finding and ending everything a run started. A CLI puts each command into a
 * process group of its own, so ending the CLI's group leaves them running
 * (plan.md, 實驗記錄). They are found by the mark in their environment, which
 * children inherit, and by the tree below the CLI.
 */
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import { promisify } from 'node:util'

export const MARK_ENV = 'VIBEFLOW_RUN_MARK'

const run = promisify(execFile)
const MAX = 64 * 1024 * 1024

export interface Proc {
  pid: number
  ppid: number
  /** As the system words it; only ever compared with itself. */
  started: string
  marked: boolean
}

/** `env` = whether to look for the mark, which costs more. */
async function linux(mark?: string): Promise<Proc[]> {
  return fs.readdirSync('/proc').filter((d) => /^\d+$/.test(d)).flatMap((d): Proc[] => {
    try {
      const stat = fs.readFileSync(`/proc/${d}/stat`, 'utf8')
      // The name is in brackets and may hold spaces and brackets itself.
      const rest = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
      if (rest[0] === 'Z') return []
      let marked = false
      try {
        marked = Boolean(mark) && fs.readFileSync(`/proc/${d}/environ`, 'utf8').split('\0').includes(`${MARK_ENV}=${mark}`)
      } catch {
        // Someone else's process.
      }
      return [{ pid: Number(d), ppid: Number(rest[1]), started: rest[19], marked }]
    } catch {
      return []
    }
  })
}

async function mac(mark?: string): Promise<Proc[]> {
  const list = (await run('ps', ['-axo', 'pid=,ppid=,state=,lstart='], { maxBuffer: MAX, env: { ...process.env, LC_ALL: 'C' } })).stdout
  const marked = new Set<number>()
  if (mark) {
    const { stdout } = await run('ps', ['-axEwwo', 'pid=,command='], { maxBuffer: MAX })
    for (const line of stdout.split('\n')) if (line.includes(`${MARK_ENV}=${mark}`)) marked.add(Number.parseInt(line, 10))
  }
  return list.split('\n').flatMap((line): Proc[] => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.+?)\s*$/.exec(line)
    return m && !m[3].startsWith('Z') ? [{ pid: Number(m[1]), ppid: Number(m[2]), started: m[4], marked: marked.has(Number(m[1])) }] : []
  })
}

async function windows(): Promise<Proc[]> {
  const script = 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.CreationDate.Ticks)" }'
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { maxBuffer: MAX, windowsHide: true })
  return stdout.split('\n').flatMap((line): Proc[] => {
    const m = /^(\d+) (\d+) (\d+)/.exec(line.trim())
    return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), started: m[3], marked: false }] : []
  })
}

export const listProcesses = (mark?: string): Promise<Proc[]> =>
  process.platform === 'linux' ? linux(mark) : process.platform === 'win32' ? windows() : mac(mark)

export async function startedAt(pid: number): Promise<string | undefined> {
  return (await listProcesses()).find((p) => p.pid === pid)?.started
}

export interface RunProcesses {
  mark: string
  pid?: number
  pidStarted?: string
}

/** Everything of the run in `all`, parents before children. Never this process or what it hangs from. */
export function ofRun(all: readonly Proc[], { pid, pidStarted }: Omit<RunProcesses, 'mark'>, platform: string = process.platform): Proc[] {
  const known = all.find((p) => p.pid === pid)
  const children = new Map<number, Proc[]>()
  for (const p of all) children.set(p.ppid, [...(children.get(p.ppid) ?? []), p])
  const found = new Map<number, Proc>()
  const walk = (p: Proc) => {
    if (found.has(p.pid) || p.pid === process.pid) return
    found.set(p.pid, p)
    for (const c of children.get(p.pid) ?? []) walk(c)
  }
  if (known && known.started === pidStarted) walk(known)
  // Windows keeps the number of a parent that ended. Numbers are used again, so without the time it began
  // a child of that number may be anyone's and is left alone.
  else if (!known && pid !== undefined && pidStarted && platform === 'win32') for (const c of children.get(pid) ?? []) if (c.started >= pidStarted) walk(c)
  for (const p of all) if (p.marked) walk(p)
  return [...found.values()]
}

/** Ends what the run started; false = something of it is still there. */
export async function endRun(target: RunProcesses, waitMs = 5_000): Promise<boolean> {
  const until = Date.now() + waitMs
  for (;;) {
    // Looked up again each time: what is being ended may still start something.
    const left = ofRun(await listProcesses(target.mark), target)
    if (!left.length) return true
    if (Date.now() > until) return false
    for (const { pid } of left) {
      try {
        process.kill(pid, 'SIGKILL')
      } catch {
        // Gone meanwhile.
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}
