/* What was typed and not sent, one set per computer. Only typing changes it; nothing here sends. */

export interface KeyValue {
  get<T>(key: string): Promise<T | undefined>
  set(key: string, value: unknown): Promise<void>
  remove(key: string): Promise<void>
}

export type Drafts = Record<string, string>

export function createDraftSaver(kv: KeyValue, key: string, wait = 300) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let latest: Drafts | null = null
  const flush = async (): Promise<void> => {
    clearTimeout(timer)
    if (!latest) return
    const value = latest
    latest = null
    await kv.set(key, value)
  }
  return {
    save(drafts: Drafts): void {
      latest = drafts
      clearTimeout(timer)
      timer = setTimeout(() => void flush().catch(() => undefined), wait)
    },
    /** The app may be gone a moment after it is hidden. */
    flush,
    async clear(): Promise<void> {
      clearTimeout(timer)
      latest = null
      await kv.remove(key)
    },
  }
}

export function withDraft(drafts: Drafts, name: string, text: string): Drafts {
  if (text) return { ...drafts, [name]: text }
  const { [name]: _gone, ...rest } = drafts
  return rest
}
