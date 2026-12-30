/* The one folder a person gives an agent: the projects in it, and which of them an order is for. */
import fs from 'node:fs'
import path from 'node:path'
import { fail } from './input'

const DEPTH = 4
const MAX_FOLDERS = 5_000
const MAX_PROJECTS = 50

const isRepo = (dir: string): boolean => fs.existsSync(path.join(dir, '.git'))
const real = (dir: string): string | null => {
  try {
    return fs.realpathSync.native(dir)
  } catch {
    return null
  }
}

/** Whether `target` is `folder` or below it, links followed; false when either is not there. */
export function isWithin(folder: string, target: string): boolean {
  const [from, to] = [real(folder), real(target)]
  if (!from || !to) return false
  const way = path.relative(from, to)
  return way !== '..' && !way.startsWith(`..${path.sep}`) && !path.isAbsolute(way)
}

/** A folder within a project counts as one too: the factory takes it as it is. */
function isInRepo(dir: string): boolean {
  for (let at = real(dir) ?? dir; ; at = path.dirname(at)) {
    if (isRepo(at)) return true
    if (path.dirname(at) === at) return false
  }
}

/** The Git projects below `folder`, nearest first, as relative paths. Links and hidden folders are not followed. */
export function projectsIn(folder: string): string[] {
  const found: string[] = []
  let level = ['']
  let seen = 0
  for (let depth = 0; depth < DEPTH && level.length; depth += 1) {
    const next: string[] = []
    for (const at of level) {
      let entries: fs.Dirent[]
      try {
        entries = fs.readdirSync(path.join(folder, at), { withFileTypes: true })
      } catch {
        continue
      }
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules') continue
        if (++seen > MAX_FOLDERS || found.length >= MAX_PROJECTS) return found
        const dir = path.join(at, entry.name)
        if (isRepo(path.join(folder, dir))) found.push(dir)
        else next.push(dir)
      }
    }
    level = next
  }
  return found
}

/** The project an order is for. `given` is absolute or relative to `folder`, and never outside it. */
export function projectFor(folder: string, given?: string): string {
  const list = () => {
    if (isInRepo(folder)) return '你的資料夾本身就是專案，不用指定 --project。'
    const projects = projectsIn(folder)
    return projects.length ? `可以用的專案：\n${projects.map((p) => `- ${p}`).join('\n')}` : '這個資料夾裡沒有找到 Git 專案。'
  }
  if (!given) {
    if (isInRepo(folder)) return folder
    const projects = projectsIn(folder)
    if (projects.length > 1) fail('WHICH_PROJECT', `資料夾裡有好幾個專案，用 --project 指定這張工作單是哪一個。${list()}`)
    // With none the factory says what is wrong with the folder itself.
    return projects.length ? path.join(folder, projects[0]) : folder
  }
  const target = path.resolve(folder, given)
  if (!fs.statSync(target, { throwIfNoEntry: false })?.isDirectory()) fail('NO_PROJECT', `找不到專案 ${given}。${list()}`)
  if (!isWithin(folder, target)) fail('OUT_OF_SCOPE', `${given} 不在你可以使用的資料夾 ${folder} 裡。${list()}`)
  // One spelling for one project, whatever way the agent wrote it.
  const project = path.join(folder, path.relative(real(folder)!, real(target)!))
  if (!isRepo(project) && !(isWithin(project, folder) && isInRepo(folder))) fail('NOT_A_PROJECT', `${given} 不是 Git 專案的最上層資料夾。${list()}`)
  return project
}
