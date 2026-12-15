// Before signing out: stop this device receiving the account's push reminders and drop device-local timer state.
const TIMER_STORAGE_KEY = 'pulse-timer';

export async function releaseDevice(supabase, userId) {
  try { localStorage.removeItem(TIMER_STORAGE_KEY); } catch {}
  try {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
    const reg = await Promise.race([
      navigator.serviceWorker.getRegistration('./'),
      new Promise(resolve => setTimeout(() => resolve(null), 2000))
    ]);
    const sub = await reg?.pushManager?.getSubscription();
    if (!sub) return;
    const endpoint = sub.endpoint;
    let query = supabase.from('push_subscriptions').delete().eq('endpoint', endpoint);
    if (userId) query = query.eq('user_id', userId);
    await query;
    await sub.unsubscribe();
  } catch {
    // Best effort: signing out must never be blocked by push cleanup.
  }
}
