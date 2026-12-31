/* How long the graphics card works on a frame. The time between frames cannot say: it waits for the display. */

const TIME_ELAPSED = 0x88bf, DISJOINT = 0x8fbb

export interface GpuTimer {
  begin(): void
  end(): void
  /** Mean milliseconds of the frames finished since the last call; null when none are known, or the browser does not tell. */
  take(): number | null
}

export function createGpuTimer(gl: WebGL2RenderingContext): GpuTimer {
  const known = gl.getExtension('EXT_disjoint_timer_query_webgl2') !== null
  const waiting: WebGLQuery[] = []
  let open = false, total = 0, frames = 0
  return {
    begin() {
      // Answers come some frames later; with many outstanding the card is behind and more would not help.
      if (!known || open || waiting.length > 8) return
      const query = gl.createQuery()
      if (!query) return
      gl.beginQuery(TIME_ELAPSED, query)
      waiting.push(query)
      open = true
    },
    end() {
      if (!open) return
      gl.endQuery(TIME_ELAPSED)
      open = false
      const broken = gl.getParameter(DISJOINT) as boolean
      while (waiting.length && gl.getQueryParameter(waiting[0], gl.QUERY_RESULT_AVAILABLE)) {
        const query = waiting.shift()!
        if (!broken) { total += gl.getQueryParameter(query, gl.QUERY_RESULT) as number; frames++ }
        gl.deleteQuery(query)
      }
    },
    take() {
      const mean = frames ? total / frames / 1e6 : null
      total = frames = 0
      return mean
    },
  }
}
