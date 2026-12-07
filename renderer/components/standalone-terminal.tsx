import dynamic from 'next/dynamic'
import { useEffect, useRef, useState } from 'react'
import type { Terminal as XTerm } from '@xterm/xterm'
import { standaloneTermStart, termInput, termKill, termResize } from '@/lib/api'
import { fitColumnsWithinViewport, waitForLayoutBox } from '@/lib/terminal-fit'
import { acceptsTextDrop, droppedText, enableSelectionDrag } from '@/lib/terminal-text-drag'
import { hideTerminalLink, openTerminalLink, registerTerminalFiles, showTerminalLink } from '@/lib/terminal-links'

const TerminalFilePreview = dynamic(() => import('@/components/terminal-file-preview').then((m) => m.TerminalFilePreview), { ssr: false })

/**
 * A plain shell owned by the terminal grid, independent of every task run.
 * Unmounting only detaches: the grid ends the session when the user closes it.
 */
export function StandaloneTerminal({
  sessionKey,
  projectPath,
  displayPath,
  taskId,
  title,
  onStarted,
}: {
  sessionKey: string
  /** Absent with no taskId = the home directory. */
  projectPath?: string
  displayPath?: string
  taskId?: string
  title?: string
  onStarted?: () => void
}) {
  const [previewPath, setPreviewPath] = useState<string | null>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<XTerm | null>(null)
  const titleRef = useRef(title)
  titleRef.current = title
  const onStartedRef = useRef(onStarted)
  onStartedRef.current = onStarted

  useEffect(() => {
    let disposed = false
    let term: XTerm | null = null
    let offData: (() => void) | undefined
    let offExit: (() => void) | undefined
    let offTextDrag: (() => void) | undefined
    let observer: ResizeObserver | undefined
    let resizeTimer: ReturnType<typeof setTimeout> | undefined
    const waitingForLayout = new AbortController()

    void (async () => {
      const [{ Terminal }, { FitAddon }, { WebLinksAddon }] = await Promise.all([
        import('@xterm/xterm'),
        import('@xterm/addon-fit'),
        import('@xterm/addon-web-links'),
      ])
      if (disposed || !hostRef.current) return
      const instance = new Terminal({
        fontSize: 12,
        fontFamily: '"Google Sans Code", Menlo, Monaco, "Courier New", monospace',
        cursorBlink: true,
        theme: { background: '#191919', foreground: '#e6e6e6', cursor: '#4c9bf5' },
        linkHandler: {
          activate: (_event, uri) => openTerminalLink(uri, setPreviewPath),
          hover: (_event, uri) => showTerminalLink(instance, uri),
          leave: () => hideTerminalLink(instance),
        },
      })
      term = instance
      termRef.current = instance
      const fit = new FitAddon()
      instance.loadAddon(fit)
      registerTerminalFiles(instance, sessionKey, setPreviewPath)
      instance.loadAddon(new WebLinksAddon((_event, uri) => openTerminalLink(uri, setPreviewPath), {
        hover: (_event, uri) => showTerminalLink(instance, uri),
        leave: () => hideTerminalLink(instance),
      }))
      instance.open(hostRef.current)
      offTextDrag = enableSelectionDrag(instance, hostRef.current, sessionKey)

      const fitTerminal = () => {
        if (!hostRef.current || hostRef.current.clientWidth === 0 || hostRef.current.clientHeight === 0) return
        fit.fit()
        const screen = instance.element?.querySelector<HTMLElement>('.xterm-screen')
        const viewport = instance.element?.querySelector<HTMLElement>('.xterm-viewport')
        if (screen && viewport) {
          const cols = fitColumnsWithinViewport(
            instance.cols,
            screen.getBoundingClientRect().width,
            viewport.clientWidth
          )
          if (cols !== instance.cols) instance.resize(cols, instance.rows)
        }
      }
      await document.fonts.ready
      await waitForLayoutBox(hostRef.current, waitingForLayout.signal)
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      if (disposed) return
      fitTerminal()

      const api = window.vibeflow
      if (!api) {
        instance.writeln('⚠️  未連線到 VibeFlow core，無法開啟終端。')
        return
      }
      offData = api.term.onData(({ sessionKey: id, data }) => {
        if (id === sessionKey) instance.write(data)
      })
      offExit = api.term.onExit(({ sessionKey: id, exitCode, intentional }) => {
        if (id === sessionKey && !intentional) instance.writeln(`\r\nℹ️  終端已結束（exit code: ${exitCode}）`)
      })
      try {
        const result = await standaloneTermStart({
          sessionKey,
          ...(taskId ? { taskId } : projectPath ? { projectPath } : {}),
          title: titleRef.current,
          cols: instance.cols,
          rows: instance.rows,
        })
        if (!result) throw new Error('未連線到 VibeFlow core')
        if (disposed) {
          termKill(sessionKey)
          return
        }
        onStartedRef.current?.()
        if (result.scrollback) instance.write(result.scrollback)
        instance.onData((data) => termInput(sessionKey, data))
        instance.focus()
      } catch (error) {
        if (!disposed) instance.writeln(`⚠️  無法開啟終端：${error instanceof Error ? error.message : String(error)}`)
      }
      observer = new ResizeObserver(() => {
        clearTimeout(resizeTimer)
        resizeTimer = setTimeout(() => {
          if (disposed) return
          const cols = instance.cols
          const rows = instance.rows
          fitTerminal()
          if (cols !== instance.cols || rows !== instance.rows) {
            termResize(sessionKey, instance.cols, instance.rows)
          }
        }, 100)
      })
      if (hostRef.current) observer.observe(hostRef.current)
    })()

    return () => {
      disposed = true
      waitingForLayout.abort()
      offData?.()
      offExit?.()
      offTextDrag?.()
      termRef.current = null
      observer?.disconnect()
      clearTimeout(resizeTimer)
      term?.dispose()
    }
  }, [sessionKey, projectPath, taskId])

  return (
    <div
      className="min-h-0 min-w-0 flex-1 overflow-hidden p-2"
      onDragOver={(event) => {
        if (!acceptsTextDrop(event.dataTransfer, sessionKey)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
      }}
      onDrop={(event) => {
        if (!acceptsTextDrop(event.dataTransfer, sessionKey)) return
        event.preventDefault()
        const text = droppedText(event.dataTransfer.getData('text/plain'))
        if (text === null) return
        termRef.current?.paste(text)
        termRef.current?.focus()
      }}
    >
      <div ref={hostRef} className="h-full w-full overflow-hidden" aria-label={`終端機：${displayPath ?? projectPath ?? '~'}`} />
      {previewPath !== null && <TerminalFilePreview key={previewPath} sessionKey={sessionKey} path={previewPath} onClose={() => setPreviewPath(null)} />}
    </div>
  )
}
