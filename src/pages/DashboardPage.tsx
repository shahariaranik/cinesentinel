import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  AlertCircle,
  Bell,
  CheckCircle2,
  Clock,
  ExternalLink,
  Film,
  Pause,
  Play,
  RefreshCw,
  Settings2,
  Square,
  Ticket,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { supabase, isSupabaseConfigured } from "@/lib/supabase";
import { useAuth } from "@/contexts/AuthContext";
import type {
  DetectedEventRow,
  MonitoringHealthRow,
  MonitorRow,
  NotificationJobRow,
  NotificationProviderRow,
} from "@/types/database";
import { cn, formatDateTime, formatRelativeTime, STATUS_META } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/primitives";

export function DashboardPage() {
  const { user, session } = useAuth();
  const [monitors, setMonitors] = useState<MonitorRow[]>([]);
  const [healthMap, setHealthMap] = useState<Record<string, MonitoringHealthRow>>({});
  const [events, setEvents] = useState<DetectedEventRow[]>([]);
  const [providers, setProviders] = useState<NotificationProviderRow[]>([]);
  const [jobs, setJobs] = useState<NotificationJobRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [checkingId, setCheckingId] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    if (!user || !isSupabaseConfigured) {
      setLoading(false);
      return;
    }

    const [monRes, healthRes, evRes, provRes, jobRes] = await Promise.all([
      supabase.from("monitors").select("*").order("created_at", { ascending: true }),
      supabase.from("monitoring_health").select("*"),
      supabase.from("detected_events").select("*").order("created_at", { ascending: false }).limit(12),
      supabase.from("notification_providers").select("*").order("channel"),
      supabase.from("notification_jobs").select("*").order("created_at", { ascending: false }).limit(50),
    ]);

    if (monRes.data) {
      setMonitors(monRes.data);
      // Auto-run an immediate initial check for any newly provisioned monitor never checked yet
      const unchecked = monRes.data.filter((m: MonitorRow) => m.is_enabled && !m.last_checked_at);
      if (unchecked.length > 0) {
        supabase.functions
          .invoke("monitor-run", { body: { monitorId: unchecked[0].id, force: true } })
          .then(() => loadDashboard())
          .catch(() => {});
      }
    }
    if (healthRes.data) {
      const map: Record<string, MonitoringHealthRow> = {};
      for (const h of healthRes.data) map[h.monitor_id] = h;
      setHealthMap(map);
    }
    if (evRes.data) setEvents(evRes.data);
    if (provRes.data) setProviders(provRes.data);
    if (jobRes.data) setJobs(jobRes.data);
    setLoading(false);
  }, [user]);

  useEffect(() => {
    loadDashboard();
    const timer = setInterval(loadDashboard, 30000);
    return () => clearInterval(timer);
  }, [loadDashboard]);

  const primaryMonitor =
    monitors.find((m) => m.movie_name.toLowerCase().includes("avengers")) ?? monitors[0] ?? null;

  const handleToggleMonitor = async (
    monitor: MonitorRow,
    action: "start" | "stop" | "pause" | "resume"
  ) => {
    const isEnabling = action === "start" || action === "resume";
    const nextStatus =
      action === "pause" ? "paused" : action === "stop" ? "idle" : "monitoring";

    const { error } = await supabase
      .from("monitors")
      .update({
        is_enabled: isEnabling,
        status: nextStatus,
        started_at: action === "start" ? new Date().toISOString() : monitor.started_at,
        next_check_at: isEnabling ? new Date().toISOString() : null,
      })
      .eq("id", monitor.id);

    if (error) {
      toast.error(error.message);
      return;
    }

    await supabase.from("detected_events").insert({
      monitor_id: monitor.id,
      user_id: monitor.user_id,
      event_type: isEnabling ? "monitoring_resumed" : "monitoring_stopped",
      severity: "info",
      title: `Monitoring ${action === "pause" ? "paused" : isEnabling ? "started" : "stopped"} for ${monitor.movie_name}`,
      description: `User triggered ${action} from dashboard.`,
      dedup_key: `manual_${action}_${Date.now()}`,
      payload: { movieTitle: monitor.movie_name },
    });

    toast.success(`Monitor ${action}ed`);
    loadDashboard();
  };

  const handleCheckNow = async (monitor: MonitorRow) => {
    if (!session?.access_token) return;
    setCheckingId(monitor.id);
    try {
      const { data, error } = await supabase.functions.invoke("monitor-run", {
        body: { monitorId: monitor.id, force: true },
      });
      if (error) throw error;
      toast.success(
        `Check complete: ${data?.results?.[0]?.status ?? "done"} (${data?.results?.[0]?.eventsCreated ?? 0} new events)`
      );
      await loadDashboard();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to trigger check");
    } finally {
      setCheckingId(null);
    }
  };

  // Aggregate stats
  const activeCount = monitors.filter((m) => m.is_enabled).length;
  const allHealth = Object.values(healthMap);
  const totalChecks = allHealth.reduce((acc, h) => acc + h.total_checks, 0);
  const successfulChecks = allHealth.reduce((acc, h) => acc + h.successful_checks, 0);
  const failedChecks = allHealth.reduce((acc, h) => acc + h.failed_checks, 0);
  const avgResponseMs =
    allHealth.length > 0
      ? Math.round(allHealth.reduce((acc, h) => acc + Number(h.avg_response_ms), 0) / allHealth.length)
      : 0;
  const sentJobs = jobs.filter((j) => j.status === "sent" || j.status === "delivered").length;
  const notifSuccessRate = jobs.length > 0 ? Math.round((sentJobs / jobs.length) * 100) : 100;

  if (loading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 rounded-xl bg-zinc-900/80 border border-zinc-800" />
          ))}
        </div>
        <div className="h-64 rounded-xl bg-zinc-900/80 border border-zinc-800" />
      </div>
    );
  }

  const primaryMeta = primaryMonitor
    ? STATUS_META[primaryMonitor.status] ?? STATUS_META.idle
    : STATUS_META.idle;
  const isBookable = primaryMonitor?.booking_status === "available";

  return (
    <div className="space-y-6">
      {/* Top Overview Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-zinc-400">Active Monitors</p>
              <p className="text-2xl font-display font-bold text-zinc-100 mt-1">
                {activeCount} <span className="text-sm font-normal text-zinc-500">/ {monitors.length}</span>
              </p>
            </div>
            <div className="h-10 w-10 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
              <Activity className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-zinc-400">Last Successful Check</p>
              <p className="text-lg font-display font-semibold text-zinc-100 mt-1">
                {formatRelativeTime(primaryMonitor?.last_success_at)}
              </p>
              <p className="text-[11px] text-zinc-500">
                Next: {primaryMonitor?.is_enabled ? formatRelativeTime(primaryMonitor?.next_check_at) : "Paused"}
              </p>
            </div>
            <div className="h-10 w-10 rounded-lg bg-sky-500/10 border border-sky-500/20 flex items-center justify-center text-sky-400">
              <Clock className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-zinc-400">Total Checks / Events</p>
              <p className="text-2xl font-display font-bold text-zinc-100 mt-1">
                {totalChecks} <span className="text-sm font-normal text-zinc-500">/ {events.length}</span>
              </p>
            </div>
            <div className="h-10 w-10 rounded-lg bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-400">
              <Zap className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-center justify-between">
            <div>
              <p className="text-xs text-zinc-400">Notification Delivery</p>
              <p className="text-2xl font-display font-bold text-zinc-100 mt-1">{notifSuccessRate}%</p>
              <p className="text-[11px] text-zinc-500">{jobs.length} total alerts sent</p>
            </div>
            <div className="h-10 w-10 rounded-lg bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400">
              <Bell className="h-5 w-5" />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Primary Movie Monitoring Card */}
      {primaryMonitor ? (
        <Card
          className={cn(
            "overflow-hidden transition-all",
            isBookable
              ? "border-emerald-500/60 bg-gradient-to-br from-emerald-950/40 via-zinc-900/90 to-zinc-900 shadow-lg shadow-emerald-500/10"
              : "border-zinc-800 bg-zinc-900/70"
          )}
        >
          {isBookable && (
            <div className="bg-emerald-500 text-zinc-950 px-5 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold text-sm">
                <Ticket className="h-4 w-4" />
                <span>TICKETS ARE LIVE FOR BOOKING ON STAR CINEPLEX!</span>
              </div>
              {primaryMonitor.official_booking_url && (
                <a
                  href={primaryMonitor.official_booking_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-md bg-zinc-950 px-3 py-1 text-xs font-bold text-emerald-400 hover:bg-zinc-900"
                >
                  Book Tickets Now <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
            </div>
          )}

          <CardContent className="p-6">
            <div className="flex flex-col md:flex-row gap-6">
              {/* Poster */}
              <div className="w-32 sm:w-40 shrink-0">
                <div className="aspect-[2/3] rounded-xl overflow-hidden border border-zinc-800 bg-zinc-950 flex items-center justify-center">
                  {primaryMonitor.poster_url ? (
                    <img
                      src={primaryMonitor.poster_url}
                      alt={primaryMonitor.movie_name}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <Film className="h-10 w-10 text-zinc-700" />
                  )}
                </div>
              </div>

              {/* Details & Controls */}
              <div className="flex-1 flex flex-col justify-between gap-4">
                <div className="space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2.5">
                        <h2 className="font-display text-2xl font-bold text-zinc-100">
                          {primaryMonitor.movie_name}
                        </h2>
                        <Badge className={primaryMeta.colorClass}>
                          <span className={cn("h-2 w-2 rounded-full", primaryMeta.dotClass)} />
                          {primaryMeta.label}
                        </Badge>
                      </div>
                      <p className="text-xs text-zinc-400 mt-1">
                        Target: Star Cineplex Bangladesh · Interval: Every {primaryMonitor.interval_minutes}m
                      </p>
                    </div>

                    <div className="text-right">
                      <span
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold border",
                          isBookable
                            ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                            : primaryMonitor.booking_status === "potential"
                            ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
                            : "bg-zinc-800/80 text-zinc-400 border-zinc-700"
                        )}
                      >
                        Booking:{" "}
                        {isBookable
                          ? "AVAILABLE"
                          : primaryMonitor.booking_status === "potential"
                          ? "SHOWS LISTED (VERIFYING)"
                          : "UNAVAILABLE"}
                      </span>
                    </div>
                  </div>

                  {primaryMonitor.synopsis && (
                    <p className="text-sm text-zinc-400 line-clamp-2">{primaryMonitor.synopsis}</p>
                  )}

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                    <div className="rounded-lg bg-zinc-950/60 border border-zinc-800/80 p-2.5">
                      <p className="text-[11px] text-zinc-500">Release Date</p>
                      <p className="text-sm font-medium text-zinc-200 mt-0.5">
                        {primaryMonitor.local_release_date || primaryMonitor.release_date || "TBA"}
                      </p>
                    </div>
                    <div className="rounded-lg bg-zinc-950/60 border border-zinc-800/80 p-2.5">
                      <p className="text-[11px] text-zinc-500">Last Checked</p>
                      <p className="text-sm font-medium text-zinc-200 mt-0.5">
                        {formatRelativeTime(primaryMonitor.last_checked_at)}
                      </p>
                    </div>
                    <div className="rounded-lg bg-zinc-950/60 border border-zinc-800/80 p-2.5">
                      <p className="text-[11px] text-zinc-500">Last Change</p>
                      <p className="text-sm font-medium text-zinc-200 mt-0.5">
                        {formatRelativeTime(primaryMonitor.last_changed_at)}
                      </p>
                    </div>
                    <div className="rounded-lg bg-zinc-950/60 border border-zinc-800/80 p-2.5">
                      <p className="text-[11px] text-zinc-500">Avg Latency</p>
                      <p className="text-sm font-medium text-zinc-200 mt-0.5">{avgResponseMs} ms</p>
                    </div>
                  </div>

                  {primaryMonitor.last_error && (
                    <div className="rounded-lg bg-red-500/10 border border-red-500/30 px-3 py-2 text-xs text-red-300 flex items-center gap-2">
                      <AlertCircle className="h-4 w-4 shrink-0" />
                      <span>Last Error: {primaryMonitor.last_error}</span>
                    </div>
                  )}
                </div>

                {/* Action Buttons */}
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-zinc-800/80">
                  <Button
                    size="sm"
                    onClick={() => handleCheckNow(primaryMonitor)}
                    disabled={checkingId === primaryMonitor.id}
                  >
                    <RefreshCw
                      className={cn("h-3.5 w-3.5", checkingId === primaryMonitor.id && "animate-spin")}
                    />
                    Check Now
                  </Button>

                  {primaryMonitor.is_enabled ? (
                    <>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => handleToggleMonitor(primaryMonitor, "pause")}
                      >
                        <Pause className="h-3.5 w-3.5" />
                        Pause
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleToggleMonitor(primaryMonitor, "stop")}
                      >
                        <Square className="h-3.5 w-3.5" />
                        Stop
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        handleToggleMonitor(
                          primaryMonitor,
                          primaryMonitor.status === "paused" ? "resume" : "start"
                        )
                      }
                    >
                      <Play className="h-3.5 w-3.5" />
                      {primaryMonitor.status === "paused" ? "Resume" : "Start"}
                    </Button>
                  )}

                  <Button size="sm" variant="outline" asChild>
                    <Link to={`/monitors/${primaryMonitor.id}`}>
                      <Settings2 className="h-3.5 w-3.5" />
                      Configure & Details
                    </Link>
                  </Button>

                  {primaryMonitor.official_movie_url && (
                    <Button size="sm" variant="ghost" asChild>
                      <a href={primaryMonitor.official_movie_url} target="_blank" rel="noreferrer">
                        Star Cineplex Page <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-8 text-center space-y-3">
            <Film className="h-10 w-10 text-zinc-600 mx-auto" />
            <p className="text-zinc-300 font-medium">No monitors configured yet</p>
            <Button asChild>
              <Link to="/monitors">Add Your First Monitor</Link>
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Bottom 2-Column Grid: Activity Timeline + Statistics & Notification Channels */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <CardTitle>Activity Timeline</CardTitle>
            <Link to="/activity" className="text-xs text-emerald-400 hover:underline">
              View all
            </Link>
          </CardHeader>
          <CardContent>
            {events.length === 0 ? (
              <div className="py-8 text-center text-sm text-zinc-500">
                No events recorded yet. Click "Check Now" to run your first live inspection.
              </div>
            ) : (
              <div className="space-y-3">
                {events.slice(0, 7).map((ev) => (
                  <div
                    key={ev.id}
                    className="flex items-start gap-3 rounded-lg border border-zinc-800/70 bg-zinc-950/50 p-3"
                  >
                    <span
                      className={cn(
                        "mt-1 h-2 w-2 rounded-full shrink-0",
                        ev.severity === "critical"
                          ? "bg-emerald-400"
                          : ev.severity === "high"
                          ? "bg-amber-400"
                          : "bg-sky-400"
                      )}
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm font-medium text-zinc-100 truncate">{ev.title}</p>
                        <span className="text-[11px] text-zinc-500 shrink-0">
                          {formatRelativeTime(ev.created_at)}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-400 mt-0.5">{ev.description}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <div className="space-y-6">
          {/* Monitoring Statistics */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle>Monitoring Statistics</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5 text-sm">
              <div className="flex justify-between">
                <span className="text-zinc-400">Checks Completed</span>
                <span className="font-medium text-zinc-100">{totalChecks}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-400">Successful Checks</span>
                <span className="font-medium text-emerald-400">{successfulChecks}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-400">Failed Checks</span>
                <span className="font-medium text-red-400">{failedChecks}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-400">Average Response</span>
                <span className="font-medium text-zinc-100">{avgResponseMs} ms</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-400">Notification Success</span>
                <span className="font-medium text-zinc-100">{notifSuccessRate}%</span>
              </div>
            </CardContent>
          </Card>

          {/* Notification Channel Status */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between pb-3">
              <CardTitle>Notification Channels</CardTitle>
              <Link to="/settings" className="text-xs text-emerald-400 hover:underline">
                Configure
              </Link>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {providers
                .filter((p) => ["web_push", "email", "telegram"].includes(p.channel))
                .map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between rounded-lg bg-zinc-950/60 border border-zinc-800/70 px-3 py-2"
                >
                  <span className="text-sm font-medium capitalize text-zinc-200">
                    {p.channel.replace("_", " ")}
                  </span>
                  <div className="flex items-center gap-1.5 text-xs">
                    {p.is_enabled && p.is_configured ? (
                      <span className="inline-flex items-center gap-1 text-emerald-400">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Active
                      </span>
                    ) : p.is_configured ? (
                      <span className="text-zinc-400">Disabled</span>
                    ) : (
                      <span className="text-zinc-500">Not Configured</span>
                    )}
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
