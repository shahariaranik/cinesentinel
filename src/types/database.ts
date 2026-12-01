export interface MonitorRow {
  id: string;
  user_id: string;
  movie_name: string;
  target_url: string;
  movie_identifier: string | null;
  movie_slug: string | null;
  poster_url: string | null;
  banner_url: string | null;
  synopsis: string | null;
  status: string;
  booking_status: "unavailable" | "potential" | "available";
  is_enabled: boolean;
  priority: "low" | "normal" | "high" | "critical";
  interval_minutes: number;
  release_date: string | null;
  local_release_date: string | null;
  official_movie_url: string | null;
  official_booking_url: string | null;
  started_at: string | null;
  last_checked_at: string | null;
  last_success_at: string | null;
  next_check_at: string | null;
  last_changed_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface MonitoringHealthRow {
  monitor_id: string;
  total_checks: number;
  successful_checks: number;
  failed_checks: number;
  consecutive_failures: number;
  avg_response_ms: number;
  last_status: "healthy" | "degraded" | "failing";
  last_error: string | null;
  updated_at: string;
}

export interface DetectedEventRow {
  id: string;
  monitor_id: string;
  event_type: string;
  severity: "info" | "high" | "critical";
  title: string;
  description: string;
  payload: Record<string, unknown>;
  created_at: string;
}

export interface NotificationProviderRow {
  id: string;
  user_id: string;
  channel: "web_push" | "email" | "telegram" | "whatsapp" | "sms";
  is_enabled: boolean;
  is_configured: boolean;
  config: Record<string, string>;
  last_tested_at: string | null;
  last_test_status: "success" | "failed" | null;
  last_error: string | null;
}

export interface NotificationJobRow {
  id: string;
  monitor_id: string | null;
  event_id: string | null;
  channel: "web_push" | "email" | "telegram" | "whatsapp" | "sms";
  status: "pending" | "retrying" | "sent" | "delivered" | "failed";
  priority: string;
  payload: {
    movieTitle?: string;
    alertType?: string;
    title?: string;
    body?: string;
    bookingUrl?: string | null;
    movieUrl?: string | null;
    cinemaLocation?: string;
    showDate?: string;
    showTime?: string;
  };
  attempts: number;
  error_message: string | null;
  sent_at: string | null;
  delivered_at: string | null;
  created_at: string;
}

export interface ExecutionLogRow {
  id: string;
  monitor_id: string;
  status: "success" | "error" | "skipped_locked";
  duration_ms: number;
  http_status: number | null;
  error_message: string | null;
  changes_detected: boolean;
  started_at: string;
}

export interface SnapshotRow {
  id: string;
  monitor_id: string;
  content_hash: string;
  detected_stage: string;
  venues_count: number;
  dates_count: number;
  shows_count: number;
  bookable_shows_count: number;
  normalized_data: Record<string, unknown>;
  created_at: string;
}
