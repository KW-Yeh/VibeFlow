/* Codex without a screen: `codex app-server`, JSON-RPC over stdio. */
import type { Executor, PermissionAsk, TurnEvent, TurnOptions, TurnResult } from './types'
import { openLines, type Lines } from './lines'

type Json = Record<string, unknown>
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {})
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const input = (text: string) => [{ type: 'text', text, text_elements: [] }]

const LIMITS = new Set(['usageLimitExceeded', 'rateLimitExceeded'])

export function threadParams(o: TurnOptions): Json {
  return {
    cwd: o.cwd,
    sandbox: o.readOnly ? 'read-only' : 'workspace-write',
    approvalPolicy: o.readOnly || o.autoMode ? 'never' : 'on-request',
    developerInstructions: o.systemPrompt,
    ...(o.model ? { model: o.model } : {}),
    // Its commands may run with another launch's environment, so what they need is set here too.
    config: { shell_environment_policy: { set: Object.fromEntries(Object.entries(o.env).filter(([k]) => k.startsWith('VIBEFLOW_') || k === 'PATH')) } },
  }
}

export function turnParams(o: TurnOptions, threadId: string): Json {
  return {
    threadId,
    input: input(o.prompt),
    sandboxPolicy: o.readOnly
      ? { type: 'readOnly', networkAccess: false }
      // The network is what `vf-agent` reaches the server through. A file can only be let in by its folder.
      : { type: 'workspaceWrite', writableRoots: [...new Set([...o.writeDirs, ...o.writeFiles.map((f) => f.replace(/[\\/][^\\/]+$/, ''))])], networkAccess: true, excludeTmpdirEnvVar: false, excludeSlashTmp: false },
    ...(o.effort && o.effort !== 'auto' ? { effort: o.effort } : {}),
    ...(o.schema ? { outputSchema: o.schema } : {}),
  }
}

/** Reads notifications and requests into turn events. */
export function readCodex(on: (event: TurnEvent) => void, done: (result: TurnResult) => void, structured: boolean) {
  const steered = new Map<string, string>()
  const asked = new Map<string, unknown>()
  const changes = new Map<string, string>()
  let said = ''
  let resetsAt: number | undefined
  const usage = { input: 0, output: 0 }

  return {
    asked,
    steer: (id: string, text: string) => void steered.set(id, text),
    unread: () => steered.size > 0,
    message(m: Json): boolean {
      const p = obj(m.params)
      const item = obj(p.item)
      switch (m.method) {
        case 'item/agentMessage/delta':
          on({ type: 'delta', text: str(p.delta) })
          return true
        case 'item/started':
          if (item.type === 'commandExecution') on({ type: 'tool', name: 'Shell', text: str(item.command) })
          if (item.type === 'mcpToolCall') on({ type: 'tool', name: str(item.tool) || 'MCP', text: JSON.stringify(item.arguments ?? {}) })
          if (item.type === 'fileChange') {
            const text = (Array.isArray(item.changes) ? item.changes.map(obj) : []).map((c) => `${str(c.path)}\n${str(c.diff)}`).join('\n')
            changes.set(str(item.id), text)
            on({ type: 'tool', name: 'Edit', text })
          }
          if (item.type === 'userMessage') {
            const text = (Array.isArray(item.content) ? item.content.map((c) => str(obj(c).text)) : []).join('')
            for (const [id, given] of steered) {
              if (item.clientId !== id && text !== given) continue
              steered.delete(id)
              on({ type: 'steered', id })
              break
            }
          }
          return true
        case 'item/completed':
          if (item.type === 'agentMessage' && str(item.text).trim()) {
            said = str(item.text)
            on({ type: 'said', text: said })
          }
          if (item.type === 'commandExecution') on({ type: 'tool-result', text: str(item.aggregatedOutput), failed: item.status === 'failed' || item.status === 'declined' || num(item.exitCode) !== 0 })
          return true
        case 'thread/tokenUsage/updated': {
          const last = obj(obj(p.tokenUsage).last)
          usage.input += num(last.inputTokens)
          usage.output += num(last.outputTokens)
          return true
        }
        case 'account/rateLimits/updated': {
          const limits = obj(p.rateLimits)
          for (const w of [obj(limits.primary), obj(limits.secondary)]) if (num(w.usedPercent) >= 100 && num(w.resetsAt)) resetsAt = Math.max(resetsAt ?? 0, num(w.resetsAt) * 1000)
          return true
        }
        case 'item/commandExecution/requestApproval':
        case 'item/fileChange/requestApproval': {
          const id = String(m.id)
          asked.set(id, m.id)
          const command = str(p.command)
          const text = command || changes.get(str(p.itemId)) || str(p.reason) || '修改檔案'
          const ask: PermissionAsk = { id, tool: command ? 'Shell' : 'Edit', text: p.reason && command ? `${text}\n\n原因：${str(p.reason)}` : text, ...(command ? { command } : {}) }
          on({ type: 'permission', ask })
          return true
        }
        case 'serverRequest/resolved':
          if (asked.delete(String(p.requestId))) on({ type: 'permission-gone', id: String(p.requestId) })
          return true
        case 'turn/completed': {
          const turn = obj(p.turn)
          const error = obj(turn.error)
          if (turn.status === 'interrupted') done({ outcome: 'interrupted', text: said, usage })
          else if (turn.status === 'failed') {
            if (typeof error.codexErrorInfo === 'string' && LIMITS.has(error.codexErrorInfo)) done({ outcome: 'quota', text: said, usage, ...(resetsAt ? { resetsAt } : {}) })
            else done({ outcome: 'error', text: said, usage, error: str(error.message) || 'Codex 執行失敗' })
          } else {
            let answer: unknown
            if (structured) {
              try {
                answer = JSON.parse(said)
              } catch {
                // Left out: whoever asked for it sees that there is none.
              }
            }
            done({ outcome: 'done', text: said, usage, ...(answer !== undefined ? { structured: answer } : {}) })
          }
          return true
        }
        default:
          return false
      }
    },
    failed: (error: string) => done({ outcome: 'error', text: said, usage, error, lostSession: /no rollout found|thread not found|not found.*thread/i.test(error) }),
  }
}

