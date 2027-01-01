import { balance } from './metrics';

export async function readBalance(provider: 'Kie' | 'ElevenLabs') {
  const kie = provider === 'Kie';
  const key = kie ? process.env.KIE_AI_API_KEY : process.env.ELEVENLABS_API_KEY;
  const configured = Number(kie ? process.env.KIE_LOW_CREDITS : process.env.ELEVEN_LOW_CHARACTERS);
  const threshold = Number.isFinite(configured) && configured >= 0 ? configured : kie ? 250 : 5000;
  if (!key) return { provider, threshold, result: null, message: 'Key missing' };
  try {
    const response = await fetch(
      kie
        ? 'https://api.kie.ai/api/v1/chat/credit'
        : 'https://api.elevenlabs.io/v1/user/subscription',
      {
        headers: kie ? { Authorization: 'Bearer ' + key } : { 'xi-api-key': key },
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.timeout(4500),
      }
    );
    if (response.status===401 || response.status===403) return {provider,threshold,result:null,message:'Check key or permissions'}
    if (response.status===429) return {provider,threshold,result:null,message:'Balance check rate limited'}
    const result = response.ok ? balance(provider, await response.json(), threshold) : null;
    if (result) {
      if (result.low) console.warn('[AI health] low balance', provider);
      return {
        provider,
        threshold,
        result,
        message: result.low ? 'Low balance' : 'Above threshold',
      };
    }
  } catch {}
  return { provider, threshold, result: null, message: 'Balance unavailable' };
}
