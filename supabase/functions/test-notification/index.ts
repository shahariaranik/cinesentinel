// =============================================================================
// CineSentinel: Edge Function `test-notification`
// Tests Web Push, Gmail SMTP / Email, Telegram Bot, detects Chat IDs, or retries jobs.
// =============================================================================
import {
  createServiceClient,
  detectTelegramBotAndChats,
  dispatchNotificationJob,
} from "../_shared/dispatch.ts";
import type { NotificationChannel, NotificationPayload } from "../_shared/notifications.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const supabase = createServiceClient();
  const authHeader = req.headers.get("Authorization");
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
  const userId = userData.user.id;

  const body = (await req.json().catch(() => ({}))) as {
    action?: "telegram-detect";
    botToken?: string;
    channel?: NotificationChannel;
    retryJobId?: string;
    testRepeat?: boolean;
  };

  if (body.action === "telegram-detect") {
    const info = await detectTelegramBotAndChats(supabase, userId, body.botToken);
    return new Response(JSON.stringify(info), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  if (body.retryJobId) {
    const { data: job } = await supabase
      .from("notification_jobs")
      .select("id, user_id, channel, payload, attempts")
      .eq("id", body.retryJobId)
      .eq("user_id", userId)
      .single();

    if (!job) {
      return new Response(JSON.stringify({ error: "Job not found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const res = await dispatchNotificationJob(supabase, job);
    await supabase
      .from("notification_jobs")
      .update({
        status: res.status,
        attempts: (job.attempts ?? 0) + 1,
        provider_message_id: res.providerMessageId ?? null,
        error_message: res.errorMessage ?? null,
        sent_at: res.status !== "failed" ? new Date().toISOString() : null,
        delivered_at: res.status === "delivered" ? new Date().toISOString() : null,
      })
      .eq("id", job.id);

    await supabase.from("notification_delivery_logs").insert({
      job_id: job.id,
      user_id: userId,
      channel: job.channel,
      status: res.status,
      http_status: res.httpStatus ?? null,
      provider_response: res.providerResponse ?? null,
      error_message: res.errorMessage ?? null,
    });

    return new Response(JSON.stringify(res), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  if (!body.channel) {
    return new Response(JSON.stringify({ error: "Missing channel or retryJobId" }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const testPayload: NotificationPayload = {
    movieTitle: "Avengers: Doomsday",
    alertType: "test_notification",
    severity: "high",
    availabilityStatus: "TEST ALERT",
    title: "CineSentinel Test Notification",
    body: `Your ${body.channel.replace("_", " ")} notification channel is configured and working properly.`,
    cinemaLocation: "Star Cineplex (Test)",
    detectedAt: new Date().toISOString(),
    movieUrl: "https://starcineplex.com/movies/avengers-doomsday",
    bookingUrl: null,
  };

  let repeatCount = 1;
  if (body.testRepeat && (body.channel === "email" || body.channel === "telegram")) {
    const { data: prov } = await supabase
      .from("notification_providers")
      .select("config")
      .eq("user_id", userId)
      .eq("channel", body.channel)
      .maybeSingle();
    const configured = Number((prov?.config as Record<string, unknown> | undefined)?.repeat_count ?? 1);
    repeatCount = Math.min(Math.max(1, configured || 1), 10);
  }

  let lastRes = { status: "failed" as "sent" | "delivered" | "failed", errorMessage: "No jobs run" as string | undefined };
  let sentCount = 0;

  for (let i = 1; i <= repeatCount; i++) {
    const { data: jobRow } = await supabase
      .from("notification_jobs")
      .insert({
        user_id: userId,
        channel: body.channel,
        status: "pending",
        priority: "high",
        payload: testPayload,
      })
      .select("id, user_id, channel, payload")
      .single();

    if (!jobRow) {
      return new Response(JSON.stringify({ error: "Failed to create test job" }), {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const res = await dispatchNotificationJob(
      supabase,
      jobRow,
      repeatCount > 1 ? { current: i, total: repeatCount } : undefined
    );
    lastRes = { status: res.status, errorMessage: res.errorMessage };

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

    if (res.status === "failed") break;
    sentCount++;
  }

  await supabase
    .from("notification_providers")
    .update({
      last_tested_at: new Date().toISOString(),
      last_test_status: lastRes.status === "failed" ? "failed" : "success",
      last_error: lastRes.errorMessage ?? null,
    })
    .eq("user_id", userId)
    .eq("channel", body.channel);

  return new Response(JSON.stringify({ ...lastRes, sentCount, repeatCount }), {
    status: 200,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
});
