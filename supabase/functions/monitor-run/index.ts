// =============================================================================
// CineSentinel: Edge Function `monitor-run`
// Triggered every 1 minute by pg_cron OR manually by authenticated user.
// =============================================================================
import {
  computeSnapshotHash,
  detectMeaningfulChanges,
  fetchStarCineplexCatalog,
  normalizeStarCineplexData,
  type NormalizedSnapshot,
} from "../_shared/monitor-engine.ts";
import {
  buildNotificationPayload,
  isWithinQuietHours,
  type NotificationChannel,
} from "../_shared/notifications.ts";
import { createServiceClient, dispatchNotificationJob } from "../_shared/dispatch.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const supabase = createServiceClient();
  const cronSecret = Deno.env.get("MONITOR_CRON_SECRET");
  const reqCronSecret = req.headers.get("x-cron-secret");
  const authHeader = req.headers.get("Authorization");

  let authorizedUserId: string | null = null;
  const isCron = Boolean(cronSecret && reqCronSecret && reqCronSecret === cronSecret);

  if (!isCron) {
    if (!authHeader?.startsWith("Bearer ")) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const token = authHeader.replace("Bearer ", "");
    const { data: userData, error: userErr } = await supabase.auth.getUser(token);
    if (userErr || !userData.user) {
      return new Response(JSON.stringify({ error: "Invalid token" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    authorizedUserId = userData.user.id;
  }

  let body: { monitorId?: string; force?: boolean } = {};
  try {
    body = await req.json();
  } catch {
    // empty body is fine
  }

  const nowIso = new Date().toISOString();

  let query = supabase
    .from("monitors")
    .select("*, monitor_configs(*)")
    .eq("is_enabled", true);

  if (authorizedUserId) query = query.eq("user_id", authorizedUserId);
  if (body.monitorId) query = query.eq("id", body.monitorId);
  else if (!body.force) query = query.or(`next_check_at.is.null,next_check_at.lte.${nowIso}`);

  const { data: monitors, error: monErr } = await query;
  if (monErr) {
    return new Response(JSON.stringify({ error: monErr.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  if (!monitors || monitors.length === 0) {
    return new Response(JSON.stringify({ processed: 0, message: "No due monitors" }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const userIds = Array.from(new Set(monitors.map((m) => m.user_id)));
  const { data: appSettingsList } = await supabase
    .from("app_settings")
    .select("user_id, global_monitoring_paused")
    .in("user_id", userIds);

  const pausedUsers = new Set(
    (appSettingsList ?? []).filter((s) => s.global_monitoring_paused).map((s) => s.user_id)
  );

  const activeMonitors = monitors.filter((m) => body.force || !pausedUsers.has(m.user_id));
  if (activeMonitors.length === 0) {
    return new Response(JSON.stringify({ processed: 0, message: "Monitoring globally paused" }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const fetchStart = Date.now();
  let catalog: Awaited<ReturnType<typeof fetchStarCineplexCatalog>> | null = null;
  let fetchError: string | null = null;

  try {
    catalog = await fetchStarCineplexCatalog({ timeoutMs: 15000, maxRetries: 2, backoffMs: 800 });
  } catch (err) {
    fetchError = err instanceof Error ? err.message : String(err);
  }
  const fetchDurationMs = Date.now() - fetchStart;

  const results: Array<{ monitorId: string; status: string; eventsCreated: number }> = [];

  for (const monitor of activeMonitors) {
    const lockId = crypto.randomUUID();
    const lockExpiry = new Date(Date.now() + 55_000).toISOString();

    await supabase.from("monitor_locks").delete().eq("monitor_id", monitor.id).lt("expires_at", nowIso);

    const { error: lockErr } = await supabase.from("monitor_locks").insert({
      monitor_id: monitor.id,
      locked_by: lockId,
      locked_at: nowIso,
      expires_at: lockExpiry,
    });

    if (lockErr) {
      await supabase.from("monitor_execution_logs").insert({
        monitor_id: monitor.id,
        user_id: monitor.user_id,
        status: "skipped_locked",
        duration_ms: 0,
        changes_detected: false,
      });
      results.push({ monitorId: monitor.id, status: "skipped_locked", eventsCreated: 0 });
      continue;
    }

    try {
      const nextCheck = new Date(Date.now() + (monitor.interval_minutes || 1) * 60_000).toISOString();

      if (fetchError || !catalog) {
        await supabase
          .from("monitors")
          .update({
            status: "error",
            last_checked_at: nowIso,
            next_check_at: nextCheck,
            last_error: fetchError ?? "Unknown fetch error",
          })
          .eq("id", monitor.id);

        await supabase.from("monitor_execution_logs").insert({
          monitor_id: monitor.id,
          user_id: monitor.user_id,
          status: "error",
          duration_ms: fetchDurationMs,
          error_message: fetchError,
          changes_detected: false,
        });

        await updateHealth(supabase, monitor.id, monitor.user_id, false, fetchDurationMs, fetchError);
        results.push({ monitorId: monitor.id, status: "error", eventsCreated: 0 });
        continue;
      }

      const snapshot = normalizeStarCineplexData(catalog.movies, catalog.shows, catalog.venues, {
        id: monitor.id,
        movieName: monitor.movie_name,
        movieIdentifier: monitor.movie_identifier,
        movieSlug: monitor.movie_slug,
        targetUrl: monitor.target_url,
      });
      const contentHash = await computeSnapshotHash(snapshot);

      const { data: prevRow } = await supabase
        .from("monitor_snapshots")
        .select("id, content_hash, normalized_data")
        .eq("monitor_id", monitor.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      const prevSnapshot = (prevRow?.normalized_data as NormalizedSnapshot | undefined) ?? null;
      const hashChanged = !prevRow || prevRow.content_hash !== contentHash;

      let snapshotId = prevRow?.id ?? null;
      if (hashChanged) {
        const { data: newSnap } = await supabase
          .from("monitor_snapshots")
          .insert({
            monitor_id: monitor.id,
            user_id: monitor.user_id,
            content_hash: contentHash,
            detected_stage: snapshot.stage,
            venues_count: snapshot.venues.length,
            dates_count: snapshot.dates.length,
            shows_count: snapshot.shows.length,
            bookable_shows_count: snapshot.bookableShowsCount,
            normalized_data: snapshot,
          })
          .select("id")
          .single();
        snapshotId = newSnap?.id ?? snapshotId;
      }

      const changes = detectMeaningfulChanges(prevSnapshot, snapshot, monitor.movie_name);

      if (monitor.status === "error") {
        changes.push({
          eventType: "monitoring_recovered",
          severity: "info",
          title: `Monitoring recovered for ${monitor.movie_name}`,
          description: `Star Cineplex API responded normally (${fetchDurationMs}ms).`,
          dedupKey: `recovered:${monitor.id}:${nowIso.slice(0, 13)}`,
          payload: { movieTitle: monitor.movie_name },
        });
      }

      await supabase
        .from("monitors")
        .update({
          status: snapshot.stage,
          booking_status: snapshot.bookingStatus,
          movie_identifier: snapshot.movieId ?? monitor.movie_identifier,
          movie_slug: snapshot.slug ?? monitor.movie_slug,
          poster_url: snapshot.posterUrl ?? monitor.poster_url,
          banner_url: snapshot.bannerUrl ?? monitor.banner_url,
          synopsis: snapshot.synopsis ?? monitor.synopsis,
          release_date: snapshot.releaseDate ?? monitor.release_date,
          local_release_date: snapshot.localReleaseDate ?? monitor.local_release_date,
          official_movie_url: snapshot.officialMovieUrl ?? monitor.official_movie_url,
          official_booking_url: snapshot.officialBookingUrl ?? monitor.official_booking_url,
          last_checked_at: nowIso,
          last_success_at: nowIso,
          next_check_at: nextCheck,
          last_changed_at: changes.length > 0 ? nowIso : monitor.last_changed_at,
          last_error: null,
        })
        .eq("id", monitor.id);

      await supabase.from("monitor_execution_logs").insert({
        monitor_id: monitor.id,
        user_id: monitor.user_id,
        status: "success",
        duration_ms: fetchDurationMs,
        http_status: catalog.httpStatus,
        changes_detected: changes.length > 0,
        snapshot_id: snapshotId,
      });

      await updateHealth(supabase, monitor.id, monitor.user_id, true, fetchDurationMs, null);

      let eventsCreated = 0;
      if (changes.length > 0) {
        const { data: prefs } = await supabase
          .from("notification_preferences")
          .select("*")
          .eq("user_id", monitor.user_id)
          .maybeSingle();

        const { data: providers } = await supabase
          .from("notification_providers")
          .select("channel, is_enabled, config")
          .eq("user_id", monitor.user_id)
          .eq("is_enabled", true);

        const activeProviders = (providers ?? []).filter((p) =>
          ["web_push", "email", "telegram"].includes(p.channel)
        );
        const monitorChannels =
          (monitor.monitor_configs?.enabled_channels as string[] | undefined) ??
          activeProviders.map((p) => p.channel);

        const dedupWindowMins = prefs?.duplicate_suppression_minutes ?? 30;
        const dedupSince = new Date(Date.now() - dedupWindowMins * 60_000).toISOString();

        for (const ch of changes) {
          const { data: existingDup } = await supabase
            .from("detected_events")
            .select("id")
            .eq("monitor_id", monitor.id)
            .eq("dedup_key", ch.dedupKey)
            .gte("created_at", dedupSince)
            .limit(1)
            .maybeSingle();

          if (existingDup) continue;

          const { data: eventRow } = await supabase
            .from("detected_events")
            .insert({
              monitor_id: monitor.id,
              user_id: monitor.user_id,
              event_type: ch.eventType,
              severity: ch.severity,
              title: ch.title,
              description: ch.description,
              payload: ch.payload,
              dedup_key: ch.dedupKey,
            })
            .select("id")
            .single();

          eventsCreated++;

          const quiet = prefs
            ? isWithinQuietHours(
                {
                  enabled: prefs.quiet_hours_enabled,
                  start: prefs.quiet_hours_start,
                  end: prefs.quiet_hours_end,
                  timezone: prefs.timezone,
                  bypassForBooking: prefs.bypass_quiet_hours_for_booking,
                },
                ch.severity,
                ch.eventType
              )
            : false;

          if (quiet) continue;

          const notifPayload = buildNotificationPayload(
            ch,
            monitor.id,
            snapshot.bookingStatus.toUpperCase(),
            nowIso
          );

          for (const provider of activeProviders) {
            const channel = provider.channel as NotificationChannel;
            if (!monitorChannels.includes(channel)) continue;

            // Custom repeat count (e.g. 5 emails when booking/schedule appears)
            const configuredRepeat = Number((provider.config as Record<string, unknown>)?.repeat_count ?? 1);
            const isMajorChange =
              ch.severity === "critical" ||
              ch.eventType === "show_schedule_first_detected" ||
              ch.eventType === "movie_first_detected";
            const repeatCount =
              (channel === "email" || channel === "telegram") && isMajorChange
                ? Math.min(Math.max(1, configuredRepeat || 1), 10)
                : 1;

            for (let i = 1; i <= repeatCount; i++) {
              const { data: jobRow } = await supabase
                .from("notification_jobs")
                .insert({
                  user_id: monitor.user_id,
                  monitor_id: monitor.id,
                  event_id: eventRow?.id ?? null,
                  channel,
                  status: "pending",
                  priority: ch.severity,
                  payload: notifPayload,
                })
                .select("id, user_id, channel, payload")
                .single();

              if (jobRow) {
                const res = await dispatchNotificationJob(
                  supabase,
                  jobRow,
                  repeatCount > 1 ? { current: i, total: repeatCount } : undefined
                );
                await supabase
                  .from("notification_jobs")
                  .update({
                    status: res.status,
                    attempts: 1,
                    provider_message_id: res.providerMessageId ?? null,
                    error_message: res.errorMessage ?? null,
                    sent_at: res.status !== "failed" ? new Date().toISOString() : null,
                    delivered_at: res.status === "delivered" ? new Date().toISOString() : null,
                  })
                  .eq("id", jobRow.id);

                await supabase.from("notification_delivery_logs").insert({
                  job_id: jobRow.id,
                  user_id: monitor.user_id,
                  channel,
                  status: res.status,
                  http_status: res.httpStatus ?? null,
                  provider_response: res.providerResponse ?? null,
                  error_message: res.errorMessage ?? null,
                });

                // If the first attempt failed, don't spam remaining repeats
                if (res.status === "failed") break;
              }
            }
          }
        }
      }

      results.push({ monitorId: monitor.id, status: snapshot.stage, eventsCreated });
    } finally {
      await supabase.from("monitor_locks").delete().eq("monitor_id", monitor.id).eq("locked_by", lockId);
    }
  }

  return new Response(JSON.stringify({ processed: results.length, results }), {
    status: 200,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
});

async function updateHealth(
  supabase: ReturnType<typeof createServiceClient>,
  monitorId: string,
  userId: string,
  success: boolean,
  durationMs: number,
  errorMsg: string | null
) {
  const { data: h } = await supabase
    .from("monitoring_health")
    .select("*")
    .eq("monitor_id", monitorId)
    .maybeSingle();

  const total = (h?.total_checks ?? 0) + 1;
  const succ = (h?.successful_checks ?? 0) + (success ? 1 : 0);
  const fail = (h?.failed_checks ?? 0) + (success ? 0 : 1);
  const consec = success ? 0 : (h?.consecutive_failures ?? 0) + 1;
  const prevAvg = Number(h?.avg_response_ms ?? 0);
  const newAvg = Math.round(((prevAvg * (total - 1) + durationMs) / total) * 100) / 100;
  const lastStatus = consec >= 3 ? "failing" : consec > 0 ? "degraded" : "healthy";

  await supabase.from("monitoring_health").upsert({
    monitor_id: monitorId,
    user_id: userId,
    total_checks: total,
    successful_checks: succ,
    failed_checks: fail,
    consecutive_failures: consec,
    avg_response_ms: newAvg,
    last_status: lastStatus,
    last_error: errorMsg,
    updated_at: new Date().toISOString(),
  });
}
