import { Check, Plus } from 'lucide-react'
import { useState } from 'react'
import type { PushPrefs } from '../../core/src/remote/protocol'
import { actions, APP_VERSION, device, type Computer } from './app'
import { waitingItems } from './lists'
import { nav } from './nav'
import { moment } from './time'
import { cn, Dot, HoldButton, phaseText, Sheet, Switch, TopBar, useApp, useNow, useShown } from './ui'

function status(c: Computer, now: number, more: string): string {
  const { phase, updatedAt } = c.view
  return phase === 'online' ? ['已連線', more].filter(Boolean).join(' · ') : [phaseText(c), updatedAt ? `最後更新 ${moment(updatedAt, now)}` : ''].filter(Boolean).join(' · ')
}

export function Hosts() {
  const { computers, active } = useApp()
  const now = useNow()
  return (
    <Sheet title="選擇電腦">
      <div className="rows bg-background">
        {computers.map((c) => {
          const waiting = c.view.state && c.view.phase !== 'outdated' ? waitingItems(c.view.state, c.seen).length : 0
          return (
            <button key={c.host.room} type="button" className="row" aria-current={c.host.room === active || undefined} onClick={() => void actions.choose(c.host.room)}>
              <Dot on={c.view.phase === 'online'} />
              <span className="flex-1"><b className="block truncate font-medium">{c.host.name}</b><small className="block text-sm text-muted-foreground">{status(c, now, waiting ? `${waiting} 件等你` : '沒有事要處理')}</small></span>
              {c.host.room === active && <Check size={20} aria-label="目前的電腦" className="flex-none" />}
            </button>
          )
        })}
        <button type="button" className="row" onClick={() => nav.replace({ name: 'pair' })}><Plus size={18} aria-hidden="true" className="flex-none" /><span className="font-medium">配對另一台電腦</span></button>
      </div>
    </Sheet>
  )
}

const KINDS: readonly { name: keyof PushPrefs; label: string; note?: string }[] = [
  { name: 'waiting', label: '有事等我決定', note: '停下來超過 30 秒才通知' },
  { name: 'done', label: '工廠任務完成' },
  { name: 'night', label: '夜班結束' },
  { name: 'hideTitle', label: '通知不顯示標題', note: '只寫「有一件事等你」' },
]

const BLOCKED = {
  ios: '到 iPhone 的「設定 › 通知 › VibeFlow」打開「允許通知」，再回到這裡。',
  android: '到手機的「設定 › 應用程式 › VibeFlow（或你的瀏覽器）› 通知」打開，再回到這裡。',
  other: '在瀏覽器的網站設定允許這個網站的通知，再回到這裡。',
}
const SYNC: Record<Computer['push'], string> = {
  sent: '已設定',
  waiting: '連上這台電腦後更新',
  failed: '沒有設定成功，下次連上時再試',
  'other-key': '不會通知：通知目前綁定在另一台電腦的中繼金鑰',
}

function Notifications() {
  const { permission, prefs, computers } = useApp()
  const [asking, setAsking] = useState(false)
  if (permission === 'unsupported') return <p className="rows px-4 py-3.5 text-[15px] text-muted-foreground">{device.os === 'ios' ? '這個版本的 iOS 不支援通知，需要 iOS 16.4 以上。' : '這個瀏覽器不支援通知。'}</p>
  if (permission === 'denied') return <div className="rows px-4 py-3.5"><p className="font-medium">手機擋住了通知</p><p className="text-sm text-muted-foreground">{BLOCKED[device.os]}</p></div>
  if (permission === 'default') {
    return (
      <div className="rows flex flex-col gap-3 p-4">
        <p className="text-[15px] text-muted-foreground">還沒有開啟。有事等你、工廠任務完成或夜班結束時，可以通知這支手機。</p>
        <button type="button" className="btn btn-primary" disabled={asking} onClick={() => { setAsking(true); void actions.enablePush().finally(() => setAsking(false)) }}>開啟通知</button>
      </div>
    )
  }
  return (
    <>
      <div className="rows">{KINDS.map((k) => <Switch key={k.name} on={prefs[k.name]} label={k.label} note={k.note} className="px-4 py-2.5" onChange={(on) => actions.setPref(k.name, on)} />)}</div>
      <ul className="px-1 pt-2 text-[13px] text-muted-foreground" aria-live="polite">{computers.map((c) => <li key={c.host.room}>{c.host.name}：{SYNC[c.push]}</li>)}</ul>
    </>
  )
}

