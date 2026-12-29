/* What a goal is called on every screen. Renderer-safe. */
import { GOAL_OVER, type CriterionKind, type Goal, type WaitKind } from './types'

export const CRITERION_WORD: Record<CriterionKind, string> = { file: '有這個檔案', command: '指令成功', judge: '由驗證者判斷' }

const WAIT_WORD: Record<WaitKind, string> = { question: '等你回答', permission: '等你允許', error: '等你處理', quota: '等額度恢復', time: '等約定的時間', factory: '等工廠做完' }
export const GOAL_WORD: Record<Exclude<Goal['status'], 'waiting'>, string> = {
  drafting: '草擬條件中', draft: '等你確認條件', queued: '排隊中', running: '執行中', verifying: '驗證中', done: '完成', incomplete: '未完成', stopped: '已停止',
}
export const goalWord = (goal: Pick<Goal, 'status' | 'waiting'>): string => (goal.status === 'waiting' ? WAIT_WORD[goal.waiting?.kind ?? 'question'] : GOAL_WORD[goal.status])

export const isOver = (goal: Pick<Goal, 'status'>): boolean => GOAL_OVER.includes(goal.status)
/** Nothing goes on with it until its person does something. */
export const needsPerson = (goal: Pick<Goal, 'status' | 'waiting'>): boolean =>
  goal.status === 'draft' || (goal.status === 'waiting' && ['question', 'permission', 'error'].includes(goal.waiting?.kind ?? ''))
