import dynamic from 'next/dynamic'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Terminal as XTerm } from '@xterm/xterm'

import { Button, buttonVariants } from '@/components/ui/button'
import { filesToAttachmentInputs } from '@/lib/file-attachments'
import {
  hasBridge,
  termInput,
  termKill,
  termScrollTo,
  termScrollToBottom,
  termStart,
  writeAttachments,
} from '@/lib/api'
import type { LaunchIntent, ScrollState } from '@/lib/types'
import { osc52Text } from '@/lib/terminal-clipboard'
import { fitColumnsWithinViewport, waitForLayoutBox } from '@/lib/terminal-fit'
import { acceptsTextDrop, droppedText, enableSelectionDrag, textDrag } from '@/lib/terminal-text-drag'
import { hideTerminalLink, openTerminalLink, registerTerminalFiles, registerTerminalUrls, showTerminalLink } from '@/lib/terminal-links'
import { cn } from '@/lib/utils'
import { HoldButton } from '@/components/ui/hold-button'
import { ArrowDown, Bot, MoreHorizontal, RefreshCw, Undo2 } from 'lucide-react'
import { MENU_ITEM, useDismissible } from '@/components/board-columns'
import { IconButton } from '@/components/ui/icon-button'
import { isAgentTerminalKey } from '../../packages/agent-server/src/types'
import { isHabitatKey } from '../../packages/core/src/habitat'

const TerminalFilePreview = dynamic(() => import('@/components/terminal-file-preview').then((m) => m.TerminalFilePreview), { ssr: false })

const RESIZE_SETTLE_MS = 100
const SCROLL_CHECK_MS = 150
const SCROLL_REFRESH_MS = 1000
const MIN_THUMB_PERCENT = 6

/** The history of a tmux session, which xterm cannot show: tmux redraws the screen, so xterm itself has nothing to scroll. */
function TerminalScrollbar({ state, onScrollTo }: { state: ScrollState; onScrollTo: (position: number) => void }) {
  const trackRef = useRef<HTMLDivElement>(null)
  const grabRef = useRef<number | null>(null)
  const { history, position, rows } = state
  const thumbPercent = Math.min(100, Math.max(MIN_THUMB_PERCENT, (rows / (history + rows)) * 100))
  const fromTop = (history - Math.min(position, history)) / history
  const topPercent = fromTop * (100 - thumbPercent)

  const moveTo = (clientY: number) => {
    const track = trackRef.current
    const grab = grabRef.current
    if (!track || grab === null) return
    const rect = track.getBoundingClientRect()
    const free = rect.height * (1 - thumbPercent / 100)
    if (free <= 0) return
    const fraction = Math.min(1, Math.max(0, (clientY - rect.top - grab) / free))
    onScrollTo(Math.round((1 - fraction) * history))
  }

  return (
    <div
      ref={trackRef}
      role="scrollbar"
      aria-orientation="vertical"
      aria-label="終端機歷史"
      aria-valuemin={0}
      aria-valuemax={history}
      aria-valuenow={history - position}
      className="group absolute bottom-2 right-1 top-2 z-10 w-2.5 touch-none select-none"
      onPointerDown={(event) => {
        const track = trackRef.current
        if (!track) return
        const rect = track.getBoundingClientRect()
        const thumbHeight = (rect.height * thumbPercent) / 100
        const thumbTop = rect.top + (rect.height * topPercent) / 100
        const onThumb = event.clientY >= thumbTop && event.clientY <= thumbTop + thumbHeight
        grabRef.current = onThumb ? event.clientY - thumbTop : thumbHeight / 2
        track.setPointerCapture(event.pointerId)
        moveTo(event.clientY)
      }}
      onPointerMove={(event) => moveTo(event.clientY)}
      onPointerUp={() => { grabRef.current = null }}
      onPointerCancel={() => { grabRef.current = null }}
    >
      <div
        className="absolute inset-x-0 rounded-full bg-muted-foreground/35 transition-colors motion-reduce:transition-none group-hover:bg-muted-foreground/70"
        style={{ top: `${topPercent}%`, height: `${thumbPercent}%` }}
      />
    </div>
  )
}