export function Settings() {
  const { computers, update, canInstall } = useApp()
  const now = useNow()
  const [removing, setRemoving] = useState<string | null>(null)
  return (
    <div className="screen">
      <TopBar title="設定" />
      <main className="flex-1 overflow-y-auto overscroll-contain px-4 pb-(--bottom)">
        <h2 className="section pt-2">通知</h2>
        <Notifications />
        <h2 className="section">已配對的電腦</h2>
        <div className="rows">
          {computers.map((c) => (
            <div key={c.host.room}>
              <div className="row">
                <Dot on={c.view.phase === 'online'} />
                <span className="flex-1"><b className="block truncate font-medium">{c.host.name}</b><small className="block text-sm text-muted-foreground">{status(c, now, c.view.hostVersion ? `VibeFlow ${c.view.hostVersion}` : '')}</small></span>
                <button type="button" className="btn min-h-11 flex-none" aria-expanded={removing === c.host.room} aria-label={`移除${c.host.name}`} onClick={() => setRemoving(removing === c.host.room ? null : c.host.room)}>移除</button>
              </div>
              {removing === c.host.room && (
                <div className="flex flex-col gap-2.5 px-4 pb-4">
                  <p className="text-sm text-muted-foreground">會刪除這支手機上關於這台電腦的資料，包含沒送出的草稿。要讓電腦也不再認得這支手機，請在電腦的「設定 › 手機遠端」撤銷。</p>
                  <HoldButton label="移除" onHeld={() => void actions.forget(c.host.room)} />
                </div>
              )}
            </div>
          ))}
          <button type="button" className="row" onClick={() => nav.push({ name: 'pair' })}><Plus size={18} aria-hidden="true" className="flex-none" /><span className="font-medium">配對另一台電腦</span></button>
        </div>
        <h2 className="section">App</h2>
        <div className="rows">
          {canInstall && !device.installed && <div className="row"><span className="flex-1">裝到主畫面，像一般 App 一樣打開</span><button type="button" className="btn flex-none" onClick={() => void actions.install()}>安裝</button></div>}
          <div className="row">
            <span className="flex-1">版本 {APP_VERSION}{update && <small className="block text-sm text-muted-foreground">有新版本，下次打開時會更新</small>}</span>
            {update && <button type="button" className="btn flex-none" onClick={actions.update}>現在更新</button>}
          </div>
        </div>
      </main>
    </div>
  )
}

/** The computer cannot be used from here for a reason that waiting does not solve. */
export function Stopped() {
  const c = useShown()
  const replaced = c.view.phase === 'replaced'
  return (
    <div className="flex min-h-full flex-col justify-center gap-4 px-2.5 pb-10">
      <h1 className="text-2xl leading-tight font-bold">{replaced ? '已經在別的視窗打開' : '電腦上的 VibeFlow 需要更新'}</h1>
      <p className="text-[#c4c4c4]">{replaced
        ? '這支手機同時只能有一個視窗連到這台電腦。'
        : `${c.host.name}執行的是${c.view.hostVersion ? ` ${c.view.hostVersion} ` : '舊'}版，這個 App 看不懂它的資料。請在電腦上更新 VibeFlow，再重新啟動。`}</p>
      {replaced && <button type="button" className={cn('btn btn-primary')} onClick={() => actions.takeBack(c.host.room)}>改在這裡使用</button>}
    </div>
  )
}
