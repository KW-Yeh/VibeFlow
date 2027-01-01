/* What a goal is called on every screen. Renderer-safe. */
import { GOAL_OVER, type AssignmentStatus, type AssignmentView, type CriterionKind, type Goal, type PartState, type WaitKind } from './types'

export const CRITERION_WORD: Record<CriterionKind, string> = { file: '有這個檔案', command: '指令成功', judge: '由驗證者判斷', orders: '工廠的訂單全部完成' }

const WAIT_WORD: Record<WaitKind, string> = { question: '等你回答', permission: '等你允許', error: '等你處理', quota: '等額度恢復', time: '等約定的時間', factory: '等工廠做完' }
export const GOAL_WORD: Record<Exclude<Goal['status'], 'waiting'>, string> = {
  drafting: '草擬條件中', draft: '等你確認條件', queued: '排隊中', running: '執行中', verifying: '驗證中', done: '完成', incomplete: '未完成', stopped: '已停止',
}
export const goalWord = (goal: Pick<Goal, 'status' | 'waiting'>): string => (goal.status === 'waiting' ? WAIT_WORD[goal.waiting?.kind ?? 'question'] : GOAL_WORD[goal.status])

export const PART_WORD: Record<PartState, string> = {
  draft: '還沒開始', waiting: '等前面的項目', blocked: '停住了', going: '進行中', needs: '等你處理', done: '完成', incomplete: '未完成', stopped: '已停止', returned: '被退回', cancelled: '已取消',
}
export const ASSIGNMENT_WORD: Record<AssignmentStatus, string> = { draft: '等你確認', running: '進行中', closing: '寫總結中', over: '結束', replaced: '已換成新的分工', stopped: '已停止' }
/** One that was cancelled is not counted. */
export function doneText({ parts }: Pick<AssignmentView, 'parts'>): string {
  const wanted = parts.filter((p) => p.state !== 'cancelled')
  return `${wanted.filter((p) => p.state === 'done').length}／${wanted.length} 項完成`
}

export const isOver = (goal: Pick<Goal, 'status'>): boolean => GOAL_OVER.includes(goal.status)
/** Nothing goes on with it until its person does something. */
export const needsPerson = (goal: Pick<Goal, 'status' | 'waiting'>): boolean =>
  goal.status === 'draft' || (goal.status === 'waiting' && ['question', 'permission', 'error'].includes(goal.waiting?.kind ?? ''))
