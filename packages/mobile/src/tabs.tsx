import { Bot, Factory, Plus, SlidersHorizontal, SquareKanban, Zap, ChevronDown } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { RemoteItem, RemoteState } from '../../core/src/remote/protocol'
import { actions } from './app'
import { AskCard, useSettled } from './ask'
import { revealed } from './reveal'
import { agentItems, boardItems, boardProjects, factoryItems, isRunning, waitingItems, workingItems, type BoardColumn } from './lists'
import { nav, type Tab } from './nav'
import { pending, stageText } from './ops'
import { Stopped } from './settings'
import { ago } from './time'
import { cn, ConnectionBar, Dot, Notice, phaseText, Segments, Spinner, useNow, useOnline, useShown } from './ui'

const DOT = { waiting: 'bg-warning', done: 'bg-success', stopped: 'bg-muted-foreground', idle: 'bg-muted-foreground', working: 'bg-muted-foreground' }
const STEP = { done: 'bg-success', now: 'bg-primary', wait: 'bg-warning', todo: 'bg-white/13' }
const STATE = { waiting: '等你', done: '已完成', stopped: '已停下', idle: '還沒開始', working: '進行中' }
const stateOf = (item: RemoteItem) => (item.kind === 'chat' && item.state === 'idle' ? '閒著' : STATE[item.state])

function Progress({ item }: { item: RemoteItem }) {
  const { steps, todos } = item
  const parts = steps ?? (todos && todos.total <= 24 ? Array.from({ length: todos.total }, (_, i) => (i < todos.done ? 'done' as const : i === todos.done && item.state === 'working' ? 'now' as const : 'todo' as const)) : null)
  if (!parts?.length) return null
  return <span aria-hidden="true" className="mt-1.5 flex gap-[3px]">{parts.map((s, i) => <i key={i} className={cn('h-[3px] flex-1 rounded-full', STEP[s])} />)}</span>
}

export function Row({ item }: { item: RemoteItem }) {
  const now = useNow()
  const done = item.steps?.filter((s) => s === 'done').length
  return (
    <button type="button" className="row" onClick={() => nav.push({ name: 'detail', item: item.key })}>
      {isRunning(item) ? <Spinner /> : <span aria-hidden="true" className="grid size-3.5 flex-none place-items-center"><i className={cn('size-[9px] rounded-full', DOT[item.state])} /></span>}
      <span className="flex-1">
        <span className="sr-only">{stateOf(item)}：</span>
        <b className="line-clamp-2 leading-snug font-medium [unicode-bidi:isolate]">{revealed(item.title)}</b>
        <small className="line-clamp-2 text-sm leading-snug text-muted-foreground">{[revealed(item.project), revealed(item.line), item.at ? ago(item.at, now) : ''].filter(Boolean).join(' · ')}</small>
        <Progress item={item} />
        <span className="sr-only">{item.steps?.length ? `，${item.steps.length} 個步驟完成 ${done} 個` : item.todos ? `，${item.todos.total} 項完成 ${item.todos.done} 項` : ''}</span>
      </span>
    </button>
  )
}

const Rows = ({ items }: { items: RemoteItem[] }) => <div className="rows">{items.map((item) => <Row key={item.key} item={item} />)}</div>
const Heading = ({ children }: { children: string }) => <h1 className="px-1 pt-0.5 pb-3.5 text-[26px] leading-tight font-bold tracking-tight">{children}</h1>

function Now({ state, waiting }: { state: RemoteState; waiting: RemoteItem[] }) {
  const settled = useSettled(waiting.map((i) => i.ask!.id).join(' '))
  const working = workingItems(state)
  return (
    <>
      <Heading>{waiting.length ? `${waiting.length} 件事等你決定` : '現在'}</Heading>
      {waiting.length
        ? waiting.map((item) => <AskCard key={item.key} item={item} ask={item.ask!} settled={settled} />)
        : <Notice title="沒有事要你處理">有需要你決定的事會出現在這裡。</Notice>}
      {working.length > 0 && <><h2 className="section">進行中</h2><Rows items={working} /></>}
    </>
  )
}

