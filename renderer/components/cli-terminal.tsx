import { useEffect, useRef } from 'react'
import type { Terminal as XTerm } from '@xterm/xterm'
import { hideTerminalLink, openTerminalLink, registerTerminalUrls, showTerminalLink } from '@/lib/terminal-links'

/** A CLI's own dialog, for the person to answer: `output` is all it has written so far. */
export function CliTerminal({ output, active, label, onInput }: { output: string; active: boolean; label: string; onInput: (data: string) => void }) {
  const container = useRef<HTMLDivElement>(null)
  const terminal = useRef<XTerm | null>(null)
  const written = useRef('')
  const activeRef = useRef(active)
  const outputRef = useRef(output)
  const inputRef = useRef(onInput)
  activeRef.current = active
  inputRef.current = onInput
  outputRef.current = output

  useEffect(() => {
    let disposed = false
    let resize: ResizeObserver | null = null
    let current: XTerm | null = null
    void Promise.all([import('@xterm/xterm'), import('@xterm/addon-fit')]).then(([{ Terminal }, { FitAddon }]) => {
      if (disposed || !container.current) return
      const term = new Terminal({
        convertEol: true,
        cursorBlink: true,
        fontSize: 12,
        fontFamily: '"Google Sans Code", Menlo, Monaco, "Courier New", monospace',
        rows: 12,
        theme: { background: '#111827' },
        linkHandler: {
          activate: (_event, uri) => openTerminalLink(uri),
          hover: (_event, uri) => showTerminalLink(term, uri),
          leave: () => hideTerminalLink(term),
        },
      })
      const fit = new FitAddon()
      term.loadAddon(fit)
      registerTerminalUrls(term)
      term.open(container.current)
      fit.fit()
      resize = new ResizeObserver(() => fit.fit())
      resize.observe(container.current)
      term.onData((data) => { if (activeRef.current) inputRef.current(data) })
      current = term
      terminal.current = term
      written.current = ''
      if (outputRef.current) { term.write(outputRef.current); written.current = outputRef.current }
    })
    return () => {
      disposed = true
      resize?.disconnect()
      current?.dispose()
      terminal.current = null
    }
  }, [])

  useEffect(() => {
    const term = terminal.current
    if (!term) return
    if (!output.startsWith(written.current)) {
      term.reset()
      written.current = ''
    }
    const next = output.slice(written.current.length)
    if (next) term.write(next)
    written.current = output
  }, [output])

  return <div ref={container} className="h-48 w-full overflow-hidden rounded-sm border border-border bg-[#111827] p-1" tabIndex={0} aria-label={label} />
}
