/*
 * Rooms where the habitat's agents talk (docs/features/agent-habitat, stories/8-rooms.md).
 * A person's message opens a discussion of a few rounds: everyone due in a round is
 * handed what it has not heard, its reply is posted, and once nobody holds the round
 * the next one goes to whoever has something new to hear. An agent has one
 * conversation, so it takes one turn at a time, whichever room it is for.
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { directRoomId, HABITAT_LIMITS, LOBBY, ROOM_LOG, type HabitatRoomEntry, type RoomFile as SharedFile, type RoomMessage } from './habitat'
import { agentSystemPrompt, directPrompt, isPass, isRoomPrompt, mentionedIn, roomPrompt } from './habitat-prompts'
import { isHabitatId, mutateHabitat, readHabitat, removeFolder, roomPath, sharedDir, writeWhole } from './habitat-store'
import type { Activity, TaskProgress } from './progress'

/** Kept of a room; older messages go. */
const KEEP = 300
/** Told to an agent that starts without a conversation, so it knows what is being discussed. */
const CONTEXT = 20
/** A round goes on without who takes longer; what it says is still posted. */
const HOLD_MS = 5 * 60_000
const RETRY_MS = 5_000
/** Idle this long without having read what it was handed: it never will. */
const LOST_MS = 60_000
/** It cannot read right now, but will once its person or it is done. */
const NOT_NOW = new Set(['NOT_READY', 'TIMEOUT', 'TARGET_BLOCKED'])

export interface RoomDeps {
  now(): number
  enabled(): boolean
  /** ready = asleep or at its prompt; busy = will be; blocked = its person or a limit has to let it go on. */
  state(agentId: string): 'ready' | 'busy' | 'blocked'
  /** Wakes it with the text or hands it over; `fresh` = it starts without the conversation it had. */
  tell(agentId: string, said: (fresh: boolean) => string): Promise<void>
  /** Its latest reading, with `activity` never from an earlier session; `again` looks at its files first. */
  reading(agentId: string, again?: boolean): (Omit<TaskProgress, 'activity'> & { activity: Activity | null }) | null
  later(ms: number, job: () => void): void
  /** Between a turn that looks over and taking its last words: they are written a moment after. */
  settleMs: number
  changed(): void
}

interface Kept {
  messages: RoomMessage[]
  next: number
  /** Up to which message each agent was told. */
  heard: Record<string, number>
  /** A discussion was under way when this was written. */
  open: boolean
}

interface Talk {
  round: number
  rounds: number
  since: number
  active: boolean
  /** Something came of it since the person spoke. */
  answered: boolean
  /** Still to be handed what they have not heard. */
  due: Set<string>
  /** Stopped or failed: left alone until a person speaks again. */
  out: Set<string>
}

interface Turn {
  roomId: string
  mark: string
  /** When it had the message; absent = on its way. */
  handedAt?: number
  /** The last message in it, and whether the agent has read it: it may answer before the handing over is confirmed. */
  upTo: number
  begun: boolean
  settling: boolean
  reply?: string
}

function fail(code: string, message: string): never {
  throw Object.assign(new Error(message), { code })
}

