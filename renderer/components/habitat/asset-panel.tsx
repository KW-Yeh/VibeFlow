import { Box, RotateCw, TriangleAlert, Upload } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

import { ASSET_LIMITS, type HabitatAsset, type HabitatSnapshot } from '../../../packages/core/src/habitat'
import { ASSET_NAME } from '../../../packages/core/src/habitat-theme'
import { DANGER, Field, FIELD, Problem, RunFields, Status, TellBox, type RunChoice } from '@/components/habitat/parts'
import { Button } from '@/components/ui/button'
import { HoldButton } from '@/components/ui/hold-button'
import type { Converted, Stance } from '@/lib/habitat/assets/convert'
import type { Viewer } from '@/lib/habitat/assets/viewer'
import { THINGS, THINGS_ACROSS } from '@/lib/habitat/things'
import { assetNameFrom, base64Of, useAssetPictures } from '@/lib/habitat-assets'
import { habitat, useAction } from '@/lib/use-habitat'
import { cn } from '@/lib/utils'

const THEME_NAME: Record<string, string> = { farm: '農場', office: '辦公室', washitsu: '和室' }
const metres = (size: readonly number[]) => `${size.map((v) => v.toFixed(2)).join(' × ')} 公尺`
const bytes = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${(n / 1e6).toFixed(1)} MB`)

/** What the built-in themes are furnished with; it never changes while the page is open. */
function useBuiltins() {
  const [list, setList] = useState<readonly { name: string; label: string; theme: string }[]>([])
  useEffect(() => {
    let live = true
    void habitat().builtinAssets().then((next) => { if (live) setList(next) }, () => undefined)
    return () => { live = false }
  }, [])
  return list
}

/** The thing itself: the kept picture, or its place in the one picture of all the built-in ones. */
function Picture({ name, asset, className }: { name: string; asset?: HabitatAsset; className?: string }) {
  const at = THINGS.indexOf(name)
  const box = cn('flex aspect-square w-full items-center justify-center rounded-sm bg-foreground/5', className)
  if (asset?.picture) return <span className={box}><img alt="" src={`/habitat-assets/${name}/picture.png?v=${asset.version}`} className="size-full object-contain" /></span>
  if (at < 0) return <span className={box}><Box aria-hidden="true" className="size-6 text-muted-foreground" /></span>
  const rows = Math.ceil(THINGS.length / THINGS_ACROSS)
  return <span aria-hidden="true" className={box} style={{ backgroundImage: 'url(/habitat/things.webp)', backgroundSize: `${THINGS_ACROSS * 100}% ${rows * 100}%`, backgroundPosition: `${((at % THINGS_ACROSS) / (THINGS_ACROSS - 1)) * 100}% ${(Math.floor(at / THINGS_ACROSS) / Math.max(1, rows - 1)) * 100}%` }} />
}

function Grid({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section aria-label={label} className="space-y-2">
      <h3 className="text-xs font-medium text-muted-foreground">{label}</h3>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] gap-2">{children}</ul>
    </section>
  )
}

export function AssetList({ state, onOpen, onAdd, onMaker }: { state: HabitatSnapshot; onOpen: (name: string) => void; onAdd: () => void; onMaker: () => void }) {
  const builtins = useBuiltins()
  const [query, setQuery] = useState('')
  useAssetPictures(state.assets)
  const wanted = query.trim().toLowerCase()
  const fits = (a: { name: string; label: string }) => !wanted || a.label.toLowerCase().includes(wanted) || a.name.toLowerCase().includes(wanted)
  const own = state.assets.filter(fits), themes = Object.keys(THEME_NAME).map((theme) => ({ theme, things: builtins.filter((a) => a.theme === theme && fits(a)) })).filter((t) => t.things.length)
  const item = (name: string, label: string, asset?: HabitatAsset) => (
    <li key={name}>
      <button type="button" onClick={() => onOpen(name)} className="flex w-full flex-col gap-1 rounded-md p-1 text-left outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50">
        <Picture name={name} asset={asset} />
        <span className="w-full truncate text-center text-xs">{label}</span>
      </button>
    </li>
  )
  const making = state.maker && state.maker.status !== 'asleep' ? state.maker.status : null
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4">
        <input type="search" aria-label="搜尋素材" placeholder="搜尋素材" value={query} onChange={(event) => setQuery(event.target.value)} className={FIELD} />
        {own.length > 0 && <Grid label="你的素材">{own.map((a) => item(a.name, a.label, a))}</Grid>}
        {!state.assets.length && !wanted && <p className="text-sm leading-6 text-muted-foreground">這裡還沒有你自己的素材。匯入 3D 模型或圖片，或請 Agent 做一個；設計主題時就能直接使用。</p>}
        {themes.map(({ theme, things }) => <Grid key={theme} label={`內建：${THEME_NAME[theme]}`}>{things.map((a) => item(a.name, a.label))}</Grid>)}
        {wanted && !own.length && !themes.length && <p className="text-sm text-muted-foreground">沒有符合的素材。</p>}
      </div>
      <div className="flex shrink-0 gap-2 border-t border-border px-4 py-3">
        <Button size="sm" variant="outline" className="flex-1 text-sm" disabled={state.assets.length >= ASSET_LIMITS.assets} onClick={onAdd}><Upload className="size-4" />匯入檔案</Button>
        <Button size="sm" variant="outline" className="flex-1 text-sm" onClick={onMaker}>請 Agent 製作{making && <Status status={making} />}</Button>
      </div>
    </div>
  )
}

export function AssetView({ name, state, onNewTheme, onDeleted }: { name: string; state: HabitatSnapshot; onNewTheme: () => void; onDeleted: () => void }) {
  const builtin = useBuiltins().find((a) => a.name === name)
  const asset = state.assets.find((a) => a.name === name)
  const { busy, error, run } = useAction()
  const [told, setTold] = useState(false)
  useAssetPictures(state.assets)
  const theme = state.themes.find((t) => t.id === state.activeTheme)
  const label = asset?.label ?? builtin?.label ?? name
  if (!asset && !THINGS.includes(name)) return <p className="px-4 py-4 text-sm text-muted-foreground">這個素材已經不在素材庫裡。</p>
  const facts: [string, ReactNode][] = asset
    ? [['尺寸', `寬高深 ${metres(asset.size)}`], ['三角形', asset.triangles.toLocaleString()], ['檔案', bytes(asset.bytes)], ['來自', asset.by === 'agent' ? 'Agent 製作' : '匯入'],
      ...([['來源', asset.source], ['作者', asset.author], ['授權', asset.license || '未填寫']] as [string, string][]).filter(([, text]) => text), ['使用中', asset.usedBy.length ? asset.usedBy.join('、') : '沒有主題使用']]
    : [['來自', `內建主題：${THEME_NAME[builtin?.theme ?? name.split('.')[0]]}`]]
  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
      <Picture name={name} asset={asset} className="mx-auto max-w-56" />
      <div>
        <h3 className="text-sm font-medium">{label}</h3>
        <p className="text-xs text-muted-foreground">主題裡的名稱：<code className="text-foreground">{name}</code></p>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm">
        {facts.map(([key, value]) => <div key={key} className="contents"><dt className="text-muted-foreground">{key}</dt><dd className="min-w-0 break-words">{value}</dd></div>)}
      </dl>
      <section aria-label="放進場景" className="space-y-2 border-t border-border pt-4">
        <h4 className="text-sm font-medium">放進目前的主題</h4>
        {theme?.designer ? (
          <>
            <TellBox of={`asset-${name}`} label={`告訴「${theme.name}」的設計者要放在哪裡`} placeholder="要放在哪裡？例如：窗邊放兩個，面向桌子" busy={busy} onSend={async (text) => { const sent = await run(() => habitat().tellDesigner(theme.id, `請使用素材 \`${name}\`（${label}）：${text}`)); setTold(sent); return sent }} />
            {told && <p role="status" className="text-xs text-muted-foreground">已經告訴設計者，它存檔後畫面就會更新。</p>}
          </>
        ) : (
          <div className="space-y-2 text-sm text-muted-foreground">
            <p>「{theme?.name}」是內建主題，不能修改。先以它為底稿設計自己的主題，就能放進素材。</p>
            <Button size="sm" variant="outline" className="text-sm" onClick={onNewTheme}>設計新主題</Button>
          </div>
        )}
      </section>
      <Problem>{error}</Problem>
      {asset && (
        <div className="space-y-2 border-t border-border pt-4">
          {asset.usedBy.length > 0 && <p className="text-xs leading-5 text-warning">刪除後，{asset.usedBy.join('、')}裡的這個素材會變成方塊。</p>}
          <HoldButton disabled={busy} title="按住以刪除這個素材" className={DANGER} onConfirm={() => void run(() => habitat().deleteAsset(name)).then((done) => { if (done) onDeleted() })}>按住刪除素材</HoldButton>
        </div>
      )}
    </div>
  )
}

