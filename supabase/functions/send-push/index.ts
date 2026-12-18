import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

type PushSub = {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
};

type Prefs = {
  user_id: string;
  tasks_today: boolean;
  tasks_overdue: boolean;
  tasks_upcoming: boolean;
  goals_upcoming: boolean;
  focus_complete: boolean;
  timezone_offset_minutes: number;
};

// Users insert their own subscription rows, so never let the server POST to arbitrary hosts.
function isSafePushEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint);
    const h = u.hostname.toLowerCase();
    if (u.protocol !== 'https:' || u.port && u.port !== '443') return false;
    if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || !h.includes('.')) return false;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(':') || h.startsWith('[')) return false;
    return true;
  } catch {
    return false;
  }
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function getLocalClock(offsetMinutes: number) {
  // JavaScript Date.getTimezoneOffset() returns (UTC - local) in minutes.
  const localMs = Date.now() - (offsetMinutes || 0) * 60_000;
  const d = new Date(localMs);
  const today = d.toISOString().slice(0, 10);
  const tomorrow = new Date(localMs + 86_400_000).toISOString().slice(0, 10);
  const threeDays = new Date(localMs + 3 * 86_400_000).toISOString().slice(0, 10);
  return { today, tomorrow, threeDays, hour: d.getUTCHours() };
}

