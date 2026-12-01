// =============================================================================
// CineSentinel: Star Cineplex Monitoring Engine (Shared Pure Logic + Fetcher)
// Runs in Deno (Supabase Edge Functions) and Node/Vitest (Tests)
// =============================================================================

export type MonitorStatus =
  | "idle"
  | "monitoring"
  | "movie_not_found"
  | "movie_found"
  | "upcoming"
  | "showtimes_found"
  | "booking_available"
  | "error"
  | "paused";

export type BookingStatus = "unavailable" | "potential" | "available";

export type EventType =
  | "movie_first_detected"
  | "movie_details_updated"
  | "release_date_announced"
  | "show_schedule_first_detected"
  | "showtimes_updated"
  | "booking_availability_detected"
  | "booking_link_detected"
  | "monitoring_error"
  | "monitoring_recovered"
  | "monitoring_stopped"
  | "monitoring_resumed";

export type EventSeverity = "info" | "high" | "critical";

export interface RawKicholeMovie {
  id: string;
  title: { en?: string; bn?: string } | string;
  slug: string;
  synopsis?: { en?: string; bn?: string } | string;
  posterUrl?: string | null;
  bannerUrl?: string | null;
  trailerUrl?: string | null;
  duration?: number | null;
  releaseDate?: string | null;
  localReleaseDate?: string | null;
  releaseClassification?: string | null;
  isNowShowing?: boolean;
  isUpcoming?: boolean;
  formats?: string[];
  approvalStatus?: string | null;
  organizerOrgId?: string | null;
}

export interface RawKicholeShow {
  id: string;
  movieId: string;
  venueId: string;
  hallId?: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:mm
  language?: string;
  format?: string;
  status: string; // e.g. 'Selling', 'Cancelled', 'Upcoming', 'SoldOut'
  totalSeats: number;
  availableSeats: number;
  onlineSeats: number;
  effectiveSalesChannel?: string | null; // 'Both', 'Online', 'Counter'
  priceRange?: { minPaisa?: number; maxPaisa?: number } | null;
}

export interface RawKicholeVenue {
  id: string;
  name: { en?: string; bn?: string } | string;
  slug: string;
  cityName?: string;
}

export interface NormalizedShow {
  id: string;
  venueId: string;
  venueName: string;
  date: string;
  time: string;
  format: string;
  status: string;
  availableSeats: number;
  onlineSeats: number;
  salesChannel: string;
  isBookable: boolean;
  bookingUrl: string;
  minPriceBdt: number | null;
}

export interface NormalizedSnapshot {
  found: boolean;
  stage: MonitorStatus;
  bookingStatus: BookingStatus;
  movieId: string | null;
  slug: string | null;
  title: string | null;
  synopsis: string | null;
  posterUrl: string | null;
  bannerUrl: string | null;
  releaseDate: string | null;
  localReleaseDate: string | null;
  releaseClassification: string | null;
  isNowShowing: boolean;
  isUpcoming: boolean;
  formats: string[];
  officialMovieUrl: string | null;
  officialBookingUrl: string | null;
  venues: string[];
  dates: string[];
  shows: NormalizedShow[];
  bookableShowsCount: number;
}

export interface DetectedChangeEvent {
  eventType: EventType;
  severity: EventSeverity;
  title: string;
  description: string;
  dedupKey: string;
  payload: Record<string, unknown>;
}

export interface MonitorTarget {
  id: string;
  movieName: string;
  movieIdentifier?: string | null;
  movieSlug?: string | null;
  targetUrl?: string | null;
}

export interface FetchOptions {
  timeoutMs?: number;
  maxRetries?: number;
  backoffMs?: number;
  todayDhaka?: string; // YYYY-MM-DD override for deterministic testing
}

export const STAR_CINEPLEX_ENDPOINTS = {
  movies: "https://api.kichole.com/catalog/api/movies",
  shows: "https://api.kichole.com/inventory/api/shows",
  venues: "https://api.kichole.com/catalog/api/venues",
  siteBase: "https://starcineplex.com",
};

