import { describe, expect, it, vi } from "vitest";
import {
  computeSnapshotHash,
  detectMeaningfulChanges,
  fetchWithRetry,
  normalizeStarCineplexData,
  type MonitorTarget,
} from "../../supabase/functions/_shared/monitor-engine";
import {
  buildNotificationPayload,
  formatEmailHtml,
  formatTelegramMessage,
  isWithinQuietHours,
} from "../../supabase/functions/_shared/notifications";
import {
  FIXTURE_MOVIE_RELEASED,
  FIXTURE_MOVIE_UPCOMING,
  FIXTURE_SHOW_BOOKABLE,
  FIXTURE_SHOW_CANCELLED_PAST,
  FIXTURE_SHOW_UPCOMING_NOT_SELLING,
  FIXTURE_VENUES,
} from "../fixtures/starcineplex";

const TARGET: MonitorTarget = {
  id: "mon-1",
  movieName: "Avengers: Doomsday",
  movieSlug: "avengers-doomsday",
};

describe("Star Cineplex Monitoring Engine", () => {
  it("detects movie_not_found when movie is absent from catalog", () => {
    const snap = normalizeStarCineplexData([], [], FIXTURE_VENUES, TARGET, "2026-12-01");
    expect(snap.found).toBe(false);
    expect(snap.stage).toBe("movie_not_found");
    expect(snap.bookingStatus).toBe("unavailable");
  });

  it("detects upcoming stage and ignores cancelled/past shows", () => {
    const snap = normalizeStarCineplexData(
      [FIXTURE_MOVIE_UPCOMING],
      [FIXTURE_SHOW_CANCELLED_PAST],
      FIXTURE_VENUES,
      TARGET,
      "2026-12-01"
    );
    expect(snap.found).toBe(true);
    expect(snap.stage).toBe("upcoming");
    expect(snap.bookingStatus).toBe("unavailable");
    expect(snap.shows).toHaveLength(0);
    expect(snap.officialMovieUrl).toBe("https://starcineplex.com/movies/avengers-doomsday");
  });

  it("detects showtimes_found without false booking alert when status is Upcoming", () => {
    const snap = normalizeStarCineplexData(
      [FIXTURE_MOVIE_RELEASED],
      [FIXTURE_SHOW_UPCOMING_NOT_SELLING],
      FIXTURE_VENUES,
      TARGET,
      "2026-12-01"
    );
    expect(snap.stage).toBe("showtimes_found");
    expect(snap.bookingStatus).toBe("unavailable");
    expect(snap.bookableShowsCount).toBe(0);
    expect(snap.officialBookingUrl).toBeNull();
  });

  it("detects booking_available when multi-signal checks pass", () => {
    const snap = normalizeStarCineplexData(
      [FIXTURE_MOVIE_RELEASED],
      [FIXTURE_SHOW_BOOKABLE],
      FIXTURE_VENUES,
      TARGET,
      "2026-12-01"
    );
    expect(snap.stage).toBe("booking_available");
    expect(snap.bookingStatus).toBe("available");
    expect(snap.bookableShowsCount).toBe(1);
    expect(snap.officialBookingUrl).toBe(
      `https://starcineplex.com/shows/${FIXTURE_SHOW_BOOKABLE.id}/seats`
    );
    expect(snap.venues).toContain("Bashundhara Shopping Mall, Panthapath");
  });

  it("throws SchemaError when API payload structure changes", () => {
    expect(() =>
      normalizeStarCineplexData(
        [{ invalid: true }] as never,
        [],
        FIXTURE_VENUES,
        TARGET,
        "2026-12-01"
      )
    ).toThrow(/SchemaError/);
  });

  it("produces stable hashes for identical meaningful state", async () => {
    const snap1 = normalizeStarCineplexData(
      [FIXTURE_MOVIE_UPCOMING],
      [],
      FIXTURE_VENUES,
      TARGET,
      "2026-12-01"
    );
    const snap2 = normalizeStarCineplexData(
      [FIXTURE_MOVIE_UPCOMING],
      [],
      FIXTURE_VENUES,
      TARGET,
      "2026-12-01"
    );
    expect(await computeSnapshotHash(snap1)).toBe(await computeSnapshotHash(snap2));
  });

  it("retries transient 503 errors with backoff", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("Service Unavailable", { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify([]), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const res = await fetchWithRetry("https://example.com", {
      maxRetries: 2,
      backoffMs: 10,
      timeoutMs: 1000,
    });
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    vi.unstubAllGlobals();
  });
});

describe("Notification Formatting & Quiet Hours", () => {
  it("bypasses quiet hours for critical booking alerts", () => {
    const now = new Date("2026-12-01T20:30:00Z"); // 02:30 AM in Asia/Dhaka
    const quiet = {
      enabled: true,
      start: "01:00",
      end: "07:00",
      timezone: "Asia/Dhaka",
      bypassForBooking: true,
    };

    expect(isWithinQuietHours(quiet, "info", "showtimes_updated", now)).toBe(true);
    expect(isWithinQuietHours(quiet, "critical", "booking_availability_detected", now)).toBe(false);
  });

  it("formats email HTML and Telegram messages with booking links", () => {
    const events = detectMeaningfulChanges(
      normalizeStarCineplexData([FIXTURE_MOVIE_UPCOMING], [], FIXTURE_VENUES, TARGET, "2026-12-01"),
      normalizeStarCineplexData(
        [FIXTURE_MOVIE_RELEASED],
        [FIXTURE_SHOW_BOOKABLE],
        FIXTURE_VENUES,
        TARGET,
        "2026-12-01"
      ),
      "Avengers: Doomsday"
    );

    const bookingEvent = events.find((e) => e.eventType === "booking_availability_detected")!;
    expect(bookingEvent).toBeDefined();

    const payload = buildNotificationPayload(bookingEvent, "mon-1", "AVAILABLE");
    const html = formatEmailHtml(payload);
    const tg = formatTelegramMessage(payload);

    expect(html).toContain("Book Tickets Now");
    expect(html).toContain(FIXTURE_SHOW_BOOKABLE.id);
    expect(tg).toContain("TICKETS AVAILABLE");
    expect(tg).toContain(FIXTURE_SHOW_BOOKABLE.id);
  });
});
