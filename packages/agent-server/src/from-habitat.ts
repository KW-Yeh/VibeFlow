/*
 * The agents that lived in the habitat before there was an Agent Server: read
 * from its files, which stay as they are, and taken over once
 * (docs/features/agent-server/plan.md, 棲地資料搬移).
 */
import fs from 'node:fs'
import path from 'node:path'
import { readText, type Paths } from './files'
import { NEW_MEMORY } from './memory'
import { isId, writeDurable, type Store } from './store'
import { directThreadId, LIMITS, LOBBY, ROOM_LOG, type Room, type ServerAgent } from './types'

interface OldAgent extends ServerAgent {
  sessionId?: string
}
interface OldMessage {
  at: number
  from: 'person' | 'agent' | 'note'
  agentId?: string
  name?: string
  text: string
}

const readJson = (file: string): unknown => {
  const text = readText(file)
  return text ? JSON.parse(text) : null
}

/** Plain files only, each compared after it is copied. */
function copyFolder(from: string, to: string): void {
  for (const name of fs.existsSync(from) ? fs.readdirSync(from) : []) {
    const source = path.join(from, name)
    // The log is written again from the messages; a link may lead anywhere.
    if (name === ROOM_LOG || !fs.lstatSync(source).isFile()) continue
    fs.mkdirSync(to, { recursive: true, mode: 0o700 })
    fs.copyFileSync(source, path.join(to, name))
    if (fs.statSync(path.join(to, name)).size !== fs.statSync(source).size) throw new Error(`${name} 沒有完整複製`)
  }
}

/**
 * Everything is read and copied before the one write that takes it over, so
 * a host that ends in between begins again. Answers whether there was anything.
 */
export async function moveHabitat({ store, paths, storeDir, endSession, now }: {
  store: Store
  paths: Paths
  /** Where `habitat-state.json` and `habitat/` are. */
  storeDir: string
  /** Ends a session of the old kind; its agent must not go on beside the new one. */
  endSession(key: string): Promise<void>
  now(): number
}): Promise<boolean> {
  if (store.state.habitatMoved) return false
  const old = readJson(path.join(storeDir, 'habitat-state.json')) as { agents?: OldAgent[]; rooms?: Room[] } | null
  const known = new Set(store.state.agents.map((a) => a.id))
  const agents = (old?.agents ?? []).filter((a) => isId(a.id) && !known.has(a.id))
  if (!agents.length && !old?.rooms?.length) return false
  const home = path.join(storeDir, 'habitat')
  for (const a of agents) await endSession(`habitat_a_${a.id}`)

  const members = new Set([...known, ...agents.map((a) => a.id)])
  const rooms = (old?.rooms ?? []).filter((r) => isId(r.id) && !store.state.rooms.some((x) => x.id === r.id)).map((r): Room => ({ id: r.id, name: r.name, members: r.members.filter((m) => members.has(m)), createdAt: r.createdAt }))
  const threads = [LOBBY, ...rooms.map((r) => r.id), ...agents.map((a) => directThreadId(a.id))].map((id) => {
    const kept = readJson(path.join(home, 'rooms', `${id}.json`)) as { messages?: OldMessage[] } | null
    copyFolder(path.join(home, 'shared', id), paths.shared(id))
    return { id, messages: Array.isArray(kept?.messages) ? kept.messages : [] }
  })
  const moved = agents.map((a): ServerAgent => ({
    id: a.id, name: a.name.slice(0, LIMITS.name), color: a.color, personality: a.personality, temperament: a.temperament, strengths: a.strengths, instructions: a.instructions,
    agentCli: a.agentCli, ...(a.model ? { model: a.model } : {}), ...(a.effort ? { effort: a.effort } : {}), ...(a.projectPath ? { projectPath: a.projectPath } : {}),
    createdAt: a.createdAt, updatedAt: a.updatedAt, dir: path.join(home, 'agents', a.id),
  }))
  for (const a of moved) if (!fs.existsSync(paths.memory(a))) writeDurable(paths.memory(a), NEW_MEMORY)

  store.commit((d) => {
    d.state.agents.push(...moved)
    d.state.rooms.push(...rooms)
    for (const { id, messages } of threads) {
      if (!messages.length) continue
      const thread = d.thread(id)
      let last = 0
      for (const m of messages) last = d.add(id, { type: 'message', from: m.from, text: m.text, ...(m.agentId ? { agentId: m.agentId } : {}), ...(m.name ? { name: m.name } : {}) }, m.at).seq
      // History now, whether an agent had been told all of it or not: nobody answers it any more.
      for (const agentId of members) thread.heard[agentId] = last
    }
    // It had one conversation for everything; that goes on in the talk with its person.
    for (const a of agents) if (a.agentCli === 'claude' && a.sessionId) d.thread(directThreadId(a.id)).sessions[a.id] = { cli: 'claude', id: a.sessionId }
    d.state.habitatMoved = now()
  })
  return true
}
