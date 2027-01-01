export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { observeProviders } = await import('./core/services/health/observe');
    observeProviders();
  }
}