export const codexExecutor: Executor = {
  start(options, on) {
    const calls = new Map<number, { resolve(v: Json): void; reject(e: Error): void }>()
    let nextId = 1
    let over = false
    let threadId = ''
    let turnId = ''
    let interrupted = false
    let settle: (result: TurnResult) => void = () => {}
    const done = new Promise<TurnResult>((resolve) => { settle = resolve })
    const reader = readCodex(on, (result) => {
      if (over) return
      over = true
      lines.end()
      settle(interrupted ? { ...result, outcome: 'interrupted' } : result)
    }, Boolean(options.schema))

    const lines: Lines = openLines('codex', ['app-server', '--listen', 'stdio://'], {
      cwd: options.cwd,
      env: { ...options.env, ...(options.library ? { CODEX_HOME: options.library.codexHome } : {}) },
      onMessage(m) {
        if (m.method === undefined) {
          const call = calls.get(num(m.id))
          calls.delete(num(m.id))
          if (m.error) call?.reject(new Error(str(obj(m.error).message) || 'Codex 拒絕了要求'))
          else call?.resolve(obj(m.result))
          return
        }
        if (reader.message(m) || m.id === undefined) return
        // A question or a form: nobody is at a screen to answer it.
        lines.send({ id: m.id, error: { code: -32601, message: 'not available without a screen' } })
      },
      onExit(reason) {
        for (const call of calls.values()) call.reject(new Error(reason))
        reader.failed(reason)
      },
    })
    if (lines.pid !== undefined) on({ type: 'process', pid: lines.pid })
    const call = (method: string, params: Json) => new Promise<Json>((resolve, reject) => {
      const id = nextId++
      calls.set(id, { resolve, reject })
      lines.send({ id, method, params })
    })
    const started = (async () => {
      await call('initialize', { clientInfo: { name: 'vibeflow', title: null, version: '1' }, capabilities: null })
      lines.send({ method: 'initialized' })
      const params = threadParams(options)
      const thread = await call(options.sessionId ? 'thread/resume' : 'thread/start', options.sessionId ? { ...params, threadId: options.sessionId, excludeTurns: true } : params)
      threadId = str(obj(thread.thread).id)
      on({ type: 'session', id: threadId })
      turnId = str(obj((await call('turn/start', turnParams(options, threadId))).turn).id)
      if (interrupted) void call('turn/interrupt', { threadId, turnId }).catch(() => {})
    })()
    started.catch((err: Error) => reader.failed(err.message))
    return {
      done,
      async steer(id, text) {
        await started.catch(() => {})
        if (over) return false
        reader.steer(id, text)
        return call('turn/steer', { threadId, expectedTurnId: turnId, clientUserMessageId: id, input: input(text) }).then(() => true, () => false)
      },
      answer(id, decision) {
        if (over || !reader.asked.has(id)) return false
        const rpcId = reader.asked.get(id)
        reader.asked.delete(id)
        lines.send({ id: rpcId, result: { decision: decision === 'deny' ? 'decline' : 'accept' } })
        return true
      },
      interrupt() {
        if (over) return
        interrupted = true
        // Its commands go on by themselves (plan.md, 第 0 段): whoever interrupts ends the run's processes too.
        if (turnId) void call('turn/interrupt', { threadId, turnId }).catch(() => {})
      },
    }
  },
}
