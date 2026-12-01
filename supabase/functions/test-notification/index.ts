// =============================================================================
// CineSentinel: Edge Function `test-notification`
// Allows authenticated users to test any channel or retry a failed job.
// =============================================================================
import { createServiceClient, dispatchNotificationJob } from "../_shared/dispatch.ts";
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
    channel?: NotificationChannel;
    retryJobId?: string;
  };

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
        sent_at: res.status === "sent" || res.status === "delivered" ? new Date().toISOString() : null,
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

  const res = await dispatchNotificationJob(supabase, jobRow);

  await supabase
    .from("notification_jobs")
    .update({
      status: res.status,
      attempts: 1,
      provider_message_id: res.providerMessageId ?? null,
      error_message: res.errorMessage ?? null,
      sent_at: res.status === "sent" || res.status === "delivered" ? new Date().toISOString() : null,
      delivered_at: res.status === "delivered" ? new Date().toISOString() : null,
    })
    .eq("id", jobRow.id);

  await supabase
    .from("notification_providers")
    .update({
      last_tested_at: new Date().toISOString(),
      last_test_status: res.status === "failed" ? "failed" : "success",
      last_error: res.errorMessage ?? null,
    })
    .eq("user_id", userId)
    .eq("channel", body.channel);

  return new Response(JSON.stringify(res), {
    status: 200,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
});
