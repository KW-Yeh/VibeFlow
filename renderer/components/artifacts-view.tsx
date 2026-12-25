import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { AnimatePresence } from 'motion/react'
import { ChevronRight, FileText, Film, FolderOpen, Image as ImageIcon, Loader2, Play } from 'lucide-react'

import { MarkdownContent } from '@/components/markdown-content'
import { Button } from '@/components/ui/button'
import { CopyFeedbackIcon } from '@/components/ui/copy-feedback-icon'
import { DialogShell } from '@/components/ui/dialog-shell'
import { ZoomableImage } from '@/components/zoomable-image'
import { cn } from '@/lib/utils'
import type { ArtifactContent, ArtifactKind, TaskArtifact } from '@/lib/types'

/** Where one task's artifacts are read from: the board and the 工廠 each have their own API. */
export interface ArtifactSource {
  /** Changes when another task is shown. */
  id: string
  read(name: string): Promise<ArtifactContent | null>
  /** Opens the folder on the computer; answers why it could not, or ''. */
  openDir(): Promise<string>
}

const ARTIFACT_KIND_LABEL: Record<ArtifactKind, string> = {
  image: '截圖',
  video: '影片',
  text: '文字',
  binary: '二進位',
}

/**
 * Whether a text artifact should be rendered as markdown rather than verbatim.
 * Decided from the filename because ArtifactKind ('image' | 'text' | 'binary')
 * crosses IPC as a public type and is not worth widening for a preview detail.
 */