export function createRooms(deps: RoomDeps) {
  const files = new Map<string, Kept>()
  const talks = new Map<string, Talk>()
  const turns = new Map<string, Turn>()
  /** Named by the person and not answered yet, by room and agent: the message that last named it. */
  const mentions = new Map<string, Map<string, number>>()
  /** Codex sessions a room started, by agent: how their first prompt begins. */
  const openings = new Map<string, { text: string; direct: boolean }>()

  // One whose id was put into the file by hand has no folder, so no room of its own either.
  const agents = () => readHabitat().agents.filter((a) => isHabitatId(a.id))
  const nameOf = (id: string) => agents().find((a) => a.id === id)?.name ?? ''

  /** Null when there is no such room. */
  function find(id: unknown): Pick<HabitatRoomEntry, 'id' | 'name' | 'kind' | 'members'> | null {
    if (id === LOBBY) return { id: LOBBY, kind: 'lobby', name: '全體聊天室', members: agents().map((a) => a.id) }
    const alone = agents().find((a) => directRoomId(a.id) === id)
    if (alone) return { id: directRoomId(alone.id), kind: 'direct', name: alone.name, members: [alone.id] }
    const own = readHabitat().rooms.find((r) => r.id === id)
    return own ? { id: own.id, kind: 'group', name: own.name, members: own.members.filter((m) => agents().some((a) => a.id === m)) } : null
  }

  const need = (id: unknown) => find(id) ?? fail('UNKNOWN_ROOM', '找不到這個聊天室')
  const needOwn = (id: unknown) => {
    const room = need(id)
    return room.kind === 'group' ? room : fail('FIXED_ROOM', '只有自己建立的聊天室可以修改或刪除')
  }

  // ---------------------------------------------------------------- what was said

  function fileOf(id: string): Kept {
    const known = files.get(id)
    if (known) return known
    let file: Kept = { messages: [], next: 1, heard: {}, open: false }
    let source: string | null = null
    try {
      source = fs.readFileSync(roomPath(id), 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    }
    if (source !== null) {
      try {
        const kept = JSON.parse(source) as Kept
        if (!Array.isArray(kept.messages) || typeof kept.next !== 'number') throw new Error('not a room')
        file = { messages: kept.messages, next: kept.next, heard: { ...kept.heard }, open: kept.open === true }
      } catch (err) {
        console.error('[habitat]', err)
        // The next message would write over it.
        fs.copyFileSync(roomPath(id), `${roomPath(id)}.broken`)
      }
    }
    files.set(id, file)
    // Who was answering is only known to the host that asked.
    if (file.open) {
      file.open = false
      add(id, { from: 'note', text: 'VibeFlow 重新啟動，討論中斷了。再說一次話就會繼續。' })
    }
    return file
  }

  const keep = (id: string) => writeWhole(roomPath(id), JSON.stringify(files.get(id)))

  function add(id: string, message: Omit<RoomMessage, 'seq' | 'at'>): void {
    const file = fileOf(id)
    file.messages = [...file.messages, { seq: file.next, at: deps.now(), ...message }].slice(-KEEP)
    file.next += 1
    keep(id)
    log(id)
    deps.changed()
  }

  /** Written whole and renamed into place, so it never goes through a link left where it was. */
  function log(id: string): void {
    const lines = fileOf(id).messages.map((m) => {
      const who = m.from === 'person' ? '使用者' : m.from === 'note' ? 'VibeFlow' : m.name
      return `## ${who}（${new Date(m.at).toISOString()}）\n\n${m.text}\n`
    })
    writeWhole(path.join(sharedDir(id), ROOM_LOG), `# ${find(id)?.name ?? ''}的對話記錄\n\n${lines.join('\n')}`)
  }

  /** What the others said since it was last told. */
  const unheard = (id: string, agentId: string) =>
    fileOf(id).messages.filter((m) => m.seq > (fileOf(id).heard[agentId] ?? 0) && m.from !== 'note' && m.agentId !== agentId)

  // ---------------------------------------------------------------- the discussion

  const inRoom = (agentId: string, roomId: string) => turns.get(agentId)?.roomId === roomId

  function leaveOut(roomId: string, agentId: string, why?: string): void {
    const talk = talks.get(roomId)
    talk?.due.delete(agentId)
    talk?.out.add(agentId)
    const room = find(roomId)
    // Without a reason its session ended, which is only worth telling about one that was named.
    const named = mentions.get(roomId)?.has(agentId)
    if (room && (why || named)) {
      if (talk) talk.answered = true
      const failed = why && `${room.kind === 'direct' ? '沒有收到' : '沒有加入討論'}：${why}`
      add(roomId, { from: 'note', text: `${nameOf(agentId)}${named ? `被點名了，但${failed || '沒回覆工作階段就結束了。'}` : failed}` })
    }
  }

  function advance(roomId: string): void {
    const talk = talks.get(roomId)
    const room = find(roomId)
    if (!talk?.active || !room) return
    const waits = room.members.some((id) => (talk.due.has(id) || inRoom(id, roomId)) && deps.state(id) !== 'blocked')
    if (waits && deps.now() - talk.since < HOLD_MS) return
    const next = room.members.filter((id) => !talk.out.has(id) && !talk.due.has(id) && !inRoom(id, roomId) && unheard(roomId, id).length)
    if (talk.round >= talk.rounds || !next.length || !deps.enabled()) {
      // Whoever is late can still answer.
      const over = !room.members.some((id) => talk.due.has(id) || inRoom(id, roomId))
      talk.active = false
      fileOf(roomId).open = false
      for (const id of room.members) {
        if (!mentions.get(roomId)?.has(id) || talk.out.has(id)) continue
        talk.answered = true
        add(roomId, { from: 'note', text: `${nameOf(id)}被點名了，還沒回覆。` })
      }
      if (over && !talk.answered) add(roomId, { from: 'note', text: room.kind === 'direct' ? `${room.name}這次沒有回應。` : '這次沒有人回應。' })
      else keep(roomId)
      return deps.changed()
    }
    talk.round += 1
    begin(roomId, talk, next)
  }

  function begin(roomId: string, talk: Talk, who: readonly string[]): void {
    talk.since = deps.now()
    for (const id of who) talk.due.add(id)
    deps.later(HOLD_MS + 100, () => advance(roomId))
    for (const id of who) pump(id)
    deps.changed()
  }

  /** Give it its next turn, if one is due and it can take it. */
  function pump(agentId: string): void {
    if (turns.has(agentId) || deps.state(agentId) !== 'ready') return
    const roomId = [...talks].find(([, talk]) => talk.due.has(agentId))?.[0]
    const agent = agents().find((a) => a.id === agentId)
    if (!roomId || !agent) return
    const talk = talks.get(roomId)!
    talk.due.delete(agentId)
    const room = find(roomId)
    // Switched off, no longer a member, or it heard everything on its last turn.
    if (!deps.enabled() || !room?.members.includes(agentId) || !unheard(roomId, agentId).length) return advance(roomId)
    const turn: Turn = { roomId, mark: randomUUID().slice(0, 8), upTo: 0, begun: false, settling: false }
    turns.set(agentId, turn)
    const say = (fresh: boolean): string => {
      const { messages, next } = fileOf(roomId)
      turn.upTo = next - 1
      if (fresh && agent.agentCli === 'codex') openings.set(agentId, { text: agentSystemPrompt(agent, '').slice(0, 80), direct: room.kind === 'direct' })
      if (room.kind === 'direct') {
        const now = unheard(roomId, agentId)
        const before = fresh ? messages.filter((m) => m.from !== 'note' && !now.includes(m)).slice(-CONTEXT) : []
        return directPrompt({ mark: turn.mark, messages: now, before })
      }
      const members = agents().filter((a) => room.members.includes(a.id))
      return roomPrompt({
        mark: turn.mark, room: room.name, shared: sharedDir(roomId), self: agent, members, round: talk.round, rounds: talk.rounds,
        mustReply: mentions.get(roomId)?.has(agentId),
        messages: fresh ? messages.filter((m) => m.from !== 'note').slice(-CONTEXT) : unheard(roomId, agentId),
      })
    }
    void deps.tell(agentId, say).then(() => {
      if (turns.get(agentId) !== turn) return
      turn.handedAt = deps.now()
      deps.later(LOST_MS + 100, () => heard(agentId))
      heard(agentId)
    }, (err: Error & { code?: string }) => {
      if (turns.get(agentId) !== turn) return
      turns.delete(agentId)
      const now = talks.get(roomId)
      if (NOT_NOW.has(err.code ?? '')) {
        now?.due.add(agentId)
        deps.later(RETRY_MS, () => pump(agentId))
      // NOT_ALLOWED: its session ended while this waited to be typed.
      } else leaveOut(roomId, agentId, err.code === 'NOT_ALLOWED' ? undefined : err.message)
      advance(roomId)
      deps.changed()
    }).catch((err: unknown) => console.error('[habitat]', err))
  }

  function finish(agentId: string, turn: Turn): void {
    if (turns.get(agentId) !== turn) return
    turns.delete(agentId)
    const talk = talks.get(turn.roomId)
    const room = find(turn.roomId)
    if (turn.reply && room?.members.includes(agentId)) {
      const passed = room.kind !== 'direct' && isPass(turn.reply)
      const asked = mentions.get(turn.roomId)?.get(agentId)
      // One begun before it was named does not answer that.
      const answers = asked !== undefined && turn.upTo >= asked
      if (answers) mentions.get(turn.roomId)!.delete(agentId)
      if (talk && (!passed || answers)) talk.answered = true
      if (!passed) add(turn.roomId, { from: 'agent', agentId, name: nameOf(agentId), text: turn.reply })
      else if (answers) add(turn.roomId, { from: 'note', text: `${nameOf(agentId)}被點名了，但回了略過。` })
    }
    advance(turn.roomId)
    pump(agentId)
    deps.changed()
  }

  /** Something about the agent changed: its turn may be over, or it may be free for one. */
  function heard(agentId: string): void {
    const turn = turns.get(agentId)
    if (turn) follow(agentId, turn)
    else pump(agentId)
    for (const [roomId, talk] of talks) if (talk.active) advance(roomId)
  }

  /** Codex folds what it is into its first prompt, so the mark is too far in to be read back. */
  const opened = (agentId: string, prompt = '') => openings.has(agentId) && prompt.startsWith(openings.get(agentId)!.text)

  function follow(agentId: string, turn: Turn): void {
    const p = deps.reading(agentId)
    if (!p?.activity) return
    if (p.lastPrompt?.includes(`-${turn.mark} `) || opened(agentId, p.lastPrompt)) {
      if (!turn.begun && find(turn.roomId)) {
        fileOf(turn.roomId).heard[agentId] = turn.upTo
        keep(turn.roomId)
      }
      turn.begun = true
      turn.reply = p.replied ? p.lastReply : undefined
    } else if (turn.begun) {
      // Told something else since: what it had said by then was its answer.
      return finish(agentId, turn)
    }
    if (p.activity.waitingFor === 'quota') {
      leaveOut(turn.roomId, agentId, '用量額度已滿')
      return finish(agentId, turn)
    }
    if (p.activity.state !== 'waiting' || p.activity.waitingFor !== 'input' || turn.settling) return
    if (!turn.begun) {
      if (turn.handedAt === undefined || deps.now() - turn.handedAt < LOST_MS) return
      leaveOut(turn.roomId, agentId, '它沒有收到訊息，請打開它的終端機看看')
      return finish(agentId, turn)
    }
    turn.settling = true
    deps.later(deps.settleMs, () => {
      deps.reading(agentId, true)
      turn.settling = false
      const now = deps.reading(agentId)
      if (turns.get(agentId) !== turn || !now) return
      if (now.replied) turn.reply = now.lastPrompt === p.lastPrompt ? now.lastReply : turn.reply
      if (now.activity?.state === 'waiting' && now.activity.waitingFor === 'input') finish(agentId, turn)
      else follow(agentId, turn)
    })
  }

  // ---------------------------------------------------------------- the shared folder

  /** One name, never a way to another folder. */
  function fileName(value: unknown): string {
    const name = typeof value === 'string' ? value.trim() : ''
    if (!name || name.length > 200 || name.startsWith('.') || /[/\\:*?"<>|\x00-\x1f]/.test(name)) fail('INVALID_REQUEST', '檔名不能使用')
    return name
  }

  /** A file that is there; a link an agent left is not one. */
  function shared(id: unknown, name: unknown): { file: string; stat: fs.Stats } {
    const dir = sharedDir(need(id).id)
    // Agents name theirs as they like, so it is looked up instead of checked.
    if (typeof name !== 'string' || !fs.existsSync(dir) || !fs.readdirSync(dir).includes(name)) fail('NO_FILE', '找不到這個檔案')
    const file = path.join(dir, name as string)
    const stat = fs.lstatSync(file, { throwIfNoEntry: false })
    return stat?.isFile() ? { file, stat } : fail('NO_FILE', '找不到這個檔案')
  }

  function drop(id: string): void {
    talks.delete(id)
    mentions.delete(id)
    files.delete(id)
    removeFolder(roomPath(id))
    removeFolder(sharedDir(id))
  }

  // ---------------------------------------------------------------- handlers

  return {
    heard,

    /** Whether the agent was last told something in a room with others. */
    spokenTo: (agentId: string, prompt: string | undefined): boolean => isRoomPrompt(prompt) || (opened(agentId, prompt) && !openings.get(agentId)!.direct),

    /** Its session ended: with it whatever it was about to say, and it is not woken again for this discussion. */
    gone(agentId: string): void {
      const turn = turns.get(agentId)
      openings.delete(agentId)
      // On its way to being woken: whoever wakes it tells how that went.
      if (turn && turn.handedAt === undefined) return
      turns.delete(agentId)
      for (const [roomId, talk] of talks) {
        if (turn?.roomId !== roomId && !talk.due.has(agentId)) continue
        leaveOut(roomId, agentId)
        advance(roomId)
      }
    },

    /** On the host's clock, for what no event told about. */
    tick(): void {
      for (const id of new Set([...turns.keys(), ...[...talks.values()].flatMap((t) => [...t.due])])) heard(id)
    },

    entries(): HabitatRoomEntry[] {
      return [LOBBY, ...readHabitat().rooms.map((r) => r.id), ...agents().map((a) => directRoomId(a.id))].map((id) => {
        const { name, kind, members } = find(id)!
        const { next } = fileOf(id)
        const talk = talks.get(id)
        return {
          id, name, kind, members, revision: next - 1,
          talking: members.filter((m) => talk?.due.has(m) || inRoom(m, id)),
          ...(talk?.active ? { talk: { round: talk.round, rounds: talk.rounds } } : {}),
        }
      })
    },

    read: (id: unknown): RoomMessage[] => fileOf(need(id).id).messages,

    post(id: unknown, text: string, rounds: number): void {
      const room = need(id)
      if (!room.members.length) fail('EMPTY_ROOM', '這個聊天室裡還沒有 agent')
      const talk: Talk = { round: 1, rounds: room.kind === 'direct' ? 1 : rounds, since: deps.now(), active: true, answered: false, due: new Set(), out: new Set() }
      fileOf(room.id).open = true
      if (room.kind !== 'direct') {
        const waiting = mentions.get(room.id) ?? new Map<string, number>()
        for (const a of mentionedIn(text, agents().filter((a) => room.members.includes(a.id)))) waiting.set(a.id, fileOf(room.id).next)
        mentions.set(room.id, waiting)
      }
      add(room.id, { from: 'person', text })
      talks.set(room.id, talk)
      begin(room.id, talk, room.members)
    },

    stop(id: unknown): void {
      const room = need(id)
      const talk = talks.get(room.id)
      if (!talk) return
      mentions.delete(room.id)
      talk.active = false
      talk.due.clear()
      fileOf(room.id).open = false
      keep(room.id)
      deps.changed()
    },

    save(id: unknown, name: string, members: string[]): { id: string } {
      if (id !== undefined) {
        const room = needOwn(id)
        mutateHabitat((s) => ({ rooms: s.rooms.map((r) => (r.id === room.id ? { ...r, name, members } : r)) }))
        const talk = talks.get(room.id)
        for (const due of talk?.due ?? []) if (!members.includes(due)) talk!.due.delete(due)
        for (const named of mentions.get(room.id)?.keys() ?? []) if (!members.includes(named)) mentions.get(room.id)!.delete(named)
        advance(room.id)
        deps.changed()
        return { id: room.id }
      }
      const made = randomUUID().slice(0, 8)
      mutateHabitat((s) => ({ rooms: [...s.rooms, { id: made, name, members, createdAt: deps.now() }] }))
      deps.changed()
      return { id: made }
    },

    remove(id: unknown): void {
      const room = needOwn(id)
      mutateHabitat((s) => ({ rooms: s.rooms.filter((r) => r.id !== room.id) }))
      drop(room.id)
      deps.changed()
    },

    files(id: unknown): { dir: string; files: SharedFile[] } {
      const dir = sharedDir(need(id).id)
      const names = fs.existsSync(dir) ? fs.readdirSync(dir) : []
      const found = names.flatMap((name): SharedFile[] => {
        const stat = name.startsWith('.') || name.endsWith('.tmp') ? undefined : fs.lstatSync(path.join(dir, name), { throwIfNoEntry: false })
        return stat?.isFile() ? [{ name, size: stat.size, modifiedAt: stat.mtimeMs }] : []
      })
      const order = (f: SharedFile) => (f.name === ROOM_LOG ? Infinity : f.modifiedAt)
      return { dir, files: found.sort((a, b) => order(b) - order(a)).slice(0, HABITAT_LIMITS.roomFiles) }
    },

    readFile(id: unknown, name: unknown): string {
      const { file, stat } = shared(id, name)
      if (stat.size > HABITAT_LIMITS.roomFile) fail('TOO_BIG', '檔案超過 10 MB，請直接從資料夾打開')
      return fs.readFileSync(file).toString('base64')
    },

    addFile(id: unknown, given: unknown, data: Buffer): { name: string } {
      const dir = sharedDir(need(id).id)
      const name = fileName(given)
      if (data.length > HABITAT_LIMITS.roomFile) fail('TOO_BIG', `「${name}」超過 10 MB`)
      const { name: stem, ext } = path.parse(name)
      let free = name
      for (let n = 2; fs.lstatSync(path.join(dir, free), { throwIfNoEntry: false }) || free.toLowerCase() === ROOM_LOG.toLowerCase(); n += 1) free = `${stem} (${n})${ext}`
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, free), data, { flag: 'wx' })
      return { name: free }
    },

    deleteFile(id: unknown, name: unknown): void {
      if (name === ROOM_LOG) fail('INVALID_REQUEST', '對話記錄不能刪除')
      fs.rmSync(shared(id, name).file)
    },

    /** A deleted agent: out of every room, where what it said stays, and its own is gone. */
    forget(agentId: string): void {
      turns.delete(agentId)
      drop(directRoomId(agentId))
      mutateHabitat((s) => ({ rooms: s.rooms.map((r) => (r.members.includes(agentId) ? { ...r, members: r.members.filter((m) => m !== agentId) } : r)) }))
      for (const [roomId, talk] of talks) {
        talk.due.delete(agentId)
        advance(roomId)
      }
    },
  }
}
