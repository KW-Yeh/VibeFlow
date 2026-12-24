import { DurableObject } from 'cloudflare:workers'
import { PAIR_CODE_TTL_MS } from '../../core/src/remote/relay-protocol'

/** One pairing code: which room it leads to, once, for ten minutes. */
export class Pairing extends DurableObject {
  async open(room: string): Promise<boolean> {
    if (await this.ctx.storage.get('room')) return false
    await this.ctx.storage.put('room', room)
    await this.ctx.storage.setAlarm(Date.now() + PAIR_CODE_TTL_MS)
    return true
  }

  async claim(): Promise<string | null> {
    const room = (await this.ctx.storage.get<string>('room')) ?? null
    await this.close()
    return room
  }

  async close(): Promise<void> {
    await this.ctx.storage.deleteAlarm()
    await this.ctx.storage.deleteAll()
  }

  async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll()
  }
}