async function deliverAndLog(
  admin: ReturnType<typeof createClient>,
  sub: PushSub,
  notificationType: string,
  dedupeKey: string,
  payload: { title: string; body: string; url: string; tag: string },
  expiredIds: string[]
): Promise<'sent' | 'failed' | 'expired'> {
  try {
    if (!isSafePushEndpoint(sub.endpoint)) {
      const bad = new Error('Rejected unsafe push endpoint.') as Error & { statusCode: number };
      bad.statusCode = 410; // treat as expired so the row is removed
      throw bad;
    }
    await webpush.sendNotification(
      { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
      JSON.stringify(payload)
    );
    await admin.from('notification_logs').insert({
      user_id: sub.user_id,
      subscription_id: sub.id,
      notification_type: notificationType,
      dedupe_key: dedupeKey,
      status: 'sent',
    });
    return 'sent';
  } catch (err: unknown) {
    const statusCode = (err as { statusCode?: number })?.statusCode;
    const isExpired = statusCode === 404 || statusCode === 410;
    if (isExpired) expiredIds.push(sub.id);
    const message = err instanceof Error ? err.message : String(err);
    await admin.from('notification_logs').insert({
      user_id: sub.user_id,
      subscription_id: sub.id,
      notification_type: notificationType,
      dedupe_key: dedupeKey,
      status: isExpired ? 'expired' : 'failed',
      error_message: message.slice(0, 240),
    });
    return isExpired ? 'expired' : 'failed';
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405);

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const vapidPublicKey = Deno.env.get('VAPID_PUBLIC_KEY');
  const vapidPrivateKey = Deno.env.get('VAPID_PRIVATE_KEY');
  const vapidSubject = Deno.env.get('VAPID_SUBJECT') || 'mailto:pulse.productivity.support@gmail.com';

  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return jsonResponse({ error: 'Supabase environment variables are not configured.' }, 500);
  }
  if (!vapidPublicKey || !vapidPrivateKey) {
    return jsonResponse({ error: 'VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY secrets must be set.' }, 500);
  }

  webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);

  let body: { mode?: string } = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const mode = body.mode || 'test';
  const admin = createClient(supabaseUrl, serviceRoleKey);

  if (mode === 'test') {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) return jsonResponse({ error: 'Unauthorized' }, 401);

    const token = authHeader.slice('Bearer '.length);
    const userClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authHeader } } });
    const { data: { user }, error: userError } = await userClient.auth.getUser(token);
    if (userError || !user) return jsonResponse({ error: 'Invalid session.' }, 401);

    const { data: subs, error: subError } = await admin
      .from('push_subscriptions')
      .select('id, user_id, endpoint, p256dh, auth')
      .eq('user_id', user.id);

    if (subError) return jsonResponse({ error: subError.message }, 500);
    if (!subs?.length) return jsonResponse({ error: 'No active push subscriptions found for this account.' }, 404);

    let sent = 0;
    const expiredIds: string[] = [];
    const stamp = Date.now();

    for (const sub of subs as PushSub[]) {
      const result = await deliverAndLog(
        admin,
        sub,
        'test',
        `test:${stamp}:${sub.id}`,
        {
          title: 'PULSE notifications are active',
          body: 'Your Android/browser push reminders are connected and working.',
          url: './app.html#settings',
          tag: 'pulse-test',
        },
        expiredIds
      );
      if (result === 'sent') sent++;
    }

    if (expiredIds.length) {
      await admin.from('push_subscriptions').delete().in('id', expiredIds);
    }

    return jsonResponse({ success: true, sent, removedExpired: expiredIds.length });
  }

  if (mode === 'reminders') {
    const cronSecret = Deno.env.get('PUSH_CRON_SECRET');
    const providedSecret = req.headers.get('x-cron-secret');
    // Fail closed: without a configured secret nobody may trigger the batch job.
    if (!cronSecret || providedSecret !== cronSecret) {
      return jsonResponse({ error: 'Invalid cron secret.' }, 401);
    }

    const { data: subs, error: subsError } = await admin
      .from('push_subscriptions')
      .select('id, user_id, endpoint, p256dh, auth');

    if (subsError) return jsonResponse({ error: subsError.message }, 500);
    if (!subs?.length) return jsonResponse({ success: true, sent: 0 });

    const typedSubs = subs as PushSub[];
    const userIds = [...new Set(typedSubs.map((s) => s.user_id))];
    const nowIso = new Date().toISOString();

    const [
      { data: prefsRows },
      { data: pendingFocus },
      { data: allTasks },
      { data: allGoals },
    ] = await Promise.all([
      admin.from('notification_preferences').select('*').in('user_id', userIds),
      admin.from('scheduled_focus_alerts').select('*').in('user_id', userIds).eq('sent', false).lte('target_end_at', nowIso),
      admin.from('tasks').select('user_id, title, due_date').in('user_id', userIds).neq('status', 'completed').not('due_date', 'is', null),
      admin.from('goals').select('user_id, title, target_date, progress').in('user_id', userIds).lt('progress', 100).not('target_date', 'is', null),
    ]);

    const prefsByUser = new Map<string, Prefs>();
    for (const row of (prefsRows || []) as Prefs[]) {
      prefsByUser.set(row.user_id, row);
    }

    const expiredIds: string[] = [];
    let sent = 0;

    // 1. Send completed focus/break timer alerts for users who closed the page.
    for (const alert of pendingFocus || []) {
      const prefs = prefsByUser.get(alert.user_id);
      if (prefs && !prefs.focus_complete) {
        await admin.from('scheduled_focus_alerts').update({ sent: true }).eq('id', alert.id);
        continue;
      }
      const userSubs = typedSubs.filter((s) => s.user_id === alert.user_id);
      const isFocus = alert.session_type === 'focus';
      const dedupeKey = `focus:${alert.id}`;
      for (const sub of userSubs) {
        const result = await deliverAndLog(
          admin,
          sub,
          'focus_complete',
          dedupeKey,
          {
            title: isFocus ? 'Focus session complete' : 'Break complete',
            body: isFocus
              ? `Your ${alert.duration_minutes}-minute focus session has finished.`
              : `Your ${alert.duration_minutes}-minute break is over.`,
            url: './app.html#focus',
            tag: `pulse-focus-${alert.id}`,
          },
          expiredIds
        );
        if (result === 'sent') sent++;
      }
      await admin.from('scheduled_focus_alerts').update({ sent: true }).eq('id', alert.id);
    }

    // 2. Send task and goal reminders with per-device deduplication via notification_logs.
    const subIds = typedSubs.map((s) => s.id);
    const { data: recentLogs } = await admin
      .from('notification_logs')
      .select('subscription_id, dedupe_key')
      .in('subscription_id', subIds)
      .eq('status', 'sent')
      .gte('created_at', new Date(Date.now() - 36 * 3600 * 1000).toISOString());

    const sentSet = new Set(
      (recentLogs || []).map((l: { subscription_id: string; dedupe_key: string }) => `${l.subscription_id}:${l.dedupe_key}`)
    );

    for (const sub of typedSubs) {
      const prefs = prefsByUser.get(sub.user_id) || {
        user_id: sub.user_id,
        tasks_today: true,
        tasks_overdue: true,
        tasks_upcoming: true,
        goals_upcoming: true,
        focus_complete: true,
        timezone_offset_minutes: 0,
      };
      const clock = getLocalClock(prefs.timezone_offset_minutes);
      const userTasks = (allTasks || []).filter((t: { user_id: string }) => t.user_id === sub.user_id);
      const userGoals = (allGoals || []).filter((g: { user_id: string }) => g.user_id === sub.user_id);

      const candidates: Array<{
        enabled: boolean;
        type: string;
        dedupeKey: string;
        title: string;
        body: string;
        url: string;
      }> = [];

      const todayTasks = userTasks.filter((t: { due_date: string }) => t.due_date === clock.today);
      if (prefs.tasks_today && clock.hour >= 8 && todayTasks.length > 0) {
        candidates.push({
          enabled: true,
          type: 'tasks_today',
          dedupeKey: `tasks_today:${clock.today}`,
          title: `Today's tasks (${todayTasks.length})`,
          body: todayTasks.length === 1 ? `Due today: ${todayTasks[0].title}` : `${todayTasks.length} tasks are scheduled for today.`,
          url: './app.html#tasks',
        });
      }

      const overdueTasks = userTasks.filter((t: { due_date: string }) => t.due_date < clock.today);
      if (prefs.tasks_overdue && clock.hour >= 10 && overdueTasks.length > 0) {
        candidates.push({
          enabled: true,
          type: 'tasks_overdue',
          dedupeKey: `tasks_overdue:${clock.today}`,
          title: `Overdue tasks (${overdueTasks.length})`,
          body: overdueTasks.length === 1 ? `Overdue: ${overdueTasks[0].title}` : `${overdueTasks.length} tasks are past their due date.`,
          url: './app.html#tasks',
        });
      }

      const upcomingTasks = userTasks.filter((t: { due_date: string }) => t.due_date === clock.tomorrow);
      if (prefs.tasks_upcoming && clock.hour >= 9 && upcomingTasks.length > 0) {
        candidates.push({
          enabled: true,
          type: 'tasks_upcoming',
          dedupeKey: `tasks_upcoming:${clock.today}`,
          title: `Due tomorrow (${upcomingTasks.length})`,
          body: upcomingTasks.length === 1 ? `Upcoming task: ${upcomingTasks[0].title}` : `${upcomingTasks.length} tasks are due tomorrow.`,
          url: './app.html#tasks',
        });
      }

      const upcomingGoals = userGoals.filter(
        (g: { target_date: string }) => g.target_date >= clock.today && g.target_date <= clock.threeDays
      );
      if (prefs.goals_upcoming && clock.hour >= 9 && upcomingGoals.length > 0) {
        candidates.push({
          enabled: true,
          type: 'goals_upcoming',
          dedupeKey: `goals_upcoming:${clock.today}`,
          title: `Goal deadline approaching`,
          body: upcomingGoals.length === 1 ? `${upcomingGoals[0].title} (${upcomingGoals[0].target_date})` : `${upcomingGoals.length} goals have upcoming target dates.`,
          url: './app.html#goals',
        });
      }

      for (const item of candidates) {
        if (!item.enabled) continue;
        if (sentSet.has(`${sub.id}:${item.dedupeKey}`)) continue;
        const result = await deliverAndLog(
          admin,
          sub,
          item.type,
          item.dedupeKey,
          {
            title: item.title,
            body: item.body,
            url: item.url,
            tag: `pulse-${item.type}`,
          },
          expiredIds
        );
        if (result === 'sent') {
          sent++;
          sentSet.add(`${sub.id}:${item.dedupeKey}`);
        }
      }
    }

    if (expiredIds.length) {
      await admin.from('push_subscriptions').delete().in('id', expiredIds);
    }

    return jsonResponse({ success: true, sent, removedExpired: expiredIds.length });
  }

  return jsonResponse({ error: 'Unsupported mode.' }, 400);
});