function quoteTerminalPath(path: string): string {
  return `'${path.replace(/'/g, `'\\''`)}'`
}

interface TaskTerminalProps {
  taskId: string
  /** Session key passed to the PTY layer. Defaults to `taskId`. */
  sessionKey?: string
  /** Working directory: the task's worktree, or the project root as fallback. */
  cwd: string | null
  /**
   * Agent launch to run once the PTY is ready (e.g. the Claude auto-run). Core
   * builds the command from it. Sent at most once per distinct `launchNonce`.
   */
  launchCommand?: LaunchIntent | null
  /** Bump whenever a new agent command needs to replace the current PTY. */
  launchNonce?: number
  /**
   * Shown while a launch is still creating the card's branch and worktree, or
   * installing its dependencies. Absent once the agent can start.
   */
  provisionNotice?: string | null
  /**
   * When true (card is Done), the terminal is view-only: no PTY is started,
   * keystrokes are not forwarded, and the launch affordance is hidden. Existing
   * scrollback from the live session is preserved for review.
   */
  readOnly?: boolean
  /**
   * Reset this run and send the card back to Backlog, without relaunching.
   * Resolves false when the user backs out before anything was touched.
   */
  onReturnToBacklog?: () => Promise<boolean>
  /** Start a fresh agent with settings, without card content. */
  onLaunchAgent?: () => Promise<void>
  /**
   * Carry the card on in a new agent session that starts from a brief of the
   * card's state instead of the old conversation. Absent for a card that has
   * not run yet.
   */
  onContinueSession?: () => Promise<void>
  /**
   * The workspace holding this terminal is the one on screen. While active,
   * the terminal takes keyboard focus when it is shown and when the window
   * regains focus, so the user can type without clicking into it first.
   */
  active?: boolean
  /**
   * Turns the header into the workspace's single toolbar: `toolbarStart`
   * replaces the cwd label, `toolbarEnd` follows the terminal's own actions,
   * and the terminal drops its card frame to sit flush in its pane.
   */
  toolbarStart?: ReactNode
  toolbarEnd?: ReactNode
  /**
   * Fold the terminal's own actions into a ⋯ menu after `toolbarEnd`, with
   * `menuItems` (given a close callback) between them and 退回待辦.
   */
  actionsMenu?: { menuItems?: (close: () => void) => ReactNode }
  /** Shown between the toolbar and the terminal. */
  belowToolbar?: ReactNode
  /** Drawn over the terminal, which stays mounted beneath it. */
  overlay?: ReactNode
  /** The container already draws the frame (a factory drawer's terminals), so the terminal draws none. */
  frameless?: boolean
  /**
   * Join a session core owns (a canvas research or node, an agent's conversation, a theme's designer) instead of starting one:
   * nothing is launched, and leaving the page does not end it.
   */
  attach?: boolean
}

function writeProvisionNotice(term: XTerm, notice: string | null | undefined) {
  if (notice) term.writeln(`⏳  ${notice}`)
}

function writeLaunchError(term: XTerm, error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  term.writeln(`\r\n⚠️  無法開始執行：${message}`)
}

export function TaskTerminal({
  taskId,
  sessionKey: sessionKeyProp,
  cwd,
  launchCommand,
  launchNonce = 0,
  provisionNotice = null,
  readOnly = false,
  onReturnToBacklog,
  onLaunchAgent,
  onContinueSession,
  active = true,
  toolbarStart,
  toolbarEnd,
  actionsMenu,
  belowToolbar,
  overlay,
  frameless = false,
  attach = false,
}: TaskTerminalProps) {
  const [menuOpen, setMenuOpen] = useState(false)
  const closeMenu = useCallback(() => setMenuOpen(false), [])
  const menuRef = useDismissible(menuOpen, closeMenu)
  const flush = toolbarStart !== undefined || toolbarEnd !== undefined
  // Effective session key: use the prop when provided, else fall back to taskId.
  const sessionKey = sessionKeyProp ?? taskId

  const [previewPath, setPreviewPath] = useState<string | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<XTerm | null>(null)
  const dragDepthRef = useRef(0)
  const [isDraggingFile, setIsDraggingFile] = useState(false)
  const [isAttaching, setIsAttaching] = useState(false)
  const [isReturningToBacklog, setIsReturningToBacklog] = useState(false)
  const [isLaunchingAgent, setIsLaunchingAgent] = useState(false)
  const [isContinuing, setIsContinuing] = useState(false)
  // History lives in xterm's own buffer (pty) or in the session's (tmux copy-mode).
  const [isViewScrolledBack, setIsViewScrolledBack] = useState(false)
  const [isSessionScrolledBack, setIsSessionScrolledBack] = useState(false)
  const [scrollState, setScrollState] = useState<ScrollState | null>(null)
  const onOutputRef = useRef<(() => void) | null>(null)
  const scrollWantedRef = useRef<number | null>(null)
  const scrollBusyRef = useRef(false)

  // PTY readiness + de-dupe of launch sends. Refs (not state) so the async
  // PTY-start flow and the nonce effect read the latest values without
  // re-running the heavy terminal-init effect.
  const readyRef = useRef(false)
  const sentNonceRef = useRef(-1)
  const stopWaitingForLayoutRef = useRef<(() => void) | null>(null)
  const runningCommandRef = useRef(false)
  const launchCmdRef = useRef<LaunchIntent | null | undefined>(launchCommand)
  const launchNonceRef = useRef(launchNonce)
  launchCmdRef.current = launchCommand
  launchNonceRef.current = launchNonce
  // cwd / readOnly via refs so the init effect can depend on [sessionKey] only —
  // when a card moves to Done its cwd changes (worktree → project root); we must
  // NOT re-run init (which would dispose the buffer and spawn a fresh shell).
  const cwdRef = useRef<string | null>(cwd)
  cwdRef.current = cwd
  const readOnlyRef = useRef(readOnly)
  const provisionNoticeRef = useRef(provisionNotice)
  provisionNoticeRef.current = provisionNotice
  // Kept in a ref for the same reason: the init effect must not re-run (and
  // dispose the xterm buffer + respawn the shell) just because the host passed
  // a new callback identity.
  const activeRef = useRef(active)
  activeRef.current = active
  const attachRef = useRef(attach)

  useEffect(() => {
    if (active) termRef.current?.focus()
  }, [active])

  // Returning to the window should land in the terminal, but not pull the
  // caret out of a field or dialog the user was typing in before they left.
  useEffect(() => {
    const onWindowFocus = () => {
      if (!activeRef.current) return
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return
      const focused = document.activeElement
      if (
        focused instanceof HTMLElement &&
        !containerRef.current?.contains(focused) &&
        focused.closest('input, textarea, select, [contenteditable="true"]')
      ) {
        return
      }
      termRef.current?.focus()
    }
    window.addEventListener('focus', onWindowFocus)
    return () => window.removeEventListener('focus', onWindowFocus)
  }, [])

  // Core runs the launch command AS the login shell's argument (`zsh -lic <cmd>`)
  // rather than typing it into the interactive line editor: the command is often
  // multi-KB and pasting it into ZLE stalls under the user's .zshrc plugins.
  const launchWithCommand = useCallback(
    (launch: LaunchIntent) => {
      const startCwd = cwdRef.current
      const term = termRef.current
      if (!startCwd) return
      // scrollback is intentionally ignored here: a new agent launch replaces
      // the already-mounted terminal and starts with a fresh buffer.
      readyRef.current = false
      runningCommandRef.current = true
      if (term) writeProvisionNotice(term, provisionNoticeRef.current)
      void termStart({ taskId, sessionKey, launch, cols: term?.cols, rows: term?.rows })
        .then(() => {
          readyRef.current = true
          termRef.current?.focus()
        })
        .catch((error: unknown) => {
          runningCommandRef.current = false
          if (termRef.current) writeLaunchError(termRef.current, error)
        })
    },
    [taskId, sessionKey]
  )

  // The wait has stages: a launch that is still pending says when it reaches the next one.
  useEffect(() => {
    if (termRef.current && runningCommandRef.current && !readyRef.current) writeProvisionNotice(termRef.current, provisionNotice)
  }, [provisionNotice])

  const restartInteractiveShell = useCallback(() => {
    const startCwd = cwdRef.current
    const term = termRef.current
    if (!startCwd || !term || !hasBridge() || readOnlyRef.current) return
    readyRef.current = false
    runningCommandRef.current = false
    void termStart({ taskId, sessionKey, cols: term.cols, rows: term.rows })
      .then(() => {
        readyRef.current = true
        term.focus()
      })
  }, [taskId, sessionKey])

  const returnToBacklog = useCallback(async () => {
    const term = termRef.current
    if (!term || !onReturnToBacklog || readOnlyRef.current) return

    setIsReturningToBacklog(true)
    try {
      if (!(await onReturnToBacklog())) return
      // The run this scrollback belongs to is being discarded, so clear the
      // mounted xterm too rather than leaving the dead run's output on screen.
      term.reset()
      term.clear()
      // Resetting the run kills the PTY, and nothing launches in its place —
      // the whole point is that the card waits in Backlog. Hand the worktree
      // back as a plain shell so it stays usable meanwhile.
      restartInteractiveShell()
      term.focus()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      term.writeln(`\r\n⚠️  退回待辦失敗：${message}`)
    } finally {
      setIsReturningToBacklog(false)
    }
  }, [onReturnToBacklog, restartInteractiveShell])

  const launchAgentOnly = useCallback(async () => {
    const term = termRef.current
    if (!term || !onLaunchAgent || readOnlyRef.current) return

    setIsLaunchingAgent(true)
    term.reset()
    term.clear()
    try {
      await onLaunchAgent()
      term.focus()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      term.writeln(`\r\n⚠️  啟動 Agent 失敗：${message}`)
    } finally {
      setIsLaunchingAgent(false)
    }
  }, [onLaunchAgent])

  const continueSession = useCallback(async () => {
    const term = termRef.current
    if (!term || !onContinueSession || readOnlyRef.current) return

    setIsContinuing(true)
    term.reset()
    term.clear()
    try {
      await onContinueSession()
      runningCommandRef.current = true
      term.focus()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      // Nothing was replaced, so the old agent is still running: bring its screen back.
      const restored = await termStart({ taskId, sessionKey, cols: term.cols, rows: term.rows }).catch(() => null)
      if (restored?.scrollback) term.write(restored.scrollback)
      term.writeln(`\r\n⚠️  新 Session 接續失敗：${message}`)
    } finally {
      setIsContinuing(false)
    }
  }, [onContinueSession, taskId, sessionKey])

  const maybeLaunch = useCallback(() => {
    if (!readyRef.current || readOnlyRef.current) return
    const cmd = launchCmdRef.current
    if (!cmd) return
    const nonce = launchNonceRef.current
    // The initial command is spawned by the init effect, which marks its nonce —
    // so this no-ops at mount. A new nonce on a still-mounted component denotes
    // a new agent launch and replaces the prior PTY.
    if (sentNonceRef.current === nonce) return
    sentNonceRef.current = nonce
    launchWithCommand(cmd)
  }, [launchWithCommand])

  // Keep the read-only flag (and xterm's stdin gate) in sync without remounting.
  useEffect(() => {
    readOnlyRef.current = readOnly
    if (termRef.current) termRef.current.options.disableStdin = readOnly
  }, [readOnly])

  useEffect(() => {
    let disposed = false
    readyRef.current = false
    let offData: (() => void) | undefined
    let offExit: (() => void) | undefined
    let offReset: (() => void) | undefined
    let resizeObs: ResizeObserver | undefined
    let offTextDrag: (() => void) | undefined
    let resizeTimer: ReturnType<typeof setTimeout> | undefined
    let scrollCheckTimer: ReturnType<typeof setTimeout> | undefined
    let dataRefreshTimer: ReturnType<typeof setTimeout> | undefined
    let offWheel: (() => void) | undefined
    const waitingForLayout = new AbortController()
    stopWaitingForLayoutRef.current = () => waitingForLayout.abort()

    void (async () => {
      const [{ Terminal }, { FitAddon }] = await Promise.all([
        import('@xterm/xterm'),
        import('@xterm/addon-fit'),
      ])
      if (disposed || !containerRef.current) return

      const term = new Terminal({
        fontSize: 12,
        fontFamily: '"Google Sans Code", Menlo, Monaco, "Courier New", monospace',
        cursorBlink: true,
        disableStdin: readOnlyRef.current,
        // Option+drag selects in xterm itself even while tmux or the agent owns the mouse.
        macOptionClickForcesSelection: true,
        linkHandler: {
          activate: (_event, uri) => openTerminalLink(uri, setPreviewPath),
          hover: (_event, uri) => showTerminalLink(term, uri),
          leave: () => hideTerminalLink(term),
        },
        // Notion-after-dark terminal palette. xterm only accepts concrete
        // colour strings (no CSS vars), so these are whitelisted hardcodes
        // aligned to the app's dark tokens (--background #191919, --primary
        // #4c9bf5). See PLAN §5 / §2.2 whitelist.
        theme: {
          background: '#191919',
          foreground: '#e6e6e6',
          cursor: '#4c9bf5',
          cursorAccent: '#191919',
          selectionBackground: 'rgba(76, 155, 245, 0.30)',
          selectionForeground: '#ededed',
          black: '#3b3b3b',
          red: '#f0716a',
          green: '#4ec98a',
          yellow: '#e2b341',
          blue: '#4c9bf5',
          magenta: '#c58af9',
          cyan: '#4dd0e1',
          white: '#c8c8c8',
          brightBlack: '#6e6e6e',
          brightRed: '#ff8b84',
          brightGreen: '#6bdfa3',
          brightYellow: '#f2c862',
          brightBlue: '#7db8ff',
          brightMagenta: '#d7a6ff',
          brightCyan: '#72e0ee',
          brightWhite: '#ffffff',
        },
      })
      const fit = new FitAddon()
      term.loadAddon(fit)
      registerTerminalUrls(term, setPreviewPath)
      registerTerminalFiles(term, sessionKey, setPreviewPath)
      term.open(containerRef.current)
      offTextDrag = enableSelectionDrag(term, containerRef.current, sessionKey)
      term.parser.registerOscHandler(52, (data) => {
        const text = osc52Text(data)
        if (text !== null) void navigator.clipboard?.writeText(text).catch(() => {})
        return true
      })
      const fitToVisibleViewport = () => {
        // A hidden page has no box to fit: FitAddon would read the host's `100%`
        // as 100px and shrink the agent's PTY to a few columns until it is shown.
        const host = containerRef.current
        if (!host || host.clientWidth === 0 || host.clientHeight === 0) return
        fit.fit()
        const screen = term.element?.querySelector<HTMLElement>('.xterm-screen')
        const viewport = term.element?.querySelector<HTMLElement>('.xterm-viewport')
        if (!screen || !viewport) return

        const safeCols = fitColumnsWithinViewport(
          term.cols,
          screen.getBoundingClientRect().width,
          viewport.clientWidth
        )
        if (safeCols !== term.cols) term.resize(safeCols, term.rows)
      }
      termRef.current = term
      // The PTY must be born at the size it will keep: whatever the agent draws
      // before a resize reaches it is laid out for the old width, and its
      // relative-cursor redraws then drift until the next full repaint.
      await document.fonts.ready
      // An agent launch must not wait for the user to open the page; anything
      // else attaches only once it can be born at its real size.
      if (!launchCmdRef.current) await waitForLayoutBox(containerRef.current, waitingForLayout.signal)
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      if (disposed || termRef.current !== term) return
      fitToVisibleViewport()
      if (activeRef.current) term.focus()

      const api = typeof window !== 'undefined' ? window.vibeflow : undefined
      if (!api) {
        term.writeln('⚠️  未連線到 VibeFlow core，無法開啟終端。')
        return
      }
      // A Done card mounted fresh (e.g. after reload): show a note, no PTY.
      if (readOnlyRef.current && !attachRef.current) {
        term.writeln('ℹ️  任務已完成 — 終端為唯讀，僅供查閱訊息。')
        return
      }
      const startCwd = cwdRef.current
      if (!startCwd && !attachRef.current) {
        term.writeln('⚠️  尚未設定工作目錄，請先選擇專案或建立任務。')
        return
      }

      // Start the PTY with the launch command when one is already armed (it runs
      // as `zsh -lic <cmd>`); otherwise start an interactive shell the user can
      // drive. Marking the nonce here stops maybeLaunch from re-spawning it.
      const armedCmd = !readOnlyRef.current ? launchCmdRef.current : null
      if (armedCmd) sentNonceRef.current = launchNonceRef.current
      runningCommandRef.current = Boolean(armedCmd)
      if (armedCmd) writeProvisionNotice(term, provisionNoticeRef.current)
      let started
      try {
        if (attachRef.current) {
          const joined = await (isAgentTerminalKey(sessionKey) ? api.attachHostTerminal : isHabitatKey(sessionKey) ? api.habitat.attach : api.canvas.attach)({ sessionKey, cols: term.cols, rows: term.rows })
          if (!joined) {
            term.writeln('ℹ️  這個 session 目前沒有在跑。')
            return
          }
          started = joined
        } else started = await api.term.start({
          taskId,
          sessionKey,
          launch: armedCmd ?? undefined,
          cols: term.cols,
          rows: term.rows,
        })
      } catch (error) {
        runningCommandRef.current = false
        writeLaunchError(term, error)
        return
      }
      const { scrollback } = started
      // Replay buffered output from before this terminal instance was mounted
      // (e.g. after the component unmounted while the agent was still running).
      if (scrollback) term.write(scrollback)
      offData = api.term.onData(({ sessionKey: id, data }) => {
        if (id !== sessionKey) return
        term.write(data)
        onOutputRef.current?.()
      })
      offReset = api.term.onReset(({ sessionKey: id }) => {
        if (id !== sessionKey) return
        term.reset()
        term.clear()
        runningCommandRef.current = true
      })
      offExit = api.term.onExit(({ sessionKey: id, exitCode, intentional }) => {
        if (id !== sessionKey) return
        // A kill we initiated (phase switch, fresh terminal, or teardown) —
        // node-pty's SIGHUP makes the shell exit 129. It belongs to the replaced
        // PTY and must not add status text to the new terminal's clean buffer.
        if (intentional) return
        if (attachRef.current) {
          readyRef.current = false
          term.writeln(`\r\nℹ️  這個 session 已結束（exit code: ${exitCode}）`)
          return
        }
        const wasCommand = runningCommandRef.current
        runningCommandRef.current = false
        if (!wasCommand) {
          readyRef.current = false
          term.writeln(`\r\nℹ️  終端已結束（exit code: ${exitCode}）`)
          return
        }
        if (exitCode === 0) {
          term.writeln('\r\n✅  Agent 執行完成。')
        } else {
          term.writeln(`\r\n⚠️  連線中斷或異常結束（exit code: ${exitCode}）`)
        }
        term.writeln('\r\nℹ️  已切回互動終端，可手動輸入命令。')
        restartInteractiveShell()
      })
      // Shift+Enter inserts a newline instead of submitting. xterm sends a plain
      // CR for both Enter and Shift+Enter, so the CLI running in the PTY (e.g.
      // Claude Code) can't tell them apart and submits early. We intercept
      // Shift+Enter and forward ESC+CR — the same sequence Option+Enter produces,
      // which these TUIs interpret as「insert newline」on macOS and Windows alike,
      // since the CLI parses the bytes itself rather than the host's key events.
      //
      // Returning false is not enough to suppress xterm's own CR: its _keyDown
      // bails before calling cancel(), so _keyDownHandled stays false, the
      // browser still fires keypress, and xterm turns that into `\r` — the PTY
      // then got ESC+CR *and* CR, i.e. a newline immediately followed by submit.
      // preventDefault on keydown is what stops the keypress (and the hidden
      // textarea from inserting the newline itself).
      term.attachCustomKeyEventHandler((event) => {
        // Only plain Shift+Enter: Alt+Enter already sends ESC+CR natively on
        // Windows, and Ctrl/Cmd+Enter belong to whatever is running in the PTY.
        const isShiftEnter =
          event.key === 'Enter' &&
          event.shiftKey &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey
        // Mid-composition Enter commits the IME candidate (CJK input on both
        // platforms); swallowing it there would break text entry.
        if (!isShiftEnter || event.isComposing || readOnlyRef.current) return true
        event.preventDefault()
        event.stopPropagation()
        if (event.type === 'keydown') {
          api.term.input(sessionKey, '\x1b\r')
        }
        return false
      })

      // Forward keystrokes only while the card is interactive (not Done).
      term.onData((data) => {
        if (readOnlyRef.current) return
        api.term.input(sessionKey, data)
        checkSessionScroll()
      })

      term.onScroll(() => {
        const buffer = term.buffer.active
        setIsViewScrolledBack(buffer.viewportY < buffer.baseY)
      })
      // The session only enters or leaves copy-mode on a wheel or a keystroke.
      const refreshScroll = () => {
        void api.term.scrollState(sessionKey).then((state) => {
          if (disposed || termRef.current !== term) return
          setScrollState(state)
          setIsSessionScrolledBack(state?.inMode ?? false)
        }).catch(() => {})
      }
      const checkSessionScroll = () => {
        clearTimeout(scrollCheckTimer)
        scrollCheckTimer = setTimeout(refreshScroll, SCROLL_CHECK_MS)
      }
      // New output grows the history and moves a scrolled view; look again, at most once a second.
      onOutputRef.current = () => {
        if (dataRefreshTimer) return
        dataRefreshTimer = setTimeout(() => {
          dataRefreshTimer = undefined
          refreshScroll()
        }, SCROLL_REFRESH_MS)
      }
      refreshScroll()
      const host = containerRef.current
      host?.addEventListener('wheel', checkSessionScroll, { capture: true, passive: true })
      offWheel = () => host?.removeEventListener('wheel', checkSessionScroll, { capture: true })

      // A layout still settling fires many observations; the agent should get
      // one SIGWINCH for where it lands, and none when the grid is unchanged.
      resizeObs = new ResizeObserver(() => {
        clearTimeout(resizeTimer)
        resizeTimer = setTimeout(() => {
          if (disposed || termRef.current !== term) return
          try {
            const { cols, rows } = term
            fitToVisibleViewport()
            if (term.cols === cols && term.rows === rows) return
            api.term.resize(sessionKey, term.cols, term.rows)
          } catch {
            // ignore transient resize errors
          }
        }, RESIZE_SETTLE_MS)
      })
      if (containerRef.current) resizeObs.observe(containerRef.current)

      // PTY is live: send any armed launch command (e.g. auto-run on expand).
      readyRef.current = true
      maybeLaunch()
    })()

    return () => {
      disposed = true
      waitingForLayout.abort()
      stopWaitingForLayoutRef.current = null
      readyRef.current = false
      offData?.()
      offExit?.()
      offReset?.()
      offTextDrag?.()
      resizeObs?.disconnect()
      clearTimeout(resizeTimer)
      clearTimeout(scrollCheckTimer)
      clearTimeout(dataRefreshTimer)
      onOutputRef.current = null
      setScrollState(null)
      offWheel?.()
      // Kill this session's PTY on unmount; an attached one belongs to core.
      if (!attachRef.current) termKill(sessionKey)
      termRef.current?.dispose()
      termRef.current = null
    }
  }, [taskId, sessionKey, maybeLaunch, restartInteractiveShell])

  // Launch a new agent command when the parent bumps the nonce while mounted.
  useEffect(() => {
    if (launchCommand) stopWaitingForLayoutRef.current?.()
    maybeLaunch()
  }, [launchCommand, launchNonce, maybeLaunch])

  const acceptsDrop = (data: DataTransfer) => (data.types.includes('Files') && !attach) || acceptsTextDrop(data, sessionKey)

  const handleTextDrop = (raw: string) => {
    const text = droppedText(raw)
    if (text === null || textDrag.from === sessionKey) return
    termRef.current?.paste(text)
    termRef.current?.focus()
  }

  const handleFileDrop = async (files: FileList) => {
    if (readOnlyRef.current || !readyRef.current || files.length === 0) return
    setIsAttaching(true)
    try {
      const inputs = await filesToAttachmentInputs(files)
      const written = await writeAttachments({ taskId, attachments: inputs })
      if (written.length > 0) {
        const paths = written.map(({ path }) => quoteTerminalPath(path)).join(' ')
        termInput(sessionKey, `${paths} `)
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      termRef.current?.writeln(`\r\n⚠️  附加檔案失敗：${message}`)
    } finally {
      setIsAttaching(false)
    }
  }

  const scrollToLatest = async () => {
    termRef.current?.scrollToBottom()
    setIsViewScrolledBack(false)
    await termScrollToBottom(sessionKey)
    setIsSessionScrolledBack(false)
    setScrollState((state) => state && { ...state, inMode: false, position: 0 })
    termRef.current?.focus()
  }

  // A drag fires faster than tmux answers: keep one call in flight and send only the latest wanted position.
  const scrollSessionTo = (position: number) => {
    setScrollState((state) => state && { ...state, inMode: position > 0, position })
    setIsSessionScrolledBack(position > 0)
    scrollWantedRef.current = position
    if (scrollBusyRef.current) return
    scrollBusyRef.current = true
    void (async () => {
      try {
        while (scrollWantedRef.current !== null) {
          const wanted = scrollWantedRef.current
          scrollWantedRef.current = null
          await termScrollTo(sessionKey, wanted)
        }
      } finally {
        scrollBusyRef.current = false
      }
    })()
  }

  return (
    // Height is owned by the card (fixed expanded height per column): the
    // terminal fills whatever space is left after the steps/description block.
    <div
      onDragEnter={(event) => {
        if (!acceptsDrop(event.dataTransfer)) return
        event.preventDefault()
        if (readOnly || !readyRef.current) return
        dragDepthRef.current += 1
        setIsDraggingFile(true)
      }}
      onDragOver={(event) => {
        if (!acceptsDrop(event.dataTransfer)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = readOnly || !readyRef.current ? 'none' : 'copy'
      }}
      onDragLeave={(event) => {
        if (!acceptsDrop(event.dataTransfer)) return
        event.preventDefault()
        if (readOnly || !readyRef.current) return
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
        if (dragDepthRef.current === 0) setIsDraggingFile(false)
      }}
      onDrop={(event) => {
        event.preventDefault()
        dragDepthRef.current = 0
        setIsDraggingFile(false)
        if (readOnly || !readyRef.current) return
        if (event.dataTransfer.files.length > 0) void handleFileDrop(event.dataTransfer.files)
        else handleTextDrop(event.dataTransfer.getData('text/plain'))
      }}
      className={cn(
        'flex min-h-36 flex-1 flex-col overflow-hidden transition-colors',
        !frameless && 'rounded-md border border-border',
        flush ? 'bg-background' : 'w-full bg-card',
        isDraggingFile && (flush ? 'bg-primary/5 ring-1 ring-inset ring-primary' : 'border-primary bg-primary/5')
      )}
    >
      <div
        className={cn(
          'flex shrink-0 items-center border-b border-border',
          flush ? 'h-10 gap-2 px-3' : 'justify-between bg-muted/50 px-2 py-1'
        )}
      >
        {flush ? (
          <div className="flex min-w-0 flex-1 items-center gap-1.5">{toolbarStart}</div>
        ) : (
          <span className="min-w-0 truncate font-mono text-xs text-muted-foreground">
            {cwd ?? '(no cwd)'}
          </span>
        )}
        {isAttaching ? (
          <span className="shrink-0 px-2 text-xs text-muted-foreground">
            附加檔案中…
          </span>
        ) : readOnly ? (
          <span className="shrink-0 px-2 text-xs uppercase tracking-wide text-muted-foreground">
            唯讀
          </span>
        ) : actionsMenu ? null : (
          <div className="flex shrink-0 items-center gap-1">
            {onReturnToBacklog && (
              <HoldButton
                className={cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'h-6 shrink-0 px-2 text-xs')}
                onConfirm={() => void returnToBacklog()}
                disabled={!cwd || isReturningToBacklog || isLaunchingAgent || isContinuing}
                title="按住以退回待辦：停止 Agent，捨棄這張卡在本地的 commit、未 commit 變更與 artifacts（遠端分支不動，無法復原）。之後按「開始」才會重新啟動 Agent"
              >
                <Undo2 className={cn('size-3', isReturningToBacklog && 'animate-pulse')} />
                {isReturningToBacklog ? '退回中…' : '按住退回待辦'}
              </HoldButton>
            )}
            {onLaunchAgent && (
              <Button
                variant="ghost"
                size="sm"
                className="h-6 shrink-0 px-2 text-xs"
                onClick={() => void launchAgentOnly()}
                disabled={!cwd || isLaunchingAgent || isReturningToBacklog || isContinuing}
                title="只帶入 Agent 設定，不傳入任務內容"
              >
                <Bot className={cn('size-3', isLaunchingAgent && 'animate-pulse')} />
                {isLaunchingAgent ? '啟動中…' : '啟動 Agent'}
              </Button>
            )}
            {onContinueSession && (
              <HoldButton
                className={cn(buttonVariants({ variant: 'ghost', size: 'icon' }), 'size-6')}
                fillClassName="bg-primary/25"
                onConfirm={() => void continueSession()}
                disabled={!cwd || isContinuing || isLaunchingAgent || isReturningToBacklog}
                aria-label={isContinuing ? '接續中…' : '按住新 Session 接續'}
                title="按住以換新 session 接續：結束目前的 Agent，改開一個新的 session，只帶卡片內容、分支與 PR 狀態、todo 和上一個 session 的最後回覆，不帶整段對話。程式碼、分支與 artifacts 都不動，用量照常累計"
              >
                <RefreshCw className={cn('size-3', isContinuing && 'animate-spin')} />
              </HoldButton>
            )}
          </div>
        )}
        {toolbarEnd}
        {actionsMenu && !readOnly && (
          <div ref={menuRef} className="relative shrink-0">
            <IconButton
              aria-label="更多動作"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              title="更多動作"
              className="p-1.5"
              onClick={() => setMenuOpen((open) => !open)}
            >
              <MoreHorizontal className="size-4" />
            </IconButton>
            {menuOpen && (
              <div
                role="menu"
                aria-label="更多動作"
                className="absolute right-0 top-full z-30 mt-1 w-60 rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-lg"
              >
                {onContinueSession && (
                  <HoldButton
                    role="menuitem"
                    className={cn(MENU_ITEM, 'relative overflow-hidden hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50')}
                    fillClassName="bg-primary/25"
                    onConfirm={() => {
                      closeMenu()
                      void continueSession()
                    }}
                    disabled={!cwd || isContinuing || isLaunchingAgent || isReturningToBacklog}
                    title="按住以換新 session 接續：結束目前的 Agent，改開一個新的 session，只帶卡片內容、分支與 PR 狀態、todo 和上一個 session 的最後回覆，不帶整段對話。程式碼、分支與 artifacts 都不動，用量照常累計"
                  >
                    <RefreshCw className={cn('size-3.5 shrink-0', isContinuing && 'animate-spin')} />
                    {isContinuing ? '接續中…' : '按住新 session 接續'}
                  </HoldButton>
                )}
                {onLaunchAgent && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!cwd || isLaunchingAgent || isReturningToBacklog || isContinuing}
                    title="只帶入 Agent 設定，不傳入任務內容"
                    onClick={() => {
                      closeMenu()
                      void launchAgentOnly()
                    }}
                    className={cn(MENU_ITEM, 'hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50')}
                  >
                    <Bot className={cn('size-3.5 shrink-0', isLaunchingAgent && 'animate-pulse')} />
                    {isLaunchingAgent ? '啟動中…' : '啟動 Agent'}
                  </button>
                )}
                {actionsMenu.menuItems?.(closeMenu)}
                {onReturnToBacklog && (
                  <>
                    <div role="separator" className="my-1 h-px bg-border" />
                    <HoldButton
                      role="menuitem"
                      className={cn(MENU_ITEM, 'relative overflow-hidden text-warning hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50')}
                      onConfirm={() => {
                        closeMenu()
                        void returnToBacklog()
                      }}
                      disabled={!cwd || isReturningToBacklog || isLaunchingAgent || isContinuing}
                      title="按住以退回待辦：停止 Agent，捨棄這張卡在本地的 commit、未 commit 變更與 artifacts（遠端分支不動，無法復原）。之後按「開始」才會重新啟動 Agent"
                    >
                      <Undo2 className={cn('size-3.5 shrink-0', isReturningToBacklog && 'animate-pulse')} />
                      {isReturningToBacklog ? '退回中…' : '按住退回待辦'}
                    </HoldButton>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      {belowToolbar}
      <div className="relative min-h-0 w-full flex-1 overflow-hidden bg-background p-1">
        {/* Keep visual padding outside the element FitAddon measures. Padding
            on this inner host overcounts columns; padding on `.xterm` exposes
            its black viewport along the right and bottom edges. */}
        <div ref={containerRef} className="h-full w-full overflow-hidden" />
        {scrollState && scrollState.history > 0 && (
          <TerminalScrollbar state={scrollState} onScrollTo={scrollSessionTo} />
        )}
        {(isViewScrolledBack || isSessionScrolledBack) && (
          <Button
            variant="secondary"
            size="sm"
            className="absolute bottom-3 right-5 h-7 px-2 text-xs shadow-md"
            onClick={() => void scrollToLatest()}
          >
            <ArrowDown className="size-3" />
            回到最新
          </Button>
        )}
        {overlay}
      </div>
      {previewPath !== null && <TerminalFilePreview key={previewPath} sessionKey={sessionKey} path={previewPath} onClose={() => setPreviewPath(null)} />}
    </div>
  )
}
