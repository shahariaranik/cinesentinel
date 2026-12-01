// =============================================================================
// CineSentinel: Deno Notification Provider Dispatchers
// =============================================================================
import webpush from "npm:web-push@3.6.7";
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.47.10";
import {
  formatEmailHtml,
  formatTelegramMessage,
  type NotificationChannel,
  type NotificationPayload,
} from "./notifications.ts";

export interface DispatchResult {
  status: "sent" | "delivered" | "failed";
  providerMessageId?: string;
  httpStatus?: number;
  providerResponse?: Record<string, unknown>;
  errorMessage?: string;
}

export async function dispatchNotificationJob(
  supabase: SupabaseClient,
  job: {
    id: string;
    user_id: string;
    channel: NotificationChannel;
    payload: NotificationPayload;
  }
): Promise<DispatchResult> {
  const { channel, payload, user_id } = job;

  // Load provider config + secret
  const { data: provider } = await supabase
    .from("notification_providers")
    .select("id, is_enabled, is_configured, config")
    .eq("user_id", user_id)
    .eq("channel", channel)
    .maybeSingle();

  const { data: secretRow } = provider
    ? await supabase
        .from("notification_provider_secrets")
        .select("secret_payload")
        .eq("provider_id", provider.id)
        .maybeSingle()
    : { data: null };

  const secrets = (secretRow?.secret_payload ?? {}) as Record<string, string>;
  const config = (provider?.config ?? {}) as Record<string, string>;

  if (channel === "web_push") {
    return await sendWebPush(supabase, user_id, payload);
  }
  if (channel === "email") {
    return await sendResendEmail(supabase, user_id, config, payload);
  }
  if (channel === "telegram") {
    return await sendTelegram(config, secrets, payload);
  }
  if (channel === "whatsapp") {
    return await sendWhatsApp(config, secrets, payload);
  }
  if (channel === "sms") {
    return await sendTwilioSms(config, secrets, payload);
  }

  return { status: "failed", errorMessage: `Unsupported channel: ${channel}` };
}

async function sendWebPush(
  supabase: SupabaseClient,
  userId: string,
  payload: NotificationPayload
): Promise<DispatchResult> {
  const publicKey = Deno.env.get("VAPID_PUBLIC_KEY");
  const privateKey = Deno.env.get("VAPID_PRIVATE_KEY");
  const subject = Deno.env.get("VAPID_SUBJECT") || "mailto:alerts@cinesentinel.app";

  if (!publicKey || !privateKey) {
    return { status: "failed", errorMessage: "VAPID_PUBLIC_KEY or VAPID_PRIVATE_KEY not configured on server." };
  }

  webpush.setVapidDetails(subject, publicKey, privateKey);

  const { data: subs, error } = await supabase
    .from("push_subscriptions")
    .select("id, endpoint, p256dh, auth")
    .eq("user_id", userId)
    .eq("is_active", true);

  if (error) {
    return { status: "failed", errorMessage: error.message };
  }
  if (!subs || subs.length === 0) {
    return { status: "failed", errorMessage: "No active browser push subscriptions found." };
  }

  const pushBody = JSON.stringify({
    title: payload.title,
    body: payload.body,
    url: payload.bookingUrl || payload.movieUrl || (payload.monitorId ? `/monitors/${payload.monitorId}` : "/"),
    bookingUrl: payload.bookingUrl,
    movieUrl: payload.movieUrl,
    severity: payload.severity,
    tag: `${payload.alertType}:${payload.monitorId ?? "global"}`,
  });

  let successCount = 0;
  let lastHttp = 0;
  const errors: string[] = [];

  for (const sub of subs) {
    try {
      const res = await webpush.sendNotification(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth },
        },
        pushBody
      );
      lastHttp = res.statusCode;
      successCount++;
      await supabase
        .from("push_subscriptions")
        .update({ last_used_at: new Date().toISOString() })
        .eq("id", sub.id);
    } catch (err: unknown) {
      const statusCode = (err as { statusCode?: number })?.statusCode;
      if (statusCode === 404 || statusCode === 410) {
        // Subscription expired or unsubscribed — deactivate cleanly
        await supabase.from("push_subscriptions").update({ is_active: false }).eq("id", sub.id);
      }
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  if (successCount > 0) {
    return {
      status: "sent", // Push service accepted it; OS delivery is async
      httpStatus: lastHttp || 201,
      providerResponse: { sentToSubscriptions: successCount, totalSubscriptions: subs.length },
    };
  }
  return {
    status: "failed",
    errorMessage: errors.join("; ") || "All push subscriptions failed",
  };
}

