import { useState } from 'react'

import { FLAT_LOOK, LOOK_ASPECTS, LOOK_KEYS, type Look, type LookKey } from '../../../packages/core/src/habitat-theme'
import { Slider } from '@/components/habitat/parts'
import { lookAtRealism, ownLook, realismOf } from '@/lib/habitat-view'
import { cn } from '@/lib/utils'

const percent = (value: number) => Math.round(value * 100)
const FULL_LOOK = Object.fromEntries(LOOK_KEYS.map((key) => [key, 1])) as Look
const same = (a: Look, b: Look) => LOOK_KEYS.every((key) => Math.abs(a[key] - b[key]) < 0.005)

/** The twelve aspects of how real the scene looks. A change shows at once and is kept when let go. */
export function LookPanel({ look, themeLook, stillness, onChange, onDone }: {
  look: Look
  themeLook: Look
  /** The system asks for less motion, so motion blur never shows. */
  stillness: boolean
  onChange: (look: Look) => void
  onDone: () => void
}) {
  const [pointed, setPointed] = useState<LookKey | null>(null)
  /** Where a drag of the master began: every step is worked out from there, so going to 0 and back loses nothing. */
  const [from, setFrom] = useState<Look | null>(null)
  const presets = [{ label: '平面', look: FLAT_LOOK }, { label: '主題原設', look: themeLook }, { label: '寫實', look: FULL_LOOK }]
  const changed = Object.keys(ownLook(themeLook, look) ?? {}).length
  const hint = pointed && (pointed === 'motionBlur' && stillness ? '系統設定了減少動態，所以不會出現殘影' : LOOK_ASPECTS[pointed].hint)

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 space-y-3 border-b border-border px-4 pb-3">
        <Slider
          label="真實度"
          hint="一次調整全部面向，保留彼此的強弱"
          value={percent(realismOf(look))}
          mark={percent(realismOf(themeLook))}
          onPoint={() => setPointed(null)}
          onInput={(value) => {
            const start = from ?? look
            if (!from) setFrom(look)
            onChange(lookAtRealism(start, value / 100))
          }}
          onDone={() => {
            setFrom(null)
            onDone()
          }}
        />
        <div role="group" aria-label="預設" className="flex gap-1.5">
          {presets.map((preset) => {
            const chosen = same(preset.look, look)
            return (
              <button
                key={preset.label}
                type="button"
                aria-pressed={chosen}
                onClick={() => {
                  onChange(preset.look)
                  onDone()
                }}
                className={cn('h-8 flex-1 rounded-md border text-sm outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 motion-reduce:transition-none', chosen ? 'border-primary text-primary' : 'border-border hover:bg-accent')}
              >
                {preset.label}
              </button>
            )
          })}
        </div>
      </div>
      <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-4 py-3" onPointerLeave={() => setPointed(null)}>
        {LOOK_KEYS.map((key) => (
          <Slider
            key={key}
            label={LOOK_ASPECTS[key].label}
            term={LOOK_ASPECTS[key].term}
            hint={LOOK_ASPECTS[key].hint}
            value={percent(look[key])}
            mark={percent(themeLook[key])}
            onPoint={() => setPointed(key)}
            onInput={(value) => onChange({ ...look, [key]: value / 100 })}
            onDone={onDone}
          />
        ))}
      </div>
      <p aria-hidden="true" className="flex min-h-10 shrink-0 items-center border-t border-border px-4 py-2 text-xs text-muted-foreground">
        {hint ?? (changed ? `有 ${changed} 項和主題原設不同。刻度是原本的位置。` : '調到 0 就完全不執行，可以省電。')}
      </p>
    </div>
  )
}