/** The model as it will stand, turned by dragging. Without WebGL there is no preview, and the rest works. */
function Preview({ converted, stance }: { converted: Converted; stance: Stance }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [viewer, setViewer] = useState<Viewer | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true, made: Viewer | null = null
    void import('@/lib/habitat/assets/viewer').then(({ createViewer }) => {
      if (!live || !canvas.current) return
      made = createViewer(canvas.current, true)
      setViewer(made)
    }).catch(() => { if (live) setFailed(true) })
    return () => { live = false; made?.dispose(); setViewer(null) }
  }, [])
  useEffect(() => {
    if (!viewer) return
    let live = true
    void Promise.all([import('@/lib/habitat/assets/convert'), import('@/lib/habitat/assets/models')])
      .then(async ([{ stood }, { prepare }]) => { const model = await prepare(stood(converted.model, stance)); if (live) viewer.show(model) })
      .catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [viewer, converted, stance.tilt, stance.turn, stance.longest])
  if (failed) return <p className="rounded-md bg-foreground/5 px-3 py-6 text-center text-sm text-muted-foreground">這個瀏覽器無法顯示預覽，仍然可以匯入。</p>
  return (
    <figure className="space-y-1">
      <canvas ref={canvas} aria-label="模型預覽" onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)} onPointerMove={(event) => { if (event.buttons) viewer?.turn(-event.movementX * 0.012) }} className="block aspect-[4/3] w-full cursor-grab touch-none rounded-md bg-foreground/5 active:cursor-grabbing" />
      <figcaption className="text-xs text-muted-foreground">地上每一格是 1 公尺。拖曳可以轉動。</figcaption>
    </figure>
  )
}

