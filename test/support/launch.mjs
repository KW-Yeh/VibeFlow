import assert from 'node:assert/strict'

const columns = ['backlog', 'in_progress', 'done']
const findTask = (core, id) => columns.flatMap((c) => core.handlers['vibeflow:getState']().board[c]).find((t) => t.id === id)

export async function settle(check, what) {
  for (let i = 0; i < 300; i++) {
    if (await check()) return
    await new Promise((r) => setTimeout(r, 25))
  }
  assert.fail(`timed out waiting for ${what}`)
}

/** `agents:dispatch` answers once the card is In Progress; this also waits for its agent to start or the card to come back. */
export async function dispatched(core, input) {
  const result = await core.handlers['agents:dispatch'](input)
  await settle(async () => (await core.handlers['agents:runningIds']()).includes(input.taskId) || Boolean(findTask(core, input.taskId)?.launchError),
    `card ${input.taskId} to launch`)
  return { ...result, task: findTask(core, input.taskId) }
}

/** `pipeline:start` answers before its first stage launches; this waits until that stage runs, waits for a slot or stops at a gate. */
export async function flowStarted(core, input) {
  const result = await core.handlers['pipeline:start'](input)
  await settle(() => {
    const p = findTask(core, input.taskId)?.pipeline
    return !p || p.phase !== 'running' || Boolean(p.history.at(-1)?.launchedAt)
  }, `card ${input.taskId}'s first stage to launch`)
  return result
}
