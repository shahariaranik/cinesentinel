-- =============================================================================
-- CineSentinel: Migration 002 - Backend 1-Minute Scheduler via pg_cron + pg_net
-- =============================================================================
-- Prerequisites in Supabase:
-- 1. Enable extensions: pg_cron and pg_net (Dashboard -> Database -> Extensions).
-- 2. Store your project URL and MONITOR_CRON_SECRET in Supabase Vault:
--    SELECT vault.create_secret('https://<project-ref>.supabase.co', 'cinesentinel_supabase_url');
--    SELECT vault.create_secret('<your-monitor-cron-secret>', 'cinesentinel_cron_secret');
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;

-- Function invoked every minute by pg_cron to trigger the monitor-run Edge Function
CREATE OR REPLACE FUNCTION public.invoke_monitor_scheduler()
RETURNS void AS $$
DECLARE
  v_url TEXT;
  v_secret TEXT;
BEGIN
  SELECT decrypted_secret INTO v_url
  FROM vault.decrypted_secrets
  WHERE name = 'cinesentinel_supabase_url'
  LIMIT 1;

  SELECT decrypted_secret INTO v_secret
  FROM vault.decrypted_secrets
  WHERE name = 'cinesentinel_cron_secret'
  LIMIT 1;

  IF v_url IS NULL OR v_secret IS NULL THEN
    RAISE NOTICE 'CineSentinel scheduler skipped: Vault secrets cinesentinel_supabase_url or cinesentinel_cron_secret not configured.';
    RETURN;
  END IF;

  PERFORM net.http_post(
    url := v_url || '/functions/v1/monitor-run',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', v_secret
    ),
    body := jsonb_build_object('source', 'pg_cron', 'triggered_at', NOW())
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Schedule every 1 minute (idempotent unschedule + schedule)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'cinesentinel-monitor-1m') THEN
    PERFORM cron.unschedule('cinesentinel-monitor-1m');
  END IF;
END $$;

SELECT cron.schedule(
  'cinesentinel-monitor-1m',
  '* * * * *',
  $$SELECT public.invoke_monitor_scheduler();$$
);