export function AssetForm({ state, onDirty, onAdded, onCancel }: { state: HabitatSnapshot; onDirty: (dirty: boolean) => void; onAdded: (name: string) => void; onCancel: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [accepts, setAccepts] = useState('')
  const [converted, setConverted] = useState<Converted | null>(null)
  const [stance, setStance] = useState<Stance>({ tilt: 0, turn: 0, longest: 1 })
  const [longest, setLongest] = useState('1')
  const [words, setWords] = useState({ label: '', name: '', source: '', author: '', license: '' })
  const [replace, setReplace] = useState(false)
  const [over, setOver] = useState(false)
  const { busy, error, run } = useAction()
  useEffect(() => { void import('@/lib/habitat/assets/convert').then((m) => setAccepts(m.ACCEPTS)) }, [])
  useEffect(() => onDirty(converted !== null), [converted, onDirty])
  useEffect(() => () => onDirty(false), [onDirty])

  const pick = (files: FileList | null) => {
    if (!files?.length || busy) return
    const chosen = [...files]
    void run(async () => {
      const { convert, likelySize } = await import('@/lib/habitat/assets/convert')
      const next = await convert(chosen), size = likelySize(next.model)
      setConverted(next)
      setStance({ tilt: 0, turn: 0, longest: size })
      setLongest(String(size))
      setWords((w) => ({ ...w, label: next.name.slice(0, 40), name: assetNameFrom(next.name, state.assets.map((a) => a.name)) }))
    }).then(() => { if (input.current) input.current.value = '' })
  }
  const taken = state.assets.find((a) => a.name === words.name)
  const nameOk = ASSET_NAME.test(words.name), sizeOk = Number(longest) >= 0.01 && Number(longest) <= 40
  const ready = Boolean(converted && nameOk && sizeOk && words.label.trim() && (!taken || replace))
  const add = () => run(async () => {
    const [{ stood }, { writeModel }] = await Promise.all([import('@/lib/habitat/assets/convert'), import('../../../packages/core/src/habitat-model')])
    await habitat().addAsset({ ...words, dataBase64: await base64Of(new Blob([writeModel(stood(converted!.model, stance))])), ...(taken ? { replace: true } : {}) })
  }).then((done) => {
    if (!done) return
    onDirty(false)
    onAdded(words.name)
  })
  const size = useMemo(() => converted && converted.model.parts.reduce((n, p) => n + p.index.length / 3, 0), [converted])
  const word = (key: keyof typeof words) => ({ value: words[key], maxLength: ASSET_LIMITS.words, onChange: (event: { target: { value: string } }) => setWords((w) => ({ ...w, [key]: event.target.value })), className: FIELD })
  const picker = <input ref={input} type="file" multiple hidden accept={accepts} aria-label="選擇模型檔案" onChange={(event) => pick(event.target.files)} />
  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={(event) => { event.preventDefault(); if (ready && !busy) void add() }}>
      <div
        className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4"
        onDragOver={(event) => { event.preventDefault(); setOver(true) }}
        onDragLeave={() => setOver(false)}
        onDrop={(event) => { event.preventDefault(); setOver(false); pick(event.dataTransfer.files) }}
      >
        {picker}
        {!converted ? (
          <button type="button" disabled={busy} onClick={() => input.current?.click()} className={cn('flex w-full flex-col items-center gap-2 rounded-md border border-dashed px-4 py-10 text-center text-sm outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50', over ? 'border-primary bg-accent' : 'border-border')}>
            <Upload aria-hidden="true" className="size-5 text-muted-foreground" />
            {busy ? '讀取中…' : '選擇檔案，或拖曳到這裡'}
            <span className="text-xs leading-5 text-muted-foreground">GLB、glTF、FBX、OBJ、STL，或 PNG、JPG、WebP 圖片。<br />貼圖是分開的檔案時，請和模型一起選取。</span>
          </button>
        ) : (
          <>
            <Preview converted={converted} stance={stance} />
            {converted.notes.map((note) => <p key={note} className="text-xs leading-5 text-warning"><TriangleAlert aria-hidden="true" className="mr-1.5 inline size-3.5 align-[-2px]" />{note}</p>)}
            <div className="flex flex-wrap items-end gap-2">
              <div className="w-32"><Field label="最長的一邊（公尺）"><input type="number" min={0.01} max={40} step="any" value={longest} onChange={(event) => { setLongest(event.target.value); const next = Number(event.target.value); if (next >= 0.01 && next <= 40) setStance((s) => ({ ...s, longest: next })) }} className={FIELD} /></Field></div>
              <Button type="button" size="sm" variant="outline" className="text-sm" title="躺著的模型可以按這裡立起來" onClick={() => setStance((s) => ({ ...s, tilt: s.tilt + 1 }))}><RotateCw className="size-4" />前後翻</Button>
              <Button type="button" size="sm" variant="outline" className="text-sm" title="正面要朝向格線的前方" onClick={() => setStance((s) => ({ ...s, turn: s.turn + 1 }))}><RotateCw className="size-4" />左右轉</Button>
            </div>
            <Field label="名稱"><input {...word('label')} /></Field>
            <Field label="主題裡的名稱" note={nameOk ? '設計者用這個名稱引用它' : <span className="text-warning">只能用小寫英文、數字和 -，最多 40 字</span>}><input {...word('name')} spellCheck={false} /></Field>
            {taken && <label className="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" checked={replace} onChange={(event) => setReplace(event.target.checked)} className="size-4 accent-primary outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50" />取代原本的「{taken.label}」</label>}
            <details className="text-sm">
              <summary className="cursor-pointer rounded-sm text-muted-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">來源與授權（可省略）</summary>
              <div className="mt-3 space-y-3">
                <Field label="來源"><input {...word('source')} placeholder="下載的網址" /></Field>
                <Field label="作者"><input {...word('author')} /></Field>
                <Field label="授權"><input {...word('license')} placeholder="例如：CC0、CC BY 4.0" /></Field>
              </div>
            </details>
            <p className="text-xs text-muted-foreground">{size!.toLocaleString()} 個三角形，{converted.model.materials.length} 種材質，{converted.model.images.length} 張貼圖</p>
          </>
        )}
      </div>
      <div className="shrink-0 space-y-2 border-t border-border px-4 py-3">
        <Problem>{error}</Problem>
        <div className="flex items-center gap-2">
          {converted && <Button type="submit" size="sm" className="text-sm" disabled={!ready || busy}>{busy ? '處理中…' : '加入素材庫'}</Button>}
          {converted && <Button type="button" size="sm" variant="outline" className="text-sm" disabled={busy} onClick={() => input.current?.click()}>換檔案</Button>}
          <Button type="button" size="sm" variant="ghost" className="text-sm" disabled={busy} onClick={onCancel}>取消</Button>
        </div>
        <p className="text-xs text-muted-foreground">檔案只存在這台電腦。</p>
      </div>
    </form>
  )
}

