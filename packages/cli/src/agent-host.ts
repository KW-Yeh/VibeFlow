/* The Agent Server inside this host: the only place that knows both it and core. */
import path from 'node:path'
import { claudeExecutor, rulePath } from '../../agent-server/src/executors/claude'
import { codexExecutor } from '../../agent-server/src/executors/codex'
import { endRun, startedAt } from '../../agent-server/src/processes'
import { createAgentServer, type AgentServer } from '../../agent-server/src/server'
import { boardCliLaunchInfo } from '../../core/src/board-cli'
import { execEnv } from '../../core/src/env'
import type { EventBus } from '../../core/src/events'
import { createKeepAwake } from '../../core/src/keep-awake'
import { createEntry, libraryLaunchInfo, libraryRoot } from '../../core/src/library'
import { probeAgent } from '../../core/src/quota-probe'
import { assigningMethod } from '../../core/src/roles'
import type { AgentsPort } from '../../core/src/remote/gateway'
import type { Core, CoreHandlers } from '../../core/src/service'
import { getSettings } from '../../core/src/store'
import { createAgentPhone } from './agent-phone'

const TICK_MS = 5_000

export interface AgentHost {
  handlers: CoreHandlers
  phone: AgentsPort | undefined
  hook(id: string, secret: string, body: string): { status: number; text: string }
  start(): void
  stop(): Promise<void>
}

export async function createAgentHost({ core, bus, userDataDir }: { core: Core; bus: EventBus; userDataDir: string }): Promise<AgentHost> {
  const board = await boardCliLaunchInfo()
  const root = await libraryRoot()
  const keepAwake = createKeepAwake()
  let server: AgentServer
  try {
    server = createAgentServer({
      dir: path.join(userDataDir, 'agent-server'),
      now: () => Date.now(),
      emit: (channel, payload) => bus.emit(channel, payload),
      executors: { claude: claudeExecutor, codex: codexExecutor },
      autoMode: () => getSettings().autoMode === true,
      env: () => ({ ...(execEnv() as Record<string, string>), VIBEFLOW_STORE_DIR: board.storeDir }),
      library: () => libraryLaunchInfo(),
      cli: board.cliPath
        ? { node: process.execPath, args: [...(board.loaderPath ? ['--experimental-strip-types', '--no-warnings', '--import', board.loaderPath] : []), board.cliPath] }
        : null,
      startedAt,
      endRun,
      probe: probeAgent,
      factory: core.factory,
      terminal: {
        ...core.terminals,
        open: (key, agent, sessionId, cwd, dirs, ended) => core.terminals.open(key, {
          agent: 'claude', cwd, sessionId, resume: true, prompt: '', systemPrompt: '', readDirs: [...dirs.read, ...dirs.write],
          ...(agent.model ? { model: agent.model } : {}), ...(agent.effort ? { effort: agent.effort } : {}),
          allowedTools: ['Edit(./MEMORY.md)', 'Write(./MEMORY.md)', ...dirs.write.flatMap((d) => [`Edit(${rulePath(d)}/**)`, `Write(${rulePath(d)}/**)`])],
        }, ended),
      },
      habitat: { storeDir: userDataDir, endSession: (key) => core.terminals.close(key) },
      assigning: () => assigningMethod(),
      keepAwake: (on) => keepAwake.set(on),
      saveSkill: (name, description, body) => void createEntry(root, 'skill', name, `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n\n${body}\n`, description),
    })
  } catch (err) {
    // The rest of VibeFlow does not depend on it, so a state it cannot read must not keep the host from starting.
    const message = `Agent Server 沒有啟動：${(err as Error).message}`
    console.error('[agent-server]', message)
    return { handlers: { 'agentServer:state': () => { throw new Error(message) } }, phone: undefined, hook: () => ({ status: 503, text: message }), start() {}, async stop() {} }
  }
  let clock: ReturnType<typeof setInterval> | null = null
  return {
    handlers: server.handlers as CoreHandlers,
    phone: createAgentPhone(server.handlers as CoreHandlers, path.join(userDataDir, 'agent-server')),
    hook: server.hook,
    start() {
      void server.start().catch((err: Error) => console.error('[agent-server]', err)).finally(() => {
        clock ??= setInterval(() => server.tick(), TICK_MS)
        clock.unref()
      })
    },
    async stop() {
      if (clock) clearInterval(clock)
      await server.stop()
    },
  }
}
