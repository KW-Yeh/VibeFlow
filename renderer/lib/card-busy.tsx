import React, { createContext, useCallback, useContext, useState } from 'react'

export type CardBusy = 'deleting' | 'finishing'

export const CARD_BUSY_LABEL: Record<CardBusy, string> = {
  deleting: '刪除中',
  finishing: '收尾中',
}

export const CARD_BUSY_DETAIL: Record<CardBusy, string> = {
  deleting: '刪除中：停止終端、移除 worktree…',
  finishing: '收尾中：保存成果、移除 worktree、同步基底分支…',
}

type SetCardBusy = (taskIds: string[], busy: CardBusy | null) => void

const BusyContext = createContext<Readonly<Record<string, CardBusy>>>({})
const SetBusyContext = createContext<SetCardBusy>(() => {})

export function useCardBusyState() {
  const [busy, setBusy] = useState<Readonly<Record<string, CardBusy>>>({})
  const set = useCallback<SetCardBusy>((taskIds, kind) => {
    setBusy((prev) => {
      const next = { ...prev }
      for (const id of taskIds) {
        if (kind) next[id] = kind
        else delete next[id]
      }
      return next
    })
  }, [])
  return [busy, set] as const
}

export function CardBusyProvider({
  busy,
  setBusy,
  children,
}: {
  busy: Readonly<Record<string, CardBusy>>
  setBusy: SetCardBusy
  children: React.ReactNode
}) {
  return (
    <SetBusyContext.Provider value={setBusy}>
      <BusyContext.Provider value={busy}>{children}</BusyContext.Provider>
    </SetBusyContext.Provider>
  )
}

export function useCardBusy(taskId: string): CardBusy | null {
  return useContext(BusyContext)[taskId] ?? null
}

export function useSetCardBusy(): SetCardBusy {
  return useContext(SetBusyContext)
}

export function useCardBusyMap(): Readonly<Record<string, CardBusy>> {
  return useContext(BusyContext)
}
