import type { AgentServerClient } from '../packages/agent-server/src/client'
import type { VibeFlowApi } from '../packages/core/src/client'

declare global {
  interface Window {
    /** Absent until `installWebBridge` installs the WebSocket transport. */
    vibeflow: VibeFlowApi
    /** The Agent Server, over the same connection. */
    vibeflowAgents: AgentServerClient
  }
}
