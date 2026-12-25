import { StrictMode, useLayoutEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { app } from './app'
import { Create } from './create'
import { Detail, Reader } from './detail'
import { Hosts, Settings } from './settings'
import { Tabs } from './tabs'
import { TerminalPage } from './terminal'
import { Hero, Shown, useApp, useNav } from './ui'
import { Install, OfferPush, Pair, Removed } from './welcome'

function Page() {
  const { computers, active } = useApp()
  const { tab, stack } = useNav()
  const shown = computers.find((c) => c.host.room === active)
  if (!shown) return <Pair first />
  const top = stack.at(-1)
  const sheet = top?.name === 'hosts' || top?.name === 'create'
  const under = sheet ? stack.at(-2) : top
  // Neither can show what the computer sends, so nothing of it is on screen.
  const stopped = shown.view.phase === 'outdated' || shown.view.phase === 'replaced'
  const key = `${shown.host.room} ${under && 'item' in under ? under.item : ''}`
  const open = under && !(stopped && 'item' in under)
  return (
    <Shown value={shown}>
      <div inert={sheet}>
        <Tabs key={shown.host.room} tab={tab} hidden={Boolean(open)} />
        {open && under.name === 'detail' && <Detail key={key} screen={under} />}
        {open && under.name === 'read' && <Reader key={key} screen={under} />}
        {open && under.name === 'terminal' && <TerminalPage key={key} screen={under} />}
        {open && under.name === 'settings' && <Settings />}
        {open && under.name === 'pair' && <Pair first={false} />}
      </div>
      {top?.name === 'hosts' && <Hosts />}
      {top?.name === 'create' && !stopped && <Create />}
    </Shown>
  )
}

function Toast({ text }: { text: string | null }) {
  return (
    <div role="status" className="pointer-events-none fixed inset-x-4 bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] z-20">
      {text && <p className="mx-auto w-fit max-w-full rounded-md bg-[#3a3a3a] px-4 py-3 text-[15px] shadow-[0_6px_20px_rgba(0,0,0,0.4)]">{text}</p>}
    </div>
  )
}

function App() {
  const { phase, removed, offerPush, toast } = useApp()
  if (phase === 'loading') return null
  if (phase === 'install') return <Install />
  if (phase === 'broken') return <Hero title="打不開手機上的資料"><p className="text-[#c4c4c4]">請把 App 關掉再打開。如果是無痕視窗，請改用一般視窗。</p></Hero>
  return (
    <>
      {removed.length ? <Removed /> : offerPush ? <OfferPush /> : <Page />}
      <Toast text={toast} />
    </>
  )
}

/** Keeps the app inside what the keyboard leaves visible. */
function useKeyboard(): void {
  useLayoutEffect(() => {
    const view = window.visualViewport
    if (!view) return
    const { style, dataset } = document.documentElement
    const fit = () => {
      // Pinched in, the visible part is a detail of the page, not the space there is.
      if (view.scale > 1.01) return
      style.setProperty('--height', `${view.height}px`)
      style.setProperty('--top', `${view.offsetTop}px`)
      const typing = document.activeElement?.matches('textarea, input') ?? false
      if (typing && screen.height - view.height > screen.height * 0.3) dataset.keyboard = ''
      else delete dataset.keyboard
    }
    fit()
    view.addEventListener('resize', fit)
    view.addEventListener('scroll', fit)
    document.addEventListener('focusout', fit)
    return () => {
      view.removeEventListener('resize', fit)
      view.removeEventListener('scroll', fit)
      document.removeEventListener('focusout', fit)
    }
  }, [])
}

function Root() {
  useKeyboard()
  return <App />
}

createRoot(document.getElementById('app')!).render(<StrictMode><Root /></StrictMode>)
void app.start()
