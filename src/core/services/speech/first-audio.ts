/** Bound time to first audio without cancelling a healthy stream mid-reply.
 * The caller's signal still owns cancellation and the overall deadline. */
export async function firstAudio(
  open: (signal: AbortSignal) => Promise<ReadableStream<Uint8Array> | null>,
  lifetime: AbortSignal,
  startMs: number,
) {
  const startup = new AbortController()
  const timer = setTimeout(() => startup.abort(), startMs)
  const signal = AbortSignal.any([startup.signal, lifetime])
  try {
    const stream = await open(signal)
    if (!stream) throw Error("Empty voice")
    const reader = stream.getReader()
    let first = await reader.read()
    while (!first.done && !first.value.length) first = await reader.read()
    if (first.done) throw Error("Empty voice")
    signal.throwIfAborted()
    const head = first.value
    return new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(head) },
      async pull(controller) {
        const next = await reader.read()
        if (next.done) controller.close()
        else controller.enqueue(next.value)
      },
      cancel(reason) { return reader.cancel(reason) },
    })
  } finally {
    clearTimeout(timer)
  }
}
