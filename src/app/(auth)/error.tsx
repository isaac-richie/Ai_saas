'use client'

import { useEffect } from 'react'

export default function AuthError({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => {
    // Never include credentials, query strings or the exception text in diagnostics.
    const category = /loading chunk|dynamically imported module|chunkloaderror/i.test(error.name + ' ' + error.message)
      ? 'asset'
      : 'render'
    console.warn('[Sign in] page unavailable', category, process.env.NEXT_PUBLIC_BUILD_ID)
  }, [error])

  return (
    <div role="alert" className="space-y-4 text-ink-1">
      <h1 className="text-2xl font-semibold">We couldn’t load this page</h1>
      <p>Check your connection and try again. If this keeps happening, reload the page.</p>
      <div className="flex gap-4">
        <button type="button" onClick={reset} className="rounded-xl bg-gold-300 px-4 py-3 text-black">Try again</button>
        <button type="button" onClick={() => window.location.reload()} className="underline">Reload page</button>
      </div>
    </div>
  )
}
