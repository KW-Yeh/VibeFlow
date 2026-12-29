import { Download, FileText, RefreshCw, Trash2, Upload } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'

import { ROOM_LOG, type RoomFile, type ThreadView } from '../../../packages/agent-server/src/types'
import { Problem } from '@/components/habitat/parts'
import { MarkdownContent } from '@/components/markdown-content'
import { Button } from '@/components/ui/button'
import { HoldButton } from '@/components/ui/hold-button'
import { IconButton } from '@/components/ui/icon-button'
import { filesToAttachmentInputs } from '@/lib/file-attachments'
import { agentServer } from '@/lib/use-agents'
import { useAction } from '@/lib/use-habitat'

const LOOK_AGAIN_MS = 4000
const IMAGE: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }

const sizeOf = (bytes: number) => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)
const extension = (name: string) => name.split('.').pop()?.toLowerCase() ?? ''
const bytesOf = (base64: string) => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))

export type Opened = { name: string; base64: string; text: string | null }

/** Null for what is not text. */
function textOf(base64: string): string | null {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytesOf(base64))
    return text.includes('\0') ? null : text
  } catch {
    return null
  }
}

export const opened = (name: string, base64: string): Opened => ({ name, base64, text: textOf(base64) })

function save({ name, base64 }: Opened): void {
  const url = URL.createObjectURL(new Blob([bytesOf(base64)]))
  const link = document.createElement('a')
  link.href = url
  link.download = name.split(/[\\/]/).at(-1)!
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** One file, as far as it can be shown here. */
export function FileView({ file, back, onBack }: { file: Opened; back: string; onBack: () => void }) {
  const image = IMAGE[extension(file.name)]
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-2">
        <Button size="sm" variant="ghost" className="-ml-2.5 text-sm" onClick={onBack}>{back}</Button>
        <span title={file.name} className="min-w-0 flex-1 truncate text-sm font-medium">{file.name}</span>
        <IconButton aria-label={`下載 ${file.name}`} title="下載" onClick={() => save(file)}><Download className="size-4" /></IconButton>
      </div>
      <div tabIndex={0} className="min-h-0 flex-1 overflow-auto px-4 py-4 outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50">
        {image
          ? <img alt={file.name} src={`data:${image};base64,${file.base64}`} className="max-w-full rounded-md" />
          : file.text === null
            ? <p className="text-sm text-muted-foreground">這種檔案無法在這裡顯示，請下載後打開。</p>
            : extension(file.name) === 'md'
              ? <MarkdownContent source={file.text} className="rounded-none bg-transparent p-0 text-foreground" />
              : <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-5">{file.text}</pre>}
      </div>
    </div>
  )
}

/** The folder a room's members share: its log, and whatever they or their person put there. */
export function RoomFiles({ room, active }: { room: ThreadView; active: boolean }) {
  const [listed, setListed] = useState<{ dir: string; files: RoomFile[] } | null>(null)
  const [file, setFile] = useState<Opened | null>(null)
  const [listError, setListError] = useState<string | null>(null)
  const { busy, error, run } = useAction()
  const input = useRef<HTMLInputElement>(null)
  const list = useCallback(async () => {
    try {
      setListed(await agentServer().listFiles(room.id))
      setListError(null)
    } catch (err) {
      setListError((err as Error).message)
    }
  }, [room.id])
  // Agents write here without telling anyone.
  useEffect(() => {
    if (!active) return
    void list()
    const timer = setInterval(() => void list(), LOOK_AGAIN_MS)
    return () => clearInterval(timer)
  }, [active, list, room.revision])

  const open = (name: string) => run(async () => {
    setFile(opened(name, await agentServer().readFile(room.id, name)))
  })
  const add = (files: FileList) => run(async () => {
    for (const added of await filesToAttachmentInputs(files)) await agentServer().addFile(room.id, { name: added.name, dataBase64: added.dataBase64 })
    await list()
  })
  if (file) return <FileView file={file} back="回資源" onBack={() => setFile(null)} />
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <p className="mb-3 text-xs leading-5 text-muted-foreground">這裡的檔案由你和聊天室的 agent 共用，都可以讀取和修改。{ROOM_LOG} 是自動更新的對話記錄。</p>
        <Problem>{listError}</Problem>
        {!listed && !listError && <p role="status" className="text-sm text-muted-foreground">讀取中…</p>}
        <ul className="space-y-0.5">
          {listed?.files.map((file) => (
            <li key={file.name} className="flex items-center gap-1">
              <button type="button" disabled={busy} onClick={() => void open(file.name)} className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-foreground/5 focus-visible:ring-[3px] focus-visible:ring-ring/50">
                <FileText aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{file.name}</span>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{sizeOf(file.size)}</span>
              </button>
              {file.name !== ROOM_LOG && (
                <HoldButton aria-label={`刪除 ${file.name}`} title="按住以刪除" disabled={busy} className="shrink-0 rounded-full p-1.5 text-muted-foreground hover:text-destructive" onConfirm={() => void run(async () => { await agentServer().deleteFile(room.id, file.name); await list() })}>
                  <Trash2 className="size-4" />
                </HoldButton>
              )}
            </li>
          ))}
        </ul>
      </div>
      <div className="shrink-0 space-y-2 border-t border-border px-4 py-3">
        <Problem>{error}</Problem>
        <div className="flex items-center gap-2">
          <input ref={input} type="file" multiple hidden aria-label="選擇檔案" onChange={(event) => { if (event.target.files?.length) void add(event.target.files).then(() => { if (input.current) input.current.value = '' }) }} />
          <Button size="sm" variant="outline" className="text-sm" disabled={busy} onClick={() => input.current?.click()}><Upload className="size-4" />加入檔案</Button>
          <IconButton aria-label="重新整理" title="重新整理" disabled={busy} onClick={() => void list()}><RefreshCw className="size-4" /></IconButton>
          {listed && <span title={listed.dir} className="min-w-0 truncate text-xs text-muted-foreground">{listed.dir}</span>}
        </div>
      </div>
    </div>
  )
}