export function getTodayInDhaka(): string {
  const now = new Date();
  // Asia/Dhaka is UTC+6
  const dhakaMs = now.getTime() + 6 * 60 * 60 * 1000;
  return new Date(dhakaMs).toISOString().slice(0, 10);
}

function extractLocalizedText(val: { en?: string; bn?: string } | string | undefined | null): string | null {
  if (!val) return null;
  if (typeof val === "string") return val.trim() || null;
  return (val.en || val.bn || "").trim() || null;
}

function normalizeText(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export function isShowBookable(show: RawKicholeShow): boolean {
  const statusOk = show.status === "Selling";
  const seatsOk = (show.availableSeats ?? 0) > 0 && (show.onlineSeats ?? 0) > 0;
  const channel = (show.effectiveSalesChannel ?? "Both").toLowerCase();
  const channelOk = channel === "both" || channel === "online";
  return statusOk && seatsOk && channelOk;
}

export function validateCatalogPayload(movies: unknown, shows: unknown, venues: unknown): void {
  if (!Array.isArray(movies)) {
    throw new Error("SchemaError: /catalog/api/movies did not return an array");
  }
  if (!Array.isArray(shows)) {
    throw new Error("SchemaError: /inventory/api/shows did not return an array");
  }
  if (!Array.isArray(venues)) {
    throw new Error("SchemaError: /catalog/api/venues did not return an array");
  }
  if (movies.length > 0) {
    const sample = movies[0] as Record<string, unknown>;
    if (!sample.id || !sample.slug || !sample.title) {
      throw new Error("SchemaError: movie object missing required fields (id, slug, title)");
    }
  }
}

export function matchMovie(
  movies: RawKicholeMovie[],
  target: MonitorTarget
): RawKicholeMovie | null {
  // 1. Exact ID match
  if (target.movieIdentifier) {
    const byId = movies.find((m) => m.id === target.movieIdentifier);
    if (byId) return byId;
  }

  // 2. Exact slug match
  if (target.movieSlug) {
    const slugLower = target.movieSlug.toLowerCase();
    const bySlug = movies.find((m) => m.slug?.toLowerCase() === slugLower);
    if (bySlug) return bySlug;
  }

  // 3. Normalized title match
  const targetNorm = normalizeText(target.movieName);
  const byTitle = movies.find((m) => {
    const en = extractLocalizedText(m.title);
    if (en && normalizeText(en) === targetNorm) return true;
    if (typeof m.title === "object" && m.title?.bn && normalizeText(m.title.bn) === targetNorm) {
      return true;
    }
    return false;
  });
  if (byTitle) return byTitle;

  // 4. Partial containment match (for slight subtitle variations)
  return (
    movies.find((m) => {
      const en = extractLocalizedText(m.title);
      return en ? normalizeText(en).includes(targetNorm) : false;
    }) ?? null
  );
}

export function normalizeStarCineplexData(
  movies: RawKicholeMovie[],
  shows: RawKicholeShow[],
  venues: RawKicholeVenue[],
  target: MonitorTarget,
  todayDhaka: string = getTodayInDhaka()
): NormalizedSnapshot {
  validateCatalogPayload(movies, shows, venues);

  const venueMap = new Map<string, string>();
  for (const v of venues) {
    venueMap.set(v.id, extractLocalizedText(v.name) ?? v.slug ?? v.id);
  }

  const movie = matchMovie(movies, target);
  if (!movie) {
    return {
      found: false,
      stage: "movie_not_found",
      bookingStatus: "unavailable",
      movieId: null,
      slug: null,
      title: null,
      synopsis: null,
      posterUrl: null,
      bannerUrl: null,
      releaseDate: null,
      localReleaseDate: null,
      releaseClassification: null,
      isNowShowing: false,
      isUpcoming: false,
      formats: [],
      officialMovieUrl: null,
      officialBookingUrl: null,
      venues: [],
      dates: [],
      shows: [],
      bookableShowsCount: 0,
    };
  }

  const movieShows = shows
    .filter((s) => s.movieId === movie.id && s.status !== "Cancelled" && s.date >= todayDhaka)
    .sort((a, b) => `${a.date}T${a.time}`.localeCompare(`${b.date}T${b.time}`));

  const normalizedShows: NormalizedShow[] = movieShows.map((s) => {
    const bookable = isShowBookable(s);
    return {
      id: s.id,
      venueId: s.venueId,
      venueName: venueMap.get(s.venueId) ?? "Star Cineplex Branch",
      date: s.date,
      time: s.time,
      format: s.format ?? "2D",
      status: s.status,
      availableSeats: s.availableSeats ?? 0,
      onlineSeats: s.onlineSeats ?? 0,
      salesChannel: s.effectiveSalesChannel ?? "Unknown",
      isBookable: bookable,
      bookingUrl: `${STAR_CINEPLEX_ENDPOINTS.siteBase}/shows/${s.id}/seats`,
      minPriceBdt: s.priceRange?.minPaisa ? Math.round(s.priceRange.minPaisa / 100) : null,
    };
  });

  const uniqueVenues = Array.from(new Set(normalizedShows.map((s) => s.venueName))).sort();
  const uniqueDates = Array.from(new Set(normalizedShows.map((s) => s.date))).sort();
  const bookableShows = normalizedShows.filter((s) => s.isBookable);

  let stage: MonitorStatus = "movie_found";
  let bookingStatus: BookingStatus = "unavailable";

  if (bookableShows.length > 0) {
    stage = "booking_available";
    bookingStatus = "available";
  } else if (normalizedShows.length > 0) {
    stage = "showtimes_found";
    bookingStatus = normalizedShows.some((s) => s.status === "Selling") ? "potential" : "unavailable";
  } else if (movie.isUpcoming || movie.releaseClassification === "ComingSoon") {
    stage = "upcoming";
    bookingStatus = "unavailable";
  } else if (movie.isNowShowing || movie.releaseClassification === "Released") {
    stage = "movie_found";
    bookingStatus = "unavailable";
  }

  const officialMovieUrl = `${STAR_CINEPLEX_ENDPOINTS.siteBase}/movies/${movie.slug}`;
  const officialBookingUrl = bookableShows.length > 0 ? bookableShows[0].bookingUrl : null;

  return {
    found: true,
    stage,
    bookingStatus,
    movieId: movie.id,
    slug: movie.slug,
    title: extractLocalizedText(movie.title),
    synopsis: extractLocalizedText(movie.synopsis),
    posterUrl: movie.posterUrl ?? null,
    bannerUrl: movie.bannerUrl ?? null,
    releaseDate: movie.releaseDate ?? null,
    localReleaseDate: movie.localReleaseDate ?? null,
    releaseClassification: movie.releaseClassification ?? null,
    isNowShowing: Boolean(movie.isNowShowing),
    isUpcoming: Boolean(movie.isUpcoming),
    formats: Array.isArray(movie.formats) ? [...movie.formats].sort() : [],
    officialMovieUrl,
    officialBookingUrl,
    venues: uniqueVenues,
    dates: uniqueDates,
    shows: normalizedShows,
    bookableShowsCount: bookableShows.length,
  };
}

export async function computeSnapshotHash(snapshot: NormalizedSnapshot): Promise<string> {
  // Hash only meaningful fields (excludes volatile timestamps/counts if irrelevant)
  const canonical = JSON.stringify({
    found: snapshot.found,
    stage: snapshot.stage,
    bookingStatus: snapshot.bookingStatus,
    movieId: snapshot.movieId,
    title: snapshot.title,
    releaseDate: snapshot.releaseDate,
    localReleaseDate: snapshot.localReleaseDate,
    releaseClassification: snapshot.releaseClassification,
    officialMovieUrl: snapshot.officialMovieUrl,
    officialBookingUrl: snapshot.officialBookingUrl,
    venues: snapshot.venues,
    dates: snapshot.dates,
    shows: snapshot.shows.map((s) => ({
      id: s.id,
      date: s.date,
      time: s.time,
      venueId: s.venueId,
      status: s.status,
      isBookable: s.isBookable,
    })),
  });

  const data = new TextEncoder().encode(canonical);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function detectMeaningfulChanges(
  previous: NormalizedSnapshot | null,
  current: NormalizedSnapshot,
  movieName: string
): DetectedChangeEvent[] {
  const events: DetectedChangeEvent[] = [];

  // Initial baseline or newly found movie
  if (!previous || (!previous.found && current.found)) {
    if (current.found) {
      events.push({
        eventType: "movie_first_detected",
        severity: "high",
        title: `${current.title ?? movieName} detected on Star Cineplex`,
        description: `Movie listing found (${current.releaseClassification ?? "Listed"}).${
          current.localReleaseDate || current.releaseDate
            ? ` Release date: ${current.localReleaseDate ?? current.releaseDate}.`
            : ""
        }`,
        dedupKey: `movie_first_detected:${current.movieId}`,
        payload: {
          movieTitle: current.title ?? movieName,
          stage: current.stage,
          releaseDate: current.localReleaseDate ?? current.releaseDate,
          movieUrl: current.officialMovieUrl,
        },
      });
    }
  }

  if (!current.found) {
    return events;
  }

  // Release date announced or changed
  const prevRelease = previous?.localReleaseDate ?? previous?.releaseDate ?? null;
  const currRelease = current.localReleaseDate ?? current.releaseDate ?? null;
  if (currRelease && currRelease !== prevRelease && previous?.found) {
    events.push({
      eventType: "release_date_announced",
      severity: "high",
      title: `Release date updated for ${current.title ?? movieName}`,
      description: `Release date is now ${currRelease}${prevRelease ? ` (was ${prevRelease})` : ""}.`,
      dedupKey: `release_date:${current.movieId}:${currRelease}`,
      payload: {
        movieTitle: current.title ?? movieName,
        releaseDate: currRelease,
        previousReleaseDate: prevRelease,
        movieUrl: current.officialMovieUrl,
      },
    });
  }

  // Booking availability detected (CRITICAL!)
  const prevBookable = previous?.bookableShowsCount ?? 0;
  if (current.bookableShowsCount > 0 && prevBookable === 0) {
    const firstShow = current.shows.find((s) => s.isBookable);
    events.push({
      eventType: "booking_availability_detected",
      severity: "critical",
      title: `TICKETS AVAILABLE: ${current.title ?? movieName}`,
      description: `${current.bookableShowsCount} bookable show(s) live across ${current.venues.join(", ")} starting ${firstShow?.date} ${firstShow?.time}.`,
      dedupKey: `booking_available:${current.movieId}:${current.dates[0] ?? "now"}`,
      payload: {
        movieTitle: current.title ?? movieName,
        bookableShowsCount: current.bookableShowsCount,
        venues: current.venues,
        dates: current.dates,
        firstShowTime: firstShow?.time,
        firstShowDate: firstShow?.date,
        firstVenue: firstShow?.venueName,
        bookingUrl: current.officialBookingUrl,
        movieUrl: current.officialMovieUrl,
      },
    });
  } else if (current.shows.length > 0 && (previous?.shows.length ?? 0) === 0) {
    // Show schedule first detected (even if not yet bookable)
    events.push({
      eventType: "show_schedule_first_detected",
      severity: "high",
      title: `Show schedule appeared for ${current.title ?? movieName}`,
      description: `${current.shows.length} show(s) listed at ${current.venues.join(", ")} for ${current.dates.join(", ")}.`,
      dedupKey: `show_schedule:${current.movieId}:${current.dates.join(",")}`,
      payload: {
        movieTitle: current.title ?? movieName,
        showsCount: current.shows.length,
        venues: current.venues,
        dates: current.dates,
        movieUrl: current.officialMovieUrl,
      },
    });
  } else if (previous?.found && current.shows.length > 0) {
    // Check if showtimes or venues changed meaningfully
    const prevShowIds = new Set(previous.shows.map((s) => `${s.id}:${s.isBookable}`));
    const hasNewShows = current.shows.some((s) => !prevShowIds.has(`${s.id}:${s.isBookable}`));
    if (hasNewShows) {
      events.push({
        eventType: "showtimes_updated",
        severity: current.bookableShowsCount > 0 ? "high" : "info",
        title: `Showtimes updated for ${current.title ?? movieName}`,
        description: `Updated schedule: ${current.shows.length} show(s), ${current.bookableShowsCount} bookable across ${current.venues.join(", ")}.`,
        dedupKey: `showtimes_updated:${current.movieId}:${current.shows.map((s) => s.id).join(",").slice(0, 64)}`,
        payload: {
          movieTitle: current.title ?? movieName,
          showsCount: current.shows.length,
          bookableShowsCount: current.bookableShowsCount,
          venues: current.venues,
          dates: current.dates,
          bookingUrl: current.officialBookingUrl,
          movieUrl: current.officialMovieUrl,
        },
      });
    }
  }

  // Booking link detected for first time
  if (current.officialBookingUrl && !previous?.officialBookingUrl) {
    events.push({
      eventType: "booking_link_detected",
      severity: "critical",
      title: `Direct booking link live for ${current.title ?? movieName}`,
      description: `Booking URL active: ${current.officialBookingUrl}`,
      dedupKey: `booking_link:${current.movieId}:${current.officialBookingUrl}`,
      payload: {
        movieTitle: current.title ?? movieName,
        bookingUrl: current.officialBookingUrl,
        movieUrl: current.officialMovieUrl,
      },
    });
  }

  // Movie details updated (poster, classification)
  if (
    previous?.found &&
    (previous.releaseClassification !== current.releaseClassification ||
      previous.posterUrl !== current.posterUrl)
  ) {
    events.push({
      eventType: "movie_details_updated",
      severity: "info",
      title: `Movie details updated for ${current.title ?? movieName}`,
      description: `Classification: ${current.releaseClassification ?? "Unknown"}.`,
      dedupKey: `details:${current.movieId}:${current.releaseClassification}:${current.posterUrl ?? ""}`,
      payload: {
        movieTitle: current.title ?? movieName,
        releaseClassification: current.releaseClassification,
        movieUrl: current.officialMovieUrl,
      },
    });
  }

  return events;
}

export async function fetchWithRetry(
  url: string,
  options: { timeoutMs?: number; maxRetries?: number; backoffMs?: number } = {}
): Promise<Response> {
  const timeoutMs = options.timeoutMs ?? 15000;
  const maxRetries = options.maxRetries ?? 3;
  const backoffMs = options.backoffMs ?? 1000;

  let lastError: Error | null = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(url, {
        method: "GET",
        headers: {
          "User-Agent": "CineSentinel-Monitor/1.0 (+https://starcineplex.com)",
          Accept: "application/json",
          Origin: "https://starcineplex.com",
          Referer: "https://starcineplex.com/",
        },
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (res.ok) return res;

      // Don't retry 4xx client errors except 429 Too Many Requests
      if (res.status >= 400 && res.status < 500 && res.status !== 429) {
        throw new Error(`HTTP ${res.status} ${res.statusText} from ${url}`);
      }
      lastError = new Error(`HTTP ${res.status} ${res.statusText} from ${url}`);
    } catch (err) {
      clearTimeout(timer);
      lastError = err instanceof Error ? err : new Error(String(err));
    }

    if (attempt < maxRetries) {
      const delay = backoffMs * Math.pow(2, attempt);
      await new Promise((r) => setTimeout(r, delay));
    }
  }

  throw lastError ?? new Error(`Failed to fetch ${url}`);
}

export async function fetchStarCineplexCatalog(options: FetchOptions = {}): Promise<{
  movies: RawKicholeMovie[];
  shows: RawKicholeShow[];
  venues: RawKicholeVenue[];
  httpStatus: number;
}> {
  const [moviesRes, showsRes, venuesRes] = await Promise.all([
    fetchWithRetry(STAR_CINEPLEX_ENDPOINTS.movies, options),
    fetchWithRetry(STAR_CINEPLEX_ENDPOINTS.shows, options),
    fetchWithRetry(STAR_CINEPLEX_ENDPOINTS.venues, options),
  ]);

  const [movies, shows, venues] = await Promise.all([
    moviesRes.json(),
    showsRes.json(),
    venuesRes.json(),
  ]);

  validateCatalogPayload(movies, shows, venues);

  return {
    movies: movies as RawKicholeMovie[],
    shows: shows as RawKicholeShow[],
    venues: venues as RawKicholeVenue[],
    httpStatus: moviesRes.status,
  };
}
