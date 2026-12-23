import { createClient } from '@supabase/supabase-js';

const FALLBACK_URL = 'https://taczbblqatamxuzgvjyi.supabase.co';
const FALLBACK_KEY = 'sb_publishable_7qRZN1uk1wUOMp_I8A1g5g_mhUWC09Q';

function getEnv(name) {
  try {
    return import.meta?.env?.[name] || '';
  } catch {
    return '';
  }
}

const supabaseUrl = getEnv('VITE_SUPABASE_URL') || getEnv('NEXT_PUBLIC_SUPABASE_URL') || FALLBACK_URL;
const supabaseKey =
  getEnv('VITE_SUPABASE_PUBLISHABLE_KEY') ||
  getEnv('VITE_SUPABASE_ANON_KEY') ||
  getEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY') ||
  FALLBACK_KEY;

export const STORAGE_BUCKET = 'printqr-files';

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseKey);

export const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
  : null;