async function sendResendEmail(
  supabase: SupabaseClient,
  userId: string,
  config: Record<string, string>,
  payload: NotificationPayload
): Promise<DispatchResult> {
  const apiKey = Deno.env.get("RESEND_API_KEY");
  const fromEmail = Deno.env.get("RESEND_FROM_EMAIL") || "CineSentinel <onboarding@resend.dev>";

  if (!apiKey) {
    return { status: "failed", errorMessage: "RESEND_API_KEY not configured on server." };
  }

  let toEmail = config.recipient_email;
  if (!toEmail) {
    const { data: profile } = await supabase
      .from("profiles")
      .select("email")
      .eq("id", userId)
      .maybeSingle();
    toEmail = profile?.email ?? "";
  }
  if (!toEmail) {
    return { status: "failed", errorMessage: "No recipient email configured." };
  }

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: fromEmail,
      to: [toEmail],
      subject: payload.severity === "critical" ? `🚨 ${payload.title}` : payload.title,
      html: formatEmailHtml(payload),
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      status: "failed",
      httpStatus: res.status,
      providerResponse: data,
      errorMessage: data?.message || `Resend HTTP ${res.status}`,
    };
  }

  return {
    status: "sent",
    httpStatus: res.status,
    providerMessageId: data?.id,
    providerResponse: data,
  };
}

async function sendTelegram(
  config: Record<string, string>,
  secrets: Record<string, string>,
  payload: NotificationPayload
): Promise<DispatchResult> {
  const botToken = secrets.bot_token || Deno.env.get("TELEGRAM_BOT_TOKEN");
  const chatId = config.chat_id;

  if (!botToken || !chatId) {
    return { status: "failed", errorMessage: "Telegram bot token or chat_id missing." };
  }

  const replyMarkup =
    payload.bookingUrl || payload.movieUrl
      ? {
          inline_keyboard: [
            [
              ...(payload.bookingUrl
                ? [{ text: "🎟 Book Tickets Now", url: payload.bookingUrl }]
                : []),
              ...(payload.movieUrl
                ? [{ text: "🎬 Movie Page", url: payload.movieUrl }]
                : []),
            ],
          ],
        }
      : undefined;

  const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: formatTelegramMessage(payload),
      parse_mode: "HTML",
      disable_web_page_preview: false,
      reply_markup: replyMarkup,
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.ok) {
    return {
      status: "failed",
      httpStatus: res.status,
      providerResponse: data,
      errorMessage: data?.description || `Telegram HTTP ${res.status}`,
    };
  }

  return {
    status: "delivered",
    httpStatus: res.status,
    providerMessageId: String(data?.result?.message_id ?? ""),
    providerResponse: { message_id: data?.result?.message_id },
  };
}

async function sendWhatsApp(
  config: Record<string, string>,
  secrets: Record<string, string>,
  payload: NotificationPayload
): Promise<DispatchResult> {
  const accessToken = secrets.access_token || Deno.env.get("WHATSAPP_ACCESS_TOKEN");
  const phoneNumberId = config.phone_number_id || Deno.env.get("WHATSAPP_PHONE_NUMBER_ID");
  const recipientPhone = config.recipient_phone;

  if (!accessToken || !phoneNumberId || !recipientPhone) {
    return {
      status: "failed",
      errorMessage: "WhatsApp Business Cloud API credentials or recipient phone not configured.",
    };
  }

  const res = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: recipientPhone,
      type: "text",
      text: {
        preview_url: true,
        body: `${payload.title}\n\n${payload.body}${payload.bookingUrl ? `\nBook: ${payload.bookingUrl}` : ""}`,
      },
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      status: "failed",
      httpStatus: res.status,
      providerResponse: data,
      errorMessage: data?.error?.message || `WhatsApp HTTP ${res.status}`,
    };
  }

  return {
    status: "sent",
    httpStatus: res.status,
    providerMessageId: data?.messages?.[0]?.id,
    providerResponse: data,
  };
}

async function sendTwilioSms(
  config: Record<string, string>,
  secrets: Record<string, string>,
  payload: NotificationPayload
): Promise<DispatchResult> {
  const sid = secrets.account_sid || Deno.env.get("TWILIO_ACCOUNT_SID");
  const token = secrets.auth_token || Deno.env.get("TWILIO_AUTH_TOKEN");
  const fromNumber = config.from_number || Deno.env.get("TWILIO_FROM_NUMBER");
  const toNumber = config.to_number;

  if (!sid || !token || !fromNumber || !toNumber) {
    return { status: "failed", errorMessage: "Twilio SMS credentials or phone numbers not configured." };
  }

  const body = new URLSearchParams({
    To: toNumber,
    From: fromNumber,
    Body: `${payload.title}: ${payload.body}${payload.bookingUrl ? ` ${payload.bookingUrl}` : ""}`.slice(0, 320),
  });

  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${btoa(`${sid}:${token}`)}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: body.toString(),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      status: "failed",
      httpStatus: res.status,
      providerResponse: data,
      errorMessage: data?.message || `Twilio HTTP ${res.status}`,
    };
  }

  return {
    status: "sent",
    httpStatus: res.status,
    providerMessageId: data?.sid,
    providerResponse: { sid: data?.sid, status: data?.status },
  };
}

export function createServiceClient(): SupabaseClient {
  const url = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  return createClient(url, serviceKey, { auth: { persistSession: false } });
}
