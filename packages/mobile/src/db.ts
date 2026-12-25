/* The phone's own storage. Keys that cannot be exported can only be kept in IndexedDB. */
import type { KeyValue } from './drafts'

function once<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('vibeflow', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('kv')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      try {
        const tx = db.transaction('kv', mode)
        const request = run(tx.objectStore('kv'))
        tx.oncomplete = () => { db.close(); resolve(request.result as T) }
        tx.onabort = tx.onerror = () => { db.close(); reject(tx.error) }
      } catch (err) {
        db.close()
        reject(err)
      }
    }
  })
}

/** A connection per call: iOS drops the ones an app held while it was in the background. */
export const db: KeyValue = {
  get: (key) => once('readonly', (s) => s.get(key)),
  set: async (key, value) => { await once('readwrite', (s) => s.put(value, key)) },
  remove: async (key) => { await once('readwrite', (s) => s.delete(key)) },
}