function isMarkdownArtifact(name: string): boolean {
  return /\.(md|markdown|mdx)$/i.test(name)
}

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / (1024 * 1024)).toFixed(1)} MB`
}

/** Coarse "how fresh is this" label for the folded artifact rows. */
function formatAge(modifiedAt: number): string {
  const minutes = Math.floor((Date.now() - modifiedAt) / 60_000)
  if (minutes < 1) return '剛剛'
  if (minutes < 60) return `${minutes} 分前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小時前`
  return `${Math.floor(hours / 24)} 天前`
}

/**
 * Whether an artifact is verification evidence the user is meant to look at.
 * Screenshots and recordings both qualify — a video proves the interactions a
 * static image cannot. Everything else — reports, scripts, logs, and anything
 * the agent parked in its scratch subdirectory — is noise in the gallery and
 * gets folded away instead. A recording past MAX_VIDEO_BYTES arrives as
 * 'binary', so it folds away too and is watched via the folder button.
 */
export function isVerificationShot(artifact: TaskArtifact): boolean {
  return (artifact.kind === 'image' || artifact.kind === 'video') && !artifact.scratch
}

/**
 * Thumbnail for an image or video artifact. Each tile fetches its own data URL,
 * so listing a directory of screenshots costs nothing until it is displayed.
 * `modifiedAt` is a dep so an overwritten screenshot reloads on the next poll.
 * A video tile renders its first frame via <video> rather than a poster image,
 * which is why it stays muted and uncontrolled here — the dialog does playback.
 */
function ArtifactThumb({ source, artifact }: { source: ArtifactSource; artifact: TaskArtifact }) {
  const [dataUrl, setDataUrl] = useState<string | null>(null)
  // A container we accept by extension can still hold a codec Chromium lacks
  // (a ProRes .mov). Falling back to the icon beats a black rectangle.
  const [undecodable, setUndecodable] = useState(false)

  useEffect(() => {
    let active = true
    setDataUrl(null)
    setUndecodable(false)
    source
      .read(artifact.name)
      .then((content) => {
        if (active) setDataUrl(content?.dataUrl ?? null)
      })
      .catch(() => {
        if (active) setDataUrl(null)
      })
    return () => {
      active = false
    }
  }, [source.id, artifact.name, artifact.modifiedAt])

  const isVideo = artifact.kind === 'video'

  if (!dataUrl || undecodable) {
    return (
      <div className="flex h-24 items-center justify-center rounded-md border border-border/70 bg-card">
        {isVideo ? (
          <Film className="size-5 text-muted-foreground" />
        ) : (
          <ImageIcon className="size-5 text-muted-foreground" />
        )}
      </div>
    )
  }
  if (isVideo) {
    return (
      <div className="relative h-24 w-full overflow-hidden rounded-md border border-border/70 bg-card">
        <video
          src={dataUrl}
          muted
          playsInline
          preload="metadata"
          onError={() => setUndecodable(true)}
          className="h-full w-full object-contain"
        />
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="flex size-7 items-center justify-center rounded-full bg-background/80 ring-1 ring-border/70">
            <Play className="size-3.5 fill-current text-foreground" />
          </span>
        </span>
      </div>
    )
  }
  return (
    <img
      src={dataUrl}
      alt={artifact.name}
      className="h-24 w-full rounded-md border border-border/70 bg-card object-contain"
    />
  )
}

/**
 * Full-size artifact view. Images and videos render inline; anything else falls
 * back to text. Videos autoplay muted and loop so a short verification
 * recording behaves like the GIFs it replaces, with controls to unmute or seek.
 */
function ArtifactPreview({
  source,
  artifact,
  onClose,
}: {
  source: ArtifactSource
  artifact: TaskArtifact
  onClose: () => void
}) {
  const [content, setContent] = useState<ArtifactContent | null | undefined>(undefined)
  // Set when <video> rejects the stream — an accepted container with a codec
  // Chromium cannot decode. Sends the user to the folder button instead.
  const [playbackFailed, setPlaybackFailed] = useState(false)

  useEffect(() => {
    let active = true
    setContent(undefined)
    setPlaybackFailed(false)
    source
      .read(artifact.name)
      .then((next) => {
        if (active) setContent(next)
      })
      .catch(() => {
        if (active) setContent(null)
      })
    return () => {
      active = false
    }
  }, [source.id, artifact.name, artifact.modifiedAt])

  return (
    <DialogShell
      title={artifact.name}
      description={`${ARTIFACT_KIND_LABEL[artifact.kind]} · ${formatBytes(artifact.size)}${
        artifact.scratch ? ' · 工作暫存' : ''
      }`}
      onClose={onClose}
      showHeader
      contentClassName="max-w-5xl"
      bodyClassName="p-4"
    >
      {content === undefined ? (
        <div className="flex h-40 items-center justify-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" />
          讀取中…
        </div>
      ) : content === null ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          讀不到這個檔案，可能已被刪除。
        </p>
      ) : content.kind === 'image' && content.dataUrl ? (
        <ZoomableImage src={content.dataUrl} alt={artifact.name} />
      ) : content.kind === 'video' && content.dataUrl ? (
        playbackFailed ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            這個影片的編碼無法在 app 內播放。用 Artifacts 分頁的「開啟資料夾」以系統播放器開啟。
          </p>
        ) : (
          <video
            src={content.dataUrl}
            controls
            autoPlay
            loop
            muted
            playsInline
            onError={() => setPlaybackFailed(true)}
            className="max-h-[70vh] w-full rounded-md bg-black"
          />
        )
      ) : content.kind === 'binary' ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          無法內嵌預覽的檔案（{formatBytes(artifact.size)}）。用 Artifacts 分頁的「開啟資料夾」以系統播放器或編輯器開啟。
        </p>
      ) : (
        <>
          {isMarkdownArtifact(artifact.name) ? (
            <MarkdownContent source={content.text ?? ''} />
          ) : (
            <pre className="whitespace-pre-wrap break-words rounded-md bg-muted/30 p-3 font-mono text-xs">
              {content.text}
            </pre>
          )}
          {content.truncated && (
            <p className="mt-2 text-xs text-muted-foreground">
              內容過長，僅顯示開頭 256 KB。
            </p>
          )}
        </>
      )}
    </DialogShell>
  )
}

/**
 * Temporary artifacts the agent produced for this task. Verification screenshots
 * get the gallery — they are what the tab exists for — while reports, scripts,
 * logs and the agent's scratch files are folded into one collapsed list, since a
 * task routinely writes a hundred of those and the user opens almost none. The
 * list is owned by the panel so the tab badge stays live even while this tab is
 * closed.
 */
export function ArtifactsContent({
  source,
  artifacts,
  artifactsDir,
  empty,
}: {
  source: ArtifactSource
  artifacts: TaskArtifact[]
  artifactsDir: string | null
  /** Replaces the default empty-state text. */
  empty?: ReactNode
}) {
  const [preview, setPreview] = useState<TaskArtifact | null>(null)
  const [showOthers, setShowOthers] = useState(false)
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>('idle')
  // Why the folder would not open (missing dir, no worktree). There is no toast
  // in this app, so the reason is shown inline rather than swallowed.
  const [openError, setOpenError] = useState<string | null>(null)
  const shots = artifacts.filter(isVerificationShot)
  const others = artifacts.filter((artifact) => !isVerificationShot(artifact))

  const handleOpenDir = useCallback(() => {
    setOpenError(null)
    source
      .openDir()
      .then((reason) => setOpenError(reason || null))
      .catch(() => setOpenError('開啟失敗'))
  }, [source])

  const handleCopyDir = useCallback(() => {
    if (!artifactsDir) return
    navigator.clipboard.writeText(artifactsDir)
      .then(() => {
        setCopyState('copied')
        window.setTimeout(() => setCopyState('idle'), 1600)
      })
      .catch(() => setCopyState('error'))
  }, [artifactsDir])

  return (
    <>
      <div className="mb-3 space-y-2 rounded-md border border-border/70 bg-muted/20 p-2.5">
        <div className="text-xs font-medium text-muted-foreground">Artifact 資料夾</div>
        <div className="flex min-w-0 items-center gap-2">
          <code
            className="min-w-0 flex-1 select-all break-all rounded-xs bg-background px-2 py-1.5 font-mono text-xs text-foreground"
            title={artifactsDir ?? '尚無可用路徑'}
          >
            {artifactsDir ?? '尚無可用路徑'}
          </code>
          <Button
            variant="outline"
            size="sm"
            onClick={handleCopyDir}
            disabled={!artifactsDir}
            title="複製 Artifact 資料夾路徑"
            className="shrink-0 text-xs"
          >
            <CopyFeedbackIcon copied={copyState === 'copied'} />
            {copyState === 'copied' ? '已複製' : copyState === 'error' ? '複製失敗' : '複製路徑'}
          </Button>
        </div>
      </div>
      <div className="mb-2 flex items-center justify-end gap-2">
        {openError && (
          <span className="min-w-0 truncate text-xs text-muted-foreground" title={openError}>
            {openError}
          </span>
        )}
        <Button
          variant="outline"
          size="sm"
          onClick={handleOpenDir}
          title={artifactsDir ?? '任務的 artifacts 目錄'}
          className="text-xs"
        >
          <FolderOpen className="size-3.5" />
          開啟資料夾
        </Button>
      </div>
      {artifacts.length === 0 ? (
        <div className="space-y-2 py-8 text-center">
          {empty ?? (
            <>
              <p className="text-sm text-muted-foreground">還沒有暫存產物。</p>
              <p className="text-xs leading-5 text-muted-foreground/80">
                驗證截圖、錄影與報告可放在上方資料夾，工作暫存可放在其下的 <code className="rounded-xs bg-muted/40 px-1 py-0.5 font-mono">scratch/</code>
                ，完成任務時會一併清除。
              </p>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {shots.length > 0 ? (
            <ul className="grid grid-cols-2 gap-2">
              {shots.map((artifact) => (
                <li key={artifact.name}>
                  <button
                    type="button"
                    onClick={() => setPreview(artifact)}
                    title={artifact.name}
                    className="w-full rounded-md border border-border/70 bg-muted/20 p-2 text-left outline-none transition-colors motion-reduce:transition-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  >
                    <ArtifactThumb source={source} artifact={artifact} />
                    <div className="mt-1.5 flex items-baseline gap-1.5">
                      <span className="min-w-0 flex-1 truncate font-mono text-xs">
                        {artifact.name}
                      </span>
                      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                        {formatBytes(artifact.size)}
                      </span>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-6 text-center text-sm text-muted-foreground">
              還沒有驗證截圖或錄影。
            </p>
          )}

          {others.length > 0 && (
            <div className="rounded-md border border-border/70">
              <button
                type="button"
                onClick={() => setShowOthers((open) => !open)}
                aria-expanded={showOthers}
                className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-muted-foreground outline-none transition-colors motion-reduce:transition-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <ChevronRight
                  className={cn(
                    'size-3.5 shrink-0 transition-transform motion-reduce:transition-none',
                    showOthers && 'rotate-90'
                  )}
                />
                其他 {others.length} 個檔案（報告、script、log）
              </button>
              {showOthers && (
                <ul className="border-t border-border/70">
                  {others.map((artifact) => (
                    <li key={artifact.name}>
                      <button
                        type="button"
                        onClick={() => setPreview(artifact)}
                        title={artifact.name}
                        className="flex w-full items-center gap-2 px-2 py-1 text-left outline-none transition-colors motion-reduce:transition-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
                      >
                        {artifact.kind === 'image' ? (
                          <ImageIcon className="size-3.5 shrink-0 text-muted-foreground" />
                        ) : artifact.kind === 'video' ? (
                          <Film className="size-3.5 shrink-0 text-muted-foreground" />
                        ) : (
                          <FileText className="size-3.5 shrink-0 text-muted-foreground" />
                        )}
                        <span className="min-w-0 flex-1 truncate font-mono text-xs">
                          {artifact.name}
                        </span>
                        <span className="shrink-0 text-xs tabular-nums text-muted-foreground/80">
                          {formatAge(artifact.modifiedAt)} · {formatBytes(artifact.size)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
      <AnimatePresence>
        {preview && (
          <ArtifactPreview
            key={`artifact-${source.id}-${preview.name}`}
            source={source}
            artifact={preview}
            onClose={() => setPreview(null)}
          />
        )}
      </AnimatePresence>
    </>
  )
}
