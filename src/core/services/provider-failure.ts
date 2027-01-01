/** Keep provider details private. A bare 429 is not evidence of exhausted credits. */
export function providerFailure(error: unknown) {
  const e = error as { status?: number; message?: string; code?: string; type?: string;
    error?: { code?: string; type?: string; message?: string } } | null
  const details = [e?.code, e?.type, e?.message, e?.error?.code, e?.error?.type, e?.error?.message].join(" ")
  if (/quota_exceeded|insufficient_credits|no credits remaining|credit_balance_exhausted|insufficient_quota|exceeded your current quota|billing_hard_limit_reached/i.test(details)) return "quota"
  return e?.status === 429 ? "throttled" : "unavailable"
}

export function quotaOperation(error:unknown, fallback:string){
  const e=error as {code?:string;error?:{code?:string}}|null
  return (e?.code??e?.error?.code)==='credit_balance_exhausted'?'Prepaid balance exhausted':fallback
}
