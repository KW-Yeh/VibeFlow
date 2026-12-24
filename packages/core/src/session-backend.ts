/**
 * How core runs a task's terminal. `PtyBackend` owns the process directly, so
 * the session ends with core. `TmuxBackend` runs it inside a tmux server that
 * outlives core, and core only attaches to watch it.
 *
 * Both push `pty:data` / `pty:exit` through the EventSink they were built
 * with. The payloads carry the `sessionKey`.
 */
export interface SessionStartOptions {
  cwd: string
  /** Run this in a login shell. Absent = an interactive login shell. */
  command?: string
  cols?: number
  rows?: number
  /** Drop output buffered from the previous session instead of replaying it. */
  fresh?: boolean
  /** Fires once when this session ends for any reason, unless a newer one replaced it. */
  onExit?: () => void
}

export interface StartResult {
  pid: number
  /** Previous session's buffered output, replayed by the renderer on remount. */
  scrollback: string | null
  /** True when an already-running session was re-attached instead of started. */
  attached?: boolean
}

export interface SessionBackend {
  readonly kind: 'pty' | 'tmux'
  /**
   * Start a session, replacing any running one for `key`. With no `command`
   * and no `fresh`, a running session is re-attached instead, never ended.
   */
  start(key: string, options: SessionStartOptions): Promise<StartResult>
  write(key: string, data: string): void
  /**
   * False when the session runs but core holds no client to write through (tmux
   * after a host restart, before anything re-attached): a write would be lost.
   */
  isAttached?(key: string): boolean
  /**
   * Whether someone types into the session through a client of their own (a
   * direct tmux attach), whose keys core never sees.
   */
  hasForeignClients?(key: string): Promise<boolean>
  resize(key: string, cols: number, rows: number): void
  /** End the session. */
  kill(key: string): Promise<void>
  isAlive(key: string): Promise<boolean>
  /**
   * Output buffered so far, for a frontend joining a running session without
   * restarting it. Null when the backend redraws on attach instead (tmux).
   */
  scrollback(key: string): string | null
  /** Drop retained output when a standalone terminal is permanently closed. */
  discardScrollback?(key: string): void
  /**
   * Whether the session's own history view is scrolled away from the live
   * output. Always false where the frontend's terminal holds the history (pty).
   */
  isScrolledBack(key: string): Promise<boolean>
  /** Return the session's history view to the live output. */
  scrollToBottom(key: string): Promise<void>
  /**
   * Where the session's own history view stands, for a scrollbar. Null where the
   * frontend's terminal holds the history (pty) or the session cannot be read.
   */
  scrollState(key: string): Promise<ScrollState | null>
  /** Put the session's history view `position` lines above the live output; 0 returns to it. */
  scrollTo(key: string, position: number): Promise<void>
  /**
   * What the session shows, for someone who only looks: nothing is attached or
   * resized. Null when it is not running.
   */
  screen(key: string): Promise<SessionScreen | null>
  /** Keys of the sessions currently running. */
  list(): Promise<string[]>
  /**
   * Core is shutting down. PtyBackend ends every session; TmuxBackend only
   * detaches, so agents keep running.
   */
  shutdown(): void
}

/** Terminal output that draws the screen in a `cols` × `rows` terminal. */
export interface SessionScreen {
  cols: number
  rows: number
  data: string
  /** Characters written since the session began; `data` ends there. Absent = `data` is the whole screen. */
  total?: number
}

/** `history` lines sit above the live screen of `rows`; `position` of them are scrolled past. */
export interface ScrollState {
  inMode: boolean
  history: number
  position: number
  rows: number
}

/** Session keys are task ids, `<taskId>:<tab>`, or `terminal_<uuid>`. Safe for tmux names and file names. */
export function safeSessionName(key: string): string {
  return key.replace(/[^A-Za-z0-9_-]/g, '_')
}
