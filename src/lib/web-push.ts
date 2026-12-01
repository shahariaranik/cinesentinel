import { supabase } from "./supabase";

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator)) return null;
  return await navigator.serviceWorker.register("/sw.js", { scope: "/" });
}

export async function subscribeToWebPush(userId: string): Promise<{ ok: boolean; error?: string }> {
  if (!("Notification" in window) || !("PushManager" in window)) {
    return { ok: false, error: "Web Push is not supported in this browser." };
  }

  const vapidPublicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined;
  if (!vapidPublicKey || vapidPublicKey.includes("your-web-push")) {
    return { ok: false, error: "VITE_VAPID_PUBLIC_KEY is not configured." };
  }

  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    return { ok: false, error: `Notification permission ${permission}.` };
  }

  const reg = await registerServiceWorker();
  if (!reg) {
    return { ok: false, error: "Service Worker registration failed." };
  }

  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidPublicKey).buffer as ArrayBuffer,
    });
  }

  const json = sub.toJSON();
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (!json.endpoint || !p256dh || !auth) {
    return { ok: false, error: "Invalid browser push subscription keys." };
  }

  const { error } = await supabase.from("push_subscriptions").upsert(
    {
      user_id: userId,
      endpoint: json.endpoint,
      p256dh,
      auth,
      user_agent: navigator.userAgent.slice(0, 250),
      is_active: true,
    },
    { onConflict: "endpoint" }
  );

  if (error) return { ok: false, error: error.message };

  await supabase
    .from("notification_providers")
    .update({ is_enabled: true, is_configured: true })
    .eq("user_id", userId)
    .eq("channel", "web_push");

  return { ok: true };
}
