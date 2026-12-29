import { useEffect, useRef, useState } from 'react'

import type { AgentServerClient } from '../../packages/agent-server/src/client'
import type { ServerSnapshot, ThreadEvent } from '../../packages/agent-server/src/types'
import { errorText } from '@/lib/use-canvas'
import { usePushed } from '@/lib/use-habitat'
import { CONNECTION_EVENT } from '@/lib/web-bridge'

/** The Agent Server; null without a bridge. */
export const agentsApi = (): AgentServerClient | null => (typeof window === 'undefined' ? null : window.vibeflowAgents ?? null)

/** The API, or the reason there is none, for calls whose failure is shown. */
export function agentServer(): AgentServerClient {
  const api = agentsApi()
  if (!api) throw new Error('未連線到 VibeFlow core')
  return api
}

/** Its agents, conversations and goals, kept current from its pushes; null until loaded. */
export const useAgentServer = (): { state: ServerSnapshot | null; error: string | null } => usePushed(agentsApi)

/** A thread's record, going on as it happens, and what is being written right now by each agent. */
export function useThread(threadId: string): { events: ThreadEvent[] | null; typing: Record<string, string>; error: string | null } {
  const [read, setRead] = useState<{ id: string; events: ThreadEvent[] } | null>(null)
  const [typing, setTyping] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const runs = useRef(new Map<string, string>())
  useEffect(() => {
    const api = agentsApi()
    if (!api) return
    setTyping({})
    setError(null)
    runs.current.clear()
    const follow = api.follow(threadId, 0, (fresh) => {
      setRead((prev) => ({ id: threadId, events: [...(prev?.id === threadId ? prev.events : []), ...fresh] }))
      setError(null)
      for (const e of fresh) {
        if (e.type === 'run-started') runs.current.set(e.runId, e.agentId)
        // The whole text has arrived, or never will.
        const who = e.type === 'said' || e.type === 'run-ended' ? runs.current.get(e.runId) : undefined
        if (who) setTyping(({ [who]: _over, ...rest }) => rest)
      }
    }, (err) => setError(errorText(err)))
    // An empty thread sends nothing: it is read once it has answered.
    void api.events(threadId, undefined, 1).then((r) => { if (!r.last) setRead((prev) => (prev?.id === threadId ? prev : { id: threadId, events: [] })) }, () => undefined)
    const off = api.onDelta((d) => {
      if (d.threadId === threadId) setTyping((prev) => ({ ...prev, [d.agentId]: ((prev[d.agentId] ?? '') + d.text).slice(-4000) }))
    })
    const onConnection = (e: Event) => { if ((e as CustomEvent<{ connected: boolean }>).detail.connected) follow.resync() }
    window.addEventListener(CONNECTION_EVENT, onConnection)
    return () => {
      follow.stop()
      off()
      window.removeEventListener(CONNECTION_EVENT, onConnection)
    }
  }, [threadId])
  return { events: read?.id === threadId ? read.events : null, typing, error }
}