const COLUMNS: readonly (readonly [BoardColumn, string])[] = [['todo', '待辦'], ['running', '進行中'], ['done', '已完成']]
/** As it was left, for as long as the app is open. */
const board = { column: 'running' as BoardColumn, project: '' }

function Board({ state }: { state: RemoteState }) {
  const [{ column, project }, setView] = useState({ ...board })
  const show = (change: Partial<typeof board>) => setView({ ...Object.assign(board, change) })
  const projects = boardProjects(state)
  const chosen = projects.includes(project) ? project : ''
  const items = boardItems(state, column, chosen)
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <Heading>看板</Heading>
        {projects.length > 1 && (
          <select aria-label="專案" value={chosen} className="chip max-w-[60%] truncate" onChange={(e) => show({ project: e.target.value })}>
            <option value="">所有專案</option>
            {projects.map((p) => <option key={p}>{p}</option>)}
          </select>
        )}
      </div>
      <div className="mb-3.5"><Segments label="欄位" value={column} options={COLUMNS.map(([id, name]) => [id, `${name} ${boardItems(state, id, chosen).length}`] as const)} onChange={(c) => show({ column: c })} /></div>
      {items.length ? <Rows items={items} /> : <Notice title="這一欄沒有卡片" />}
      {column === 'done' && items.length > 0 && <p className="px-1 pt-3 text-[13px] text-muted-foreground">只顯示最近完成的 20 張。</p>}
    </>
  )
}

function FactoryTab({ state }: { state: RemoteState }) {
  const { host, ops } = useShown()
  const online = useOnline()
  const { active, until } = state.night
  const op = ops.night
  const lists = { waiting: factoryItems(state, 'waiting'), running: factoryItems(state, 'running'), night: factoryItems(state, 'night'), done: factoryItems(state, 'done') }
  const empty = Object.values(lists).every((l) => !l.length) && !active
  return (
    <>
      <Heading>工廠</Heading>
      {empty && <Notice title="工廠裡沒有任務">按「新增」交辦一張。</Notice>}
      {lists.waiting.length > 0 && <><h2 className="section first-of-type:pt-0">等你決定</h2><Rows items={lists.waiting} /></>}
      {lists.running.length > 0 && <><h2 className="section first-of-type:pt-0">進行中</h2><Rows items={lists.running} /></>}
      {(lists.night.length > 0 || active) && (
        <>
          <h2 className="section first-of-type:pt-0">{active ? `夜班進行中${until ? `，到 ${until}` : ''}` : '夜班'}</h2>
          {lists.night.length > 0 && <Rows items={lists.night} />}
          <button type="button" className="btn mt-2.5 w-full" disabled={!online || pending(op)} aria-busy={pending(op)} onClick={() => actions.night(host.room, !active)}>
            {stageText(op) ?? (active ? '結束夜班' : '現在開始夜班')}
          </button>
          <div role="status">{op?.stage === 'failed' && <p className="px-1 pt-2 text-sm text-danger">{op.message}</p>}</div>
        </>
      )}
      {lists.done.length > 0 && <><h2 className="section first-of-type:pt-0">已完成</h2><Rows items={lists.done} /></>}
    </>
  )
}

function AgentsTab({ state }: { state: RemoteState }) {
  const lists = agentItems(state)!
  return (
    <>
      <Heading>Agent</Heading>
      {lists.open.length > 0 && <><h2 className="section first-of-type:pt-0">工作</h2><Rows items={lists.open} /></>}
      <h2 className="section first-of-type:pt-0">對話</h2>
      <Rows items={lists.chats} />
      {lists.over.length > 0 && <><h2 className="section">結束的工作</h2><Rows items={lists.over} /></>}
      <p className="px-1 pt-3 text-[13px] text-muted-foreground">要交代工作就在對話裡說；排程與設定要在電腦上做。</p>
    </>
  )
}

const TABS = [['now', '現在', Zap], ['agents', 'Agent', Bot], ['factory', '工廠', Factory], ['board', '看板', SquareKanban]] as const

