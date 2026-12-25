import { ArrowUp } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { MAX_TEXT, type RemoteItem } from '../../core/src/remote/protocol'
import { actions } from './app'
import { pending, stageText } from './ops'
import { cn, Spinner, useShown } from './ui'

/** Grows with what is written, up to `max`. */
export function useGrow(value: string, max: number) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const box = ref.current
    if (!box) return
    box.style.height = 'auto'
    box.style.height = `${Math.min(box.scrollHeight + 2, max)}px`
  }, [value, max])
  return ref
}

/** The text box of an item. What is typed stays until the computer says it has it. */
export function Composer({ item, focus = 0, onClose }: { item: RemoteItem; focus?: number; onClose?: () => void }) {
  const { host, drafts, ops, view } = useShown()
  const name = `message:${item.key}`
  const text = drafts[name] ?? ''
  const op = ops[name]
  const box = useGrow(text, 144)
  useLayoutEffect(() => {
    if (focus) box.current?.focus({ preventScroll: Boolean(onClose) })
  }, [focus, box, onClose])
  // A refusal is about what was sent then, not about what is typed now.
  const sent = op?.command.name === 'message' ? op.command.text : null
  const failed = op?.stage === 'failed' && sent === text.trim() ? op : null
  useEffect(() => {
    if (op?.stage === 'failed' && sent !== text.trim()) actions.clearOp(host.room, name)
  }, [op, sent, text, host.room, name])

  const composer = item.composer
  if (!composer) return null
  const busy = pending(op)
  const long = text.length > MAX_TEXT
  const ready = view.phase === 'online' && !composer.off && Boolean(text.trim()) && !long && !busy
  const send = () => { if (ready) actions.message(host.room, item, text.trim()) }
  const hint = long ? `最多 ${MAX_TEXT.toLocaleString()} 字，現在有 ${text.length.toLocaleString()} 字。` : composer.off ?? composer.hint
  return (
    <form onSubmit={(e) => { e.preventDefault(); send() }}>
      {hint && <p id={`${name}-hint`} className={cn('px-1 pb-2 text-[13px] text-muted-foreground', long && 'text-danger')}>{hint}</p>}
      <div role="status" className="text-sm">
        {busy && <p className="flex items-center gap-2 px-1 pb-2 text-muted-foreground"><Spinner />{stageText(op)}</p>}
        {failed && (
          <p className="flex items-center justify-between gap-3 px-1 pb-2 text-danger">
            <span>{failed.message}</span>
            <button type="button" className="-my-2 min-h-11 flex-none px-3 font-semibold text-primary disabled:opacity-40" disabled={!ready} onClick={send}>重試</button>
          </p>
        )}
      </div>
      <div className="flex items-end gap-2">
        <textarea
          ref={box} rows={1} value={text} readOnly={busy} className="field max-h-36 rounded-lg bg-card"
          aria-label={composer.placeholder} aria-describedby={hint ? `${name}-hint` : undefined} placeholder={composer.placeholder}
          onChange={(e) => actions.draft(host.room, name, e.target.value)}
        />
        {!onClose && (
          <button type="submit" disabled={!ready} aria-label="送出" className="grid size-[46px] flex-none place-items-center rounded-full bg-primary text-primary-foreground disabled:bg-accent disabled:text-muted-foreground">
            <ArrowUp size={22} />
          </button>
        )}
      </div>
      {onClose && (
        <div className="mt-2 grid grid-cols-2 gap-2">
          <button type="button" className="btn" onClick={onClose}>取消</button>
          <button type="submit" className="btn btn-primary" disabled={!ready} aria-busy={busy}>{stageText(op) ?? '送出'}</button>
        </div>
      )}
    </form>
  )
}
