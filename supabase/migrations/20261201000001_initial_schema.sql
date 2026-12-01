-- =============================================================================
-- CineSentinel: Star Cineplex Movie Ticket Availability Monitor
-- Migration 001: Core Schema, Indexes, Triggers, and Row-Level Security
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- -----------------------------------------------------------------------------
-- 1. Profiles & Application Settings
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT,
  full_name TEXT,
  timezone TEXT NOT NULL DEFAULT 'Asia/Dhaka',
  date_format TEXT NOT NULL DEFAULT 'YYYY-MM-DD HH:mm',
  theme TEXT NOT NULL DEFAULT 'dark',
  language TEXT NOT NULL DEFAULT 'en',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.app_settings (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  app_name TEXT NOT NULL DEFAULT 'CineSentinel',
  global_monitoring_paused BOOLEAN NOT NULL DEFAULT FALSE,
  default_interval_minutes INTEGER NOT NULL DEFAULT 1 CHECK (default_interval_minutes >= 1 AND default_interval_minutes <= 1440),
  default_timeout_ms INTEGER NOT NULL DEFAULT 15000 CHECK (default_timeout_ms >= 3000 AND default_timeout_ms <= 60000),
  default_max_retries INTEGER NOT NULL DEFAULT 3 CHECK (default_max_retries >= 0 AND default_max_retries <= 10),
  monitoring_concurrency INTEGER NOT NULL DEFAULT 3 CHECK (monitoring_concurrency >= 1 AND monitoring_concurrency <= 10),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 2. Monitors & Monitor Configuration
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.monitors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  movie_name TEXT NOT NULL,
  target_url TEXT NOT NULL DEFAULT 'https://starcineplex.com/',
  movie_identifier TEXT,
  movie_slug TEXT,
  poster_url TEXT,
  banner_url TEXT,
  synopsis TEXT,
  status TEXT NOT NULL DEFAULT 'idle' CHECK (
    status IN (
      'idle',
      'monitoring',
      'movie_not_found',
      'movie_found',
      'upcoming',
      'showtimes_found',
      'booking_available',
      'error',
      'paused'
    )
  ),
  booking_status TEXT NOT NULL DEFAULT 'unavailable' CHECK (
    booking_status IN ('unavailable', 'potential', 'available')
  ),
  is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  priority TEXT NOT NULL DEFAULT 'high' CHECK (priority IN ('low', 'normal', 'high', 'critical')),
  interval_minutes INTEGER NOT NULL DEFAULT 1 CHECK (interval_minutes >= 1 AND interval_minutes <= 1440),
  release_date DATE,
  local_release_date DATE,
  official_movie_url TEXT,
  official_booking_url TEXT,
  started_at TIMESTAMPTZ,
  last_checked_at TIMESTAMPTZ,
  last_success_at TIMESTAMPTZ,
  next_check_at TIMESTAMPTZ,
  last_changed_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_monitors_user_id ON public.monitors(user_id);
CREATE INDEX idx_monitors_active_next_check ON public.monitors(is_enabled, next_check_at) WHERE is_enabled = TRUE;

CREATE TABLE IF NOT EXISTS public.monitor_configs (
  monitor_id UUID PRIMARY KEY REFERENCES public.monitors(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  detection_rules JSONB NOT NULL DEFAULT '{
    "matchBySlug": true,
    "matchByTitle": true,
    "requireOnlineSales": true,
    "requirePositiveSeats": true,
    "ignoreCancelledShows": true,
    "preferredVenues": []
  }'::jsonb,
  request_timeout_ms INTEGER NOT NULL DEFAULT 15000,
  max_retries INTEGER NOT NULL DEFAULT 3,
  retry_backoff_ms INTEGER NOT NULL DEFAULT 1000,
  enabled_channels TEXT[] NOT NULL DEFAULT ARRAY['web_push', 'email', 'telegram'],
  alert_on_events TEXT[] NOT NULL DEFAULT ARRAY[
    'movie_first_detected',
    'movie_details_updated',
    'release_date_announced',
    'show_schedule_first_detected',
    'showtimes_updated',
    'booking_availability_detected',
    'booking_link_detected',
    'monitoring_error',
    'monitoring_recovered'
  ],
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 3. Execution Locking, Snapshots, Logs, Health & Events
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.monitor_locks (
  monitor_id UUID PRIMARY KEY REFERENCES public.monitors(id) ON DELETE CASCADE,
  locked_by TEXT NOT NULL,
  locked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS public.monitor_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  monitor_id UUID NOT NULL REFERENCES public.monitors(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  content_hash TEXT NOT NULL,
  detected_stage TEXT NOT NULL,
  venues_count INTEGER NOT NULL DEFAULT 0,
  dates_count INTEGER NOT NULL DEFAULT 0,
  shows_count INTEGER NOT NULL DEFAULT 0,
  bookable_shows_count INTEGER NOT NULL DEFAULT 0,
  normalized_data JSONB NOT NULL,
  raw_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_snapshots_monitor_created ON public.monitor_snapshots(monitor_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.monitor_execution_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  monitor_id UUID NOT NULL REFERENCES public.monitors(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('success', 'error', 'skipped_locked')),
  duration_ms INTEGER NOT NULL DEFAULT 0,
  http_status INTEGER,
  error_message TEXT,
  changes_detected BOOLEAN NOT NULL DEFAULT FALSE,
  snapshot_id UUID REFERENCES public.monitor_snapshots(id) ON DELETE SET NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_exec_logs_monitor_started ON public.monitor_execution_logs(monitor_id, started_at DESC);
CREATE INDEX idx_exec_logs_user_started ON public.monitor_execution_logs(user_id, started_at DESC);

CREATE TABLE IF NOT EXISTS public.monitoring_health (
  monitor_id UUID PRIMARY KEY REFERENCES public.monitors(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  total_checks INTEGER NOT NULL DEFAULT 0,
  successful_checks INTEGER NOT NULL DEFAULT 0,
  failed_checks INTEGER NOT NULL DEFAULT 0,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  avg_response_ms NUMERIC(10, 2) NOT NULL DEFAULT 0,
  last_status TEXT NOT NULL DEFAULT 'healthy' CHECK (last_status IN ('healthy', 'degraded', 'failing')),
  last_error TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.detected_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  monitor_id UUID NOT NULL REFERENCES public.monitors(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL CHECK (
    event_type IN (
      'movie_first_detected',
      'movie_details_updated',
      'release_date_announced',
      'show_schedule_first_detected',
      'showtimes_updated',
      'booking_availability_detected',
      'booking_link_detected',
      'monitoring_error',
      'monitoring_recovered',
      'monitoring_stopped',
      'monitoring_resumed'
    )
  ),
  severity TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'high', 'critical')),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  previous_state JSONB,
  new_state JSONB,
  dedup_key TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_events_user_created ON public.detected_events(user_id, created_at DESC);
CREATE INDEX idx_events_monitor_dedup ON public.detected_events(monitor_id, dedup_key, created_at DESC);

-- -----------------------------------------------------------------------------
-- 4. Notifications: Preferences, Providers, Secrets, Push Subscriptions & Queue
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notification_preferences (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  quiet_hours_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  quiet_hours_start TIME NOT NULL DEFAULT '01:00:00',
  quiet_hours_end TIME NOT NULL DEFAULT '07:00:00',
  bypass_quiet_hours_for_booking BOOLEAN NOT NULL DEFAULT TRUE,
  timezone TEXT NOT NULL DEFAULT 'Asia/Dhaka',
  duplicate_suppression_minutes INTEGER NOT NULL DEFAULT 30 CHECK (duplicate_suppression_minutes >= 0),
  repeat_alerts_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  repeat_interval_minutes INTEGER NOT NULL DEFAULT 15 CHECK (repeat_interval_minutes >= 1),
  min_priority TEXT NOT NULL DEFAULT 'info' CHECK (min_priority IN ('info', 'high', 'critical')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.notification_providers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('web_push', 'email', 'telegram', 'whatsapp', 'sms')),
  is_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  is_configured BOOLEAN NOT NULL DEFAULT FALSE,
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_tested_at TIMESTAMPTZ,
  last_test_status TEXT CHECK (last_test_status IN ('success', 'failed')),
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, channel)
);

-- Separate table for sensitive tokens (bot tokens, API keys) that is NEVER
-- directly selectable by the anon/authenticated client; accessed via RPC for
-- masked status or service_role in Edge Functions.
CREATE TABLE IF NOT EXISTS public.notification_provider_secrets (
  provider_id UUID PRIMARY KEY REFERENCES public.notification_providers(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  secret_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_push_subs_user_active ON public.push_subscriptions(user_id, is_active) WHERE is_active = TRUE;

CREATE TABLE IF NOT EXISTS public.notification_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  monitor_id UUID REFERENCES public.monitors(id) ON DELETE SET NULL,
  event_id UUID REFERENCES public.detected_events(id) ON DELETE SET NULL,
  channel TEXT NOT NULL CHECK (channel IN ('web_push', 'email', 'telegram', 'whatsapp', 'sms')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'retrying', 'sent', 'delivered', 'failed')),
  priority TEXT NOT NULL DEFAULT 'info' CHECK (priority IN ('info', 'high', 'critical')),
  payload JSONB NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  next_retry_at TIMESTAMPTZ,
  provider_message_id TEXT,
  error_message TEXT,
  sent_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_notif_jobs_user_created ON public.notification_jobs(user_id, created_at DESC);
CREATE INDEX idx_notif_jobs_pending ON public.notification_jobs(status, next_retry_at) WHERE status IN ('pending', 'retrying');

CREATE TABLE IF NOT EXISTS public.notification_delivery_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES public.notification_jobs(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  channel TEXT NOT NULL,
  status TEXT NOT NULL,
  http_status INTEGER,
  provider_response JSONB,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_notif_logs_job ON public.notification_delivery_logs(job_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- 5. Row-Level Security (RLS)
-- -----------------------------------------------------------------------------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monitors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monitor_configs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monitor_locks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monitor_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monitor_execution_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monitoring_health ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.detected_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_providers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_provider_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_delivery_logs ENABLE ROW LEVEL SECURITY;

-- User-owned policies
CREATE POLICY "Users manage own profile" ON public.profiles FOR ALL USING (auth.uid() = id) WITH CHECK (auth.uid() = id);
CREATE POLICY "Users manage own app_settings" ON public.app_settings FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users manage own monitors" ON public.monitors FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users manage own monitor_configs" ON public.monitor_configs FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users read own snapshots" ON public.monitor_snapshots FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users read own execution_logs" ON public.monitor_execution_logs FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users read own monitoring_health" ON public.monitoring_health FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users read own detected_events" ON public.detected_events FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Users manage own notification_preferences" ON public.notification_preferences FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users manage own notification_providers" ON public.notification_providers FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
-- Secrets: users can INSERT/UPDATE/DELETE their own secrets, but CANNOT SELECT raw secret_payload from client
CREATE POLICY "Users write own provider_secrets" ON public.notification_provider_secrets FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users update own provider_secrets" ON public.notification_provider_secrets FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users delete own provider_secrets" ON public.notification_provider_secrets FOR DELETE USING (auth.uid() = user_id);
CREATE POLICY "Users manage own push_subscriptions" ON public.push_subscriptions FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users manage own notification_jobs" ON public.notification_jobs FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users read own notification_delivery_logs" ON public.notification_delivery_logs FOR SELECT USING (auth.uid() = user_id);

-- monitor_locks: service_role only (no client policies)

-- -----------------------------------------------------------------------------
-- 6. Helper Functions & Triggers
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_profiles_updated_at BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER trg_app_settings_updated_at BEFORE UPDATE ON public.app_settings FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER trg_monitors_updated_at BEFORE UPDATE ON public.monitors FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER trg_monitor_configs_updated_at BEFORE UPDATE ON public.monitor_configs FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER trg_notif_prefs_updated_at BEFORE UPDATE ON public.notification_preferences FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER trg_notif_providers_updated_at BEFORE UPDATE ON public.notification_providers FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE TRIGGER trg_notif_jobs_updated_at BEFORE UPDATE ON public.notification_jobs FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- Secure RPC to upsert provider secrets without exposing them via SELECT
CREATE OR REPLACE FUNCTION public.save_provider_secret(
  p_channel TEXT,
  p_config JSONB,
  p_secret_payload JSONB,
  p_is_enabled BOOLEAN DEFAULT TRUE
)
RETURNS UUID AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_provider_id UUID;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  INSERT INTO public.notification_providers (user_id, channel, is_enabled, is_configured, config)
  VALUES (v_user_id, p_channel, p_is_enabled, TRUE, COALESCE(p_config, '{}'::jsonb))
  ON CONFLICT (user_id, channel) DO UPDATE
    SET is_enabled = EXCLUDED.is_enabled,
        is_configured = TRUE,
        config = EXCLUDED.config,
        updated_at = NOW()
  RETURNING id INTO v_provider_id;

  IF p_secret_payload IS NOT NULL AND p_secret_payload <> '{}'::jsonb THEN
    INSERT INTO public.notification_provider_secrets (provider_id, user_id, secret_payload)
    VALUES (v_provider_id, v_user_id, p_secret_payload)
    ON CONFLICT (provider_id) DO UPDATE
      SET secret_payload = public.notification_provider_secrets.secret_payload || EXCLUDED.secret_payload,
          updated_at = NOW();
  END IF;

  RETURN v_provider_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Seed default settings + Avengers: Doomsday monitor on user signup
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
DECLARE
  v_monitor_id UUID;
BEGIN
  INSERT INTO public.profiles (id, email, full_name)
  VALUES (NEW.id, NEW.email, COALESCE(NEW.raw_user_meta_data->>'full_name', split_part(NEW.email, '@', 1)))
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.app_settings (user_id)
  VALUES (NEW.id)
  ON CONFLICT (user_id) DO NOTHING;

  INSERT INTO public.notification_preferences (user_id)
  VALUES (NEW.id)
  ON CONFLICT (user_id) DO NOTHING;

  -- Seed default notification providers
  INSERT INTO public.notification_providers (user_id, channel, is_enabled, is_configured, config)
  VALUES
    (NEW.id, 'web_push', FALSE, FALSE, '{}'::jsonb),
    (NEW.id, 'email', TRUE, NEW.email IS NOT NULL, jsonb_build_object('recipient_email', NEW.email)),
    (NEW.id, 'telegram', FALSE, FALSE, '{}'::jsonb),
    (NEW.id, 'whatsapp', FALSE, FALSE, '{}'::jsonb),
    (NEW.id, 'sms', FALSE, FALSE, '{}'::jsonb)
  ON CONFLICT (user_id, channel) DO NOTHING;

  -- Seed primary Avengers: Doomsday monitor
  INSERT INTO public.monitors (
    user_id,
    movie_name,
    target_url,
    movie_identifier,
    movie_slug,
    status,
    booking_status,
    is_enabled,
    priority,
    interval_minutes,
    official_movie_url,
    started_at,
    next_check_at
  )
  VALUES (
    NEW.id,
    'Avengers: Doomsday',
    'https://starcineplex.com/movies/avengers-doomsday',
    '644a3bb9-0dca-4b45-87b4-f86c90936dc5',
    'avengers-doomsday',
    'monitoring',
    'unavailable',
    TRUE,
    'critical',
    1,
    'https://starcineplex.com/movies/avengers-doomsday',
    NOW(),
    NOW()
  )
  RETURNING id INTO v_monitor_id;

  INSERT INTO public.monitor_configs (monitor_id, user_id)
  VALUES (v_monitor_id, NEW.id);

  INSERT INTO public.monitoring_health (monitor_id, user_id)
  VALUES (v_monitor_id, NEW.id);

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();