/** Scroll positions, so coming back from an item lands where it was. */
const scrolled: Record<string, number> = {}

export function Tabs({ tab: chosen, hidden }: { tab: Tab; hidden: boolean }) {
  const c = useShown()
  const { state, phase } = c.view
  const agents = Boolean(state?.lists.agents)
  // Another computer may have none.
  const tab = chosen === 'agents' && !agents ? 'now' : chosen
  const stopped = phase === 'outdated' || phase === 'replaced'
  const waiting = useMemo(() => (state && !stopped ? waitingItems(state, c.seen) : []), [state, stopped, c.seen])
  const box = useRef<HTMLDivElement>(null)
  const place = `${c.host.room} ${tab}`
  useLayoutEffect(() => { if (!hidden && box.current) box.current.scrollTop = scrolled[place] ?? 0 }, [place, hidden])
  return (
    <div className="screen" hidden={hidden} inert={hidden}>
      <header className="flex min-h-15 flex-none items-center gap-2 pt-2 pr-3 pb-1 pl-5">
        <button type="button" aria-haspopup="dialog" className="flex min-h-11 flex-1 items-center gap-2 text-left text-[15px]" onClick={() => nav.push({ name: 'hosts' })}>
          <Dot on={phase === 'online'} />
          <b className="truncate font-semibold">{c.host.name}</b>
          <span className="flex-none text-sm text-muted-foreground" role="status">{phaseText(c)}</span>
          <ChevronDown size={16} className="flex-none" aria-label="切換電腦" />
        </button>
        <button type="button" className="icon-btn active:bg-card" aria-label="設定" onClick={() => nav.push({ name: 'settings' })}><SlidersHorizontal size={21} /></button>
      </header>
      <ConnectionBar />
      <main ref={box} className="flex-1 overflow-y-auto overscroll-contain px-4 pt-1 pb-5" onScroll={(e) => { if (!hidden) scrolled[place] = e.currentTarget.scrollTop }}>
        {stopped ? <Stopped />
          : !state
          ? phase === 'host-offline' ? <Notice title="電腦離線">連上後才有資料可以看。請確認電腦開著，VibeFlow 正在執行。</Notice>
            : <div className="grid place-items-center gap-3 py-20 text-[15px] text-muted-foreground" role="status"><Spinner />正在連線到{c.host.name}</div>
          : tab === 'now' ? <Now state={state} waiting={waiting} /> : tab === 'board' ? <Board state={state} /> : tab === 'agents' ? <AgentsTab state={state} /> : <FactoryTab state={state} />}
      </main>
      <nav aria-label="主選單" className={cn('tabbar grid flex-none grid-cols-4 border-t bg-background px-2 pt-1 pb-(--bottom)', agents && 'grid-cols-5')}>
        {TABS.filter(([id]) => id !== 'agents' || agents).map(([id, label, Icon]) => (
          <button key={id} type="button" aria-current={tab === id ? 'page' : undefined} className="flex min-h-[50px] flex-col items-center justify-center gap-0.5 rounded-md text-[13px] text-muted-foreground aria-[current]:font-semibold aria-[current]:text-primary" onClick={() => nav.tab(id)}>
            <span className="relative">
              <Icon size={22} aria-hidden="true" />
              {id === 'now' && waiting.length > 0 && <span className="absolute -top-1.5 left-[15px] h-[18px] min-w-[18px] rounded-full bg-warning px-[5px] text-center text-xs leading-[18px] font-bold text-[#1c1503]">{waiting.length}<span className="sr-only"> 件等你，</span></span>}
            </span>
            {label}
          </button>
        ))}
        <button type="button" aria-haspopup="dialog" disabled={stopped} className="flex min-h-[50px] disabled:opacity-40 flex-col items-center justify-center gap-0.5 rounded-md text-[13px] text-muted-foreground" onClick={() => nav.push({ name: 'create' })}>
          <span className="-my-0.5 grid h-[30px] w-11 place-items-center rounded-md bg-primary text-primary-foreground"><Plus size={20} aria-hidden="true" /></span>
          新增
        </button>
      </nav>
    </div>
  )
}
