-- Migration: Web Push subscriptions, per-type notification preferences, scheduled focus alerts, and delivery logs.
-- Safe to run on an existing PULSE Supabase database without modifying existing user data.

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists push_subscriptions_user_idx on public.push_subscriptions(user_id);

alter table public.push_subscriptions enable row level security;

drop policy if exists "Users manage own push subscriptions" on public.push_subscriptions;
create policy "Users manage own push subscriptions" on public.push_subscriptions
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

grant select, insert, update, delete on public.push_subscriptions to authenticated;

-- Per-user notification type preferences and timezone offset for morning/daily reminders.
create table if not exists public.notification_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  tasks_today boolean not null default true,
  tasks_overdue boolean not null default true,
  tasks_upcoming boolean not null default true,
  goals_upcoming boolean not null default true,
  focus_complete boolean not null default true,
  timezone_offset_minutes integer not null default 0,
  updated_at timestamptz not null default now()
);

alter table public.notification_preferences enable row level security;

drop policy if exists "Users manage own notification preferences" on public.notification_preferences;
create policy "Users manage own notification preferences" on public.notification_preferences
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

grant select, insert, update, delete on public.notification_preferences to authenticated;

-- Pending focus/break completion alerts so closed tabs still receive a server push when the timer ends.
create table if not exists public.scheduled_focus_alerts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  session_type text not null default 'focus' check (session_type in ('focus', 'break')),
  duration_minutes integer not null check (duration_minutes between 1 and 240),
  target_end_at timestamptz not null,
  sent boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists scheduled_focus_alerts_pending_idx
  on public.scheduled_focus_alerts(sent, target_end_at)
  where sent = false;

alter table public.scheduled_focus_alerts enable row level security;

drop policy if exists "Users manage own scheduled focus alerts" on public.scheduled_focus_alerts;
create policy "Users manage own scheduled focus alerts" on public.scheduled_focus_alerts
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

grant select, insert, update, delete on public.scheduled_focus_alerts to authenticated;

-- Delivery log to prevent duplicate reminders and track push delivery status.
create table if not exists public.notification_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subscription_id uuid references public.push_subscriptions(id) on delete set null,
  notification_type text not null,
  dedupe_key text not null,
  status text not null check (status in ('sent', 'failed', 'expired')),
  error_message text,
  created_at timestamptz not null default now()
);

create unique index if not exists notification_logs_sub_dedupe_idx
  on public.notification_logs(subscription_id, dedupe_key)
  where subscription_id is not null and status = 'sent';

create index if not exists notification_logs_user_idx
  on public.notification_logs(user_id, created_at desc);

alter table public.notification_logs enable row level security;

drop policy if exists "Users can view own notification logs" on public.notification_logs;
create policy "Users can view own notification logs" on public.notification_logs
  for select using (auth.uid() = user_id);

grant select on public.notification_logs to authenticated;

-- Ensure Edge Functions running with service_role can read/write push tables and read due tasks/goals.
grant usage on schema public to service_role;
grant all on public.push_subscriptions, public.notification_preferences, public.scheduled_focus_alerts, public.notification_logs to service_role;
grant select on public.tasks, public.goals to service_role;
