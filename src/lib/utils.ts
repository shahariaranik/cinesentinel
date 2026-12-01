import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return "Never";
  const diffSec = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (Math.abs(diffSec) < 5) return "Just now";
  if (diffSec < 0) {
    const abs = Math.abs(diffSec);
    if (abs < 60) return `in ${abs}s`;
    if (abs < 3600) return `in ${Math.round(abs / 60)}m`;
    return `in ${Math.round(abs / 3600)}h`;
  }
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.round(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.round(diffSec / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
}

export function formatDateTime(iso: string | null | undefined, timezone = "Asia/Dhaka"): string {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      year: "numeric",
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: true,
    }).format(new Date(iso));
  } catch {
    return new Date(iso).toLocaleString();
  }
}

export const STATUS_META: Record<
  string,
  { label: string; colorClass: string; dotClass: string }
> = {
  idle: {
    label: "Idle",
    colorClass: "bg-zinc-800 text-zinc-300 border-zinc-700",
    dotClass: "bg-zinc-400",
  },
  monitoring: {
    label: "Monitoring",
    colorClass: "bg-sky-500/10 text-sky-400 border-sky-500/30",
    dotClass: "bg-sky-400 animate-pulse",
  },
  movie_not_found: {
    label: "Movie Not Found",
    colorClass: "bg-zinc-800 text-zinc-400 border-zinc-700",
    dotClass: "bg-zinc-500",
  },
  movie_found: {
    label: "Movie Found",
    colorClass: "bg-indigo-500/10 text-indigo-400 border-indigo-500/30",
    dotClass: "bg-indigo-400",
  },
  upcoming: {
    label: "Upcoming",
    colorClass: "bg-amber-500/10 text-amber-400 border-amber-500/30",
    dotClass: "bg-amber-400",
  },
  showtimes_found: {
    label: "Showtimes Found",
    colorClass: "bg-violet-500/10 text-violet-300 border-violet-500/30",
    dotClass: "bg-violet-400 animate-pulse",
  },
  booking_available: {
    label: "Booking Available",
    colorClass: "bg-emerald-500/15 text-emerald-300 border-emerald-500/40",
    dotClass: "bg-emerald-400 animate-ping",
  },
  error: {
    label: "Error",
    colorClass: "bg-red-500/10 text-red-400 border-red-500/30",
    dotClass: "bg-red-400",
  },
  paused: {
    label: "Paused",
    colorClass: "bg-zinc-800/80 text-zinc-400 border-zinc-700",
    dotClass: "bg-zinc-500",
  },
};
