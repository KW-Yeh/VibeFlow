/* Before there is a computer: installing, pairing, and the question about notifications. */
import { House, Share, SquarePlus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { PairError, type PairFailure } from '../../core/src/remote/phone'
import { actions, device } from './app'
import { cleanCode, formatCode, isCode, misread } from './launch'
import { nav } from './nav'
import { revealed } from './reveal'
import { Hero, Spinner, useApp } from './ui'

const lead = 'text-[#c4c4c4]'

export function Install() {
  const { code } = useApp()
  return (
    <Hero title="先把 VibeFlow 加到主畫面">
      <p className={lead}>從主畫面打開才能收到通知。配對也要在那裡做，因為 iPhone 會把主畫面 App 和 Safari 的資料分開保存。</p>
      <ol className="my-1.5 grid gap-4">
        {([[Share, '按 Safari 的「分享」'], [SquarePlus, '選「加入主畫面」'], [House, '從主畫面打開 VibeFlow']] as const).map(([Icon, text], i) => (
          <li key={i} className="flex items-center gap-3.5"><span aria-hidden="true" className="grid size-11 flex-none place-items-center rounded-md bg-card text-primary"><Icon size={22} /></span>{text}</li>
        ))}
      </ol>
      {code && (
        <div className="rounded-lg bg-card px-4 py-3.5">
          <p className="text-sm text-muted-foreground">打開後輸入這組配對碼</p>
          <p className="font-mono text-[26px] font-semibold tracking-wide">{formatCode(code)}</p>
          <p className="text-sm text-muted-foreground">產生後 10 分鐘內有效，只能用一次。過期了就在電腦上重新產生。</p>
        </div>
      )}
    </Hero>
  )
}

const FAILED: Record<PairFailure, string> = {
  BAD_CODE: '這組配對碼不對、已經用過，或超過 10 分鐘了。請在電腦上重新產生。',
  REFUSED: '電腦沒有允許這次配對。要再試一次，請在電腦上重新產生配對碼。',
  TAMPERED: '兩邊交換的資料對不起來，已經停止配對。請在電腦上重新產生配對碼；如果一直發生，請換一個網路。',
  OFFLINE: '連不上，或配對時斷線了。請確認手機有網路，再重新產生配對碼。',
  TIMEOUT: '等太久了，這次配對已經取消。請在電腦上重新產生配對碼。',
}

const DIFFERENT = '數字不相同，已經停止配對。請在電腦上重新產生配對碼；如果一直發生，請換一個網路。'

export function Pair({ first }: { first: boolean }) {
  const { code: given, canInstall } = useApp()
  const [code, setCode] = useState(given)
  const [step, setStep] = useState<'code' | 'joining' | 'match'>('code')
  const [number, setNumber] = useState({ digits: '', host: '' })
  const [error, setError] = useState('')
  /** The person's answer about the number. Nothing is paired before it, whatever the computer says. */
  const [same, setSame] = useState<boolean | null>(null)
  const decide = useRef<(same: boolean) => void>(null)
  const stop = useRef<AbortController>(null)
  useEffect(() => () => stop.current?.abort(), [])
  useEffect(() => { if (given) setCode(given) }, [given])

  const join = async () => {
    const mine = new AbortController()
    stop.current = mine
    setError('')
    setStep('joining')
    setSame(null)
    let differs = false
    try {
      await actions.pair(code, (digits, host) => new Promise((resolve) => {
        decide.current = (yes) => { differs = !yes; setSame(yes); resolve(yes) }
        setNumber({ digits, host })
        setStep('match')
      }), mine.signal)
    } catch (err) {
      if (mine.signal.aborted) return
      setStep('code')
      setCode('')
      setError(differs ? DIFFERENT : err instanceof PairError ? FAILED[err.code] : '這支手機沒辦法保存配對資料。請確認沒有使用無痕視窗，儲存空間也還夠。')
    }
  }
  const cancel = () => { stop.current?.abort(); setStep('code') }

  if (step === 'match') {
    return (
      <Hero title="電腦上是同一組數字嗎？">
        <p aria-label={`數字 ${[...number.digits].join(' ')}`} className="py-3.5 text-center font-mono text-[52px] leading-none font-bold tracking-wide whitespace-nowrap">{number.digits.slice(0, 3)} {number.digits.slice(3)}</p>
        <p className={lead}>和「{revealed(number.host)}」上顯示的數字比對。</p>
        {same === null && (
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="btn" onClick={() => decide.current?.(false)}>不相同</button>
            <button type="button" className="btn btn-primary" onClick={() => decide.current?.(true)}>數字相同</button>
          </div>
        )}
        <p role="status" className="flex min-h-11.5 items-center gap-2.5 text-[15px] text-muted-foreground empty:hidden">{same && <><Spinner />接著在電腦上按「相符，允許」</>}</p>
        <button type="button" className="btn btn-quiet" onClick={cancel}>取消配對</button>
      </Hero>
    )
  }
  const wrong = misread(code)
  return (
    <Hero title="輸入配對碼">
      <p className={lead}>在電腦的 VibeFlow 打開「設定 › 手機遠端」，按「配對手機」。</p>
      <form className="flex flex-col gap-4.5" onSubmit={(e) => { e.preventDefault(); if (isCode(code) && step === 'code') void join() }}>
        <input
          type="text" aria-label="配對碼" aria-invalid={wrong} aria-describedby="pair-note" className="field px-2 py-3.5 text-center font-mono text-[26px] font-semibold tracking-[2px]"
          autoCapitalize="characters" autoComplete="off" autoCorrect="off" spellCheck={false} placeholder="XXXX-XXXX" value={formatCode(code)} readOnly={step !== 'code'}
          onChange={(e) => { setCode(cleanCode(e.target.value)); setError('') }}
        />
        <p id="pair-note" role="status" className="text-[15px] text-danger empty:hidden">{wrong ? '配對碼裡沒有 0、1、I、L、O，請再看一次。' : error}</p>
        <button type="submit" className="btn btn-primary" disabled={!isCode(code) || step !== 'code'} aria-busy={step !== 'code'}>{step === 'code' ? '繼續' : '連線中…'}</button>
      </form>
      {step === 'joining' && <button type="button" className="btn btn-quiet" onClick={cancel}>取消</button>}
      {!first && step === 'code' && <button type="button" className="btn btn-quiet" onClick={nav.back}>返回</button>}
      {first && step === 'code' && !device.installed && (
        <div className="flex flex-col gap-2.5 rounded-lg bg-card px-4 py-3.5 text-sm text-muted-foreground">
          <p>建議先裝到主畫面，之後打開比較快，也比較容易收到通知。不裝也能使用。</p>
          {canInstall ? <button type="button" className="btn text-foreground" onClick={() => void actions.install()}>安裝</button> : device.os === 'android' && <p>從瀏覽器的選單選「安裝應用程式」或「加到主畫面」。</p>}
        </div>
      )}
    </Hero>
  )
}

export function OfferPush() {
  const [asking, setAsking] = useState(false)
  return (
    <Hero title="有事等你時通知你">
      <p className={lead}>agent 停下來超過 30 秒，或工廠任務完成時，會通知這支手機。指令內容不會出現在通知裡。</p>
      <button type="button" className="btn btn-primary" disabled={asking} onClick={() => { setAsking(true); void actions.enablePush().finally(() => setAsking(false)) }}>開啟通知</button>
      <button type="button" className="btn btn-quiet" onClick={actions.skipPush}>先不要</button>
    </Hero>
  )
}

export function Removed() {
  const { removed, computers } = useApp()
  return (
    <Hero title="這支手機已經被移除">
      <p className={lead}>「{removed.join('」、「')}」撤銷了這支手機，或太久沒有連線。這裡關於它的資料已經清除，要使用請重新配對。</p>
      <button type="button" className="btn btn-primary" onClick={actions.readRemoved}>{computers.length ? '知道了' : '重新配對'}</button>
    </Hero>
  )
}
