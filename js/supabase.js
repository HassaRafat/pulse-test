// Add your Supabase project values in config.js (copy config.example.js first).
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY, VAPID_PUBLIC_KEY } from './config.js';

export const configured = Boolean(
  SUPABASE_URL &&
  SUPABASE_ANON_KEY &&
  !SUPABASE_URL.includes('YOUR_PROJECT') &&
  !SUPABASE_ANON_KEY.includes('YOUR_ANON')
);

export const pushConfigured = Boolean(
  VAPID_PUBLIC_KEY &&
  !VAPID_PUBLIC_KEY.includes('YOUR_VAPID')
);

export { VAPID_PUBLIC_KEY };
export const supabase = configured ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;
