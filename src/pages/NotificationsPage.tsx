import React, { useCallback, useEffect, useState } from "react";
import { Bell, Eye, RefreshCw, Search, Send, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase, isSupabaseConfigured } from "@/lib/supabase";
import { useAuth } from "@/contexts/AuthContext";
import type { NotificationJobRow } from "@/types/database";
import { cn, formatDateTime } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge, Input } from "@/components/ui/primitives";

export function NotificationsPage() {
  const { user } = useAuth();
  const [jobs, setJobs] = useState<NotificationJobRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [channelFilter, setChannelFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [selectedPayload, setSelectedPayload] = useState<NotificationJobRow | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const loadJobs = useCallback(async () => {
    if (!user || !isSupabaseConfigured) {
      setLoading(false);
      return;
    }
    const { data, error } = await supabase
      .from("notification_jobs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) toast.error(error.message);
    if (data) setJobs(data);
    setLoading(false);
  }, [user]);

  useEffect(() => {
    loadJobs();
  }, [loadJobs]);

  const handleRetry = async (job: NotificationJobRow) => {
    setRetryingId(job.id);
    try {
      const { data, error } = await supabase.functions.invoke("test-notification", {
        body: { retryJobId: job.id },
      });
      if (error) throw error;
      toast.success(`Retry result: ${data?.status ?? "done"}`);
      loadJobs();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Retry failed");
    } finally {
      setRetryingId(null);
    }
  };

  const handleTestChannel = async (channel: "web_push" | "email" | "telegram") => {
    try {
      const { data, error } = await supabase.functions.invoke("test-notification", {
        body: { channel },
      });
      if (error) throw error;
      if (data?.status === "failed") {
        toast.error(data.errorMessage || `Test failed for ${channel}`);
      } else {
        toast.success(`Test ${channel} status: ${data?.status}`);
      }
      loadJobs();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Test failed");
    }
  };

  const handleDelete = async (id: string) => {
    const { error } = await supabase.from("notification_jobs").delete().eq("id", id);
    if (error) toast.error(error.message);
    else {
      setJobs((prev) => prev.filter((j) => j.id !== id));
      toast.success("Notification record deleted");
    }
  };

  const filtered = jobs.filter((j) => {
    if (channelFilter !== "all" && j.channel !== channelFilter) return false;
    if (statusFilter !== "all" && j.status !== statusFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      const text = `${j.payload?.title ?? ""} ${j.payload?.movieTitle ?? ""} ${j.channel} ${j.error_message ?? ""}`.toLowerCase();
      if (!text.includes(q)) return false;
    }
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-zinc-100">Notification History</h1>
          <p className="text-sm text-zinc-400">
            Delivery logs, payload inspection, retries, and channel testing.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => handleTestChannel("web_push")}>
            <Send className="h-3.5 w-3.5" /> Test Push
          </Button>
          <Button size="sm" variant="outline" onClick={() => handleTestChannel("email")}>
            <Send className="h-3.5 w-3.5" /> Test Email
          </Button>
          <Button size="sm" variant="outline" onClick={() => handleTestChannel("telegram")}>
            <Send className="h-3.5 w-3.5" /> Test Telegram
          </Button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
          <Input
            placeholder="Search movie, alert, or error..."
            className="pl-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select
          value={channelFilter}
          onChange={(e) => setChannelFilter(e.target.value)}
          className="h-9 rounded-lg border border-zinc-800 bg-zinc-950/70 px-3 text-sm text-zinc-200"
        >
          <option value="all">All Channels</option>
          <option value="web_push">Web Push</option>
          <option value="email">Email</option>
          <option value="telegram">Telegram</option>
          <option value="whatsapp">WhatsApp</option>
          <option value="sms">SMS</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-9 rounded-lg border border-zinc-800 bg-zinc-950/70 px-3 text-sm text-zinc-200"
        >
          <option value="all">All Statuses</option>
          <option value="pending">Pending</option>
          <option value="sent">Sent</option>
          <option value="delivered">Delivered</option>
          <option value="retrying">Retrying</option>
          <option value="failed">Failed</option>
        </select>
      </div>

      <Card>
        <CardContent className="p-4 space-y-2.5">
          {loading ? (
            <p className="text-sm text-zinc-500 py-8 text-center">Loading notification history...</p>
          ) : filtered.length === 0 ? (
            <div className="py-10 text-center space-y-2">
              <Bell className="h-8 w-8 text-zinc-600 mx-auto" />
              <p className="text-sm text-zinc-400">No notifications match your filters.</p>
            </div>
          ) : (
            filtered.map((job) => (
              <div
                key={job.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-zinc-800 bg-zinc-950/60 p-3.5"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge className="uppercase bg-zinc-800 text-zinc-200 border-zinc-700">
                      {job.channel.replace("_", " ")}
                    </Badge>
                    <Badge
                      className={cn(
                        "capitalize",
                        job.status === "delivered" || job.status === "sent"
                          ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                          : job.status === "failed"
                          ? "bg-red-500/15 text-red-300 border-red-500/30"
                          : "bg-amber-500/15 text-amber-300 border-amber-500/30"
                      )}
                    >
                      {job.status}
                    </Badge>
                    <span className="text-sm font-medium text-zinc-100 truncate">
                      {job.payload?.title ?? "Alert"}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-400">
                    {job.payload?.movieTitle ?? "Monitor"} · Attempts: {job.attempts} ·{" "}
                    {formatDateTime(job.created_at)}
                  </p>
                  {job.error_message && (
                    <p className="text-xs text-red-400">Error: {job.error_message}</p>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <Button size="sm" variant="ghost" onClick={() => setSelectedPayload(job)}>
                    <Eye className="h-3.5 w-3.5" /> Payload
                  </Button>
                  {job.status === "failed" && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => handleRetry(job)}
                      disabled={retryingId === job.id}
                    >
                      <RefreshCw
                        className={cn("h-3.5 w-3.5", retryingId === job.id && "animate-spin")}
                      />
                      Retry
                    </Button>
                  )}
                  <Button
                    size="icon"
                    variant="ghost"
                    className="text-zinc-400 hover:text-red-400"
                    onClick={() => handleDelete(job.id)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {selectedPayload && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <Card className="w-full max-w-xl bg-zinc-900 border-zinc-700">
            <CardContent className="p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display font-semibold text-zinc-100">Notification Payload</h3>
                <Button size="sm" variant="ghost" onClick={() => setSelectedPayload(null)}>
                  Close
                </Button>
              </div>
              <pre className="text-xs text-zinc-300 bg-zinc-950 border border-zinc-800 rounded-lg p-4 overflow-auto max-h-96">
                {JSON.stringify(selectedPayload, null, 2)}
              </pre>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