/** The agent that makes models: asked here, and what it makes comes into the library by itself. */
export function MakerPanel({ state, onTerminal }: { state: HabitatSnapshot; onTerminal: () => void }) {
  const { maker } = state
  const awake = maker !== null && maker.status !== 'asleep'
  const [choice, setChoice] = useState<RunChoice>(() => ({ agentCli: maker?.agentCli ?? 'claude', model: maker?.model, effort: maker?.effort as RunChoice['effort'] }))
  const { busy, error, run } = useAction()
  const made = state.assets.filter((a) => a.by === 'agent')
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
        <p className="text-sm leading-6 text-muted-foreground">寫下想要的東西，它會在這台電腦上寫程式做出模型，完成後自動出現在素材庫。適合家具、道具和擺飾；精緻的人物或動物建議匯入現成的模型。</p>
        {awake && (
          <div className="flex items-center gap-2 text-sm">
            <span>製作素材的 Agent</span><Status status={maker.status} /><span className="flex-1" />
            <Button size="sm" variant="ghost" className="text-sm" onClick={onTerminal}>終端機</Button>
            <Button size="sm" variant="ghost" className="text-sm" disabled={busy} onClick={() => void run(() => habitat().stopMaker())}>停止</Button>
          </div>
        )}
        {maker?.status === 'waiting' && <p className="text-xs text-warning">它在等你回答，請打開終端機。</p>}
        {!awake && <RunFields value={choice} onChange={(patch) => setChoice((prev) => ({ ...prev, ...patch }))} />}
        {maker && maker.problems.length > 0 && (
          <section aria-label="沒有放進素材庫的檔案" className="space-y-1 text-xs leading-5">
            <h3 className="text-warning">這些檔案沒有放進素材庫：</h3>
            <ul>{maker.problems.map((p) => <li key={p.file} className="break-words"><code>{p.file}</code> <span className="text-muted-foreground">{p.message}</span></li>)}</ul>
          </section>
        )}
        {made.length > 0 && <p className="text-xs text-muted-foreground">已經做好：{made.map((a) => a.label).join('、')}</p>}
      </div>
      <div className="shrink-0 space-y-2 border-t border-border px-4 py-3">
        <Problem>{error}</Problem>
        <TellBox of="maker" label="想要什麼素材" placeholder={maker ? '還要做什麼，或要改什麼？' : '例如：一張有靠墊的藤編扶手椅'} busy={busy} onSend={(text) => run(() => habitat().tellMaker({ text, ...choice }))} />
      </div>
    </div>
  )
}
