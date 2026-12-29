/* A thread's shared folder, as the person sees it: one level of plain files. */
import fs from 'node:fs'
import path from 'node:path'
import { fail } from './input'
import { LIMITS, ROOM_LOG, type RoomFile } from './types'

/** One name, never a way to another folder. */
function fileName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : ''
  if (!name || name.length > 200 || name.startsWith('.') || /[/\\:*?"<>|\x00-\x1f]/.test(name)) fail('INVALID_REQUEST', '檔名不能使用')
  return name
}

/** A file that is there; a link an agent left is not one. */
function find(dir: string, name: unknown): { file: string; stat: fs.Stats } {
  // Agents name theirs as they like, so it is looked up instead of checked.
  if (typeof name !== 'string' || !fs.existsSync(dir) || !fs.readdirSync(dir).includes(name)) fail('NO_FILE', '找不到這個檔案')
  const file = path.join(dir, name as string)
  const stat = fs.lstatSync(file, { throwIfNoEntry: false })
  return stat?.isFile() ? { file, stat } : fail('NO_FILE', '找不到這個檔案')
}

export function listShared(dir: string): RoomFile[] {
  const names = fs.existsSync(dir) ? fs.readdirSync(dir) : []
  const found = names.flatMap((name): RoomFile[] => {
    const stat = name.startsWith('.') || name.endsWith('.tmp') ? undefined : fs.lstatSync(path.join(dir, name), { throwIfNoEntry: false })
    return stat?.isFile() ? [{ name, size: stat.size, modifiedAt: stat.mtimeMs }] : []
  })
  const order = (f: RoomFile) => (f.name === ROOM_LOG ? Infinity : f.modifiedAt)
  return found.sort((a, b) => order(b) - order(a)).slice(0, LIMITS.roomFiles)
}

export function readBase64(file: string, size: number): string {
  if (size > LIMITS.roomFile) fail('TOO_BIG', '檔案超過 10 MB，請直接從資料夾打開')
  return fs.readFileSync(file).toString('base64')
}

export function readShared(dir: string, name: unknown): string {
  const { file, stat } = find(dir, name)
  return readBase64(file, stat.size)
}

export function addShared(dir: string, given: unknown, data: Buffer): { name: string } {
  const name = fileName(given)
  if (data.length > LIMITS.roomFile) fail('TOO_BIG', `「${name}」超過 10 MB`)
  const { name: stem, ext } = path.parse(name)
  let free = name
  for (let n = 2; fs.lstatSync(path.join(dir, free), { throwIfNoEntry: false }) || free.toLowerCase() === ROOM_LOG.toLowerCase(); n += 1) free = `${stem} (${n})${ext}`
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, free), data, { flag: 'wx' })
  return { name: free }
}

export function deleteShared(dir: string, name: unknown): void {
  if (name === ROOM_LOG) fail('INVALID_REQUEST', '對話記錄不能刪除')
  fs.rmSync(find(dir, name).file)
}
