import { describe, expect, it } from "vitest";
import {
  computeSnapshotHash,
  detectMeaningfulChanges,
  normalizeStarCineplexData,
  type MonitorTarget,
} from "../../supabase/functions/_shared/monitor-engine";
import {
  FIXTURE_MOVIE_RELEASED,
  FIXTURE_MOVIE_UPCOMING,
  FIXTURE_SHOW_BOOKABLE,
  FIXTURE_SHOW_UPCOMING_NOT_SELLING,
  FIXTURE_VENUES,
} from "../fixtures/starcineplex";

const TARGET: MonitorTarget = {
  id: "mon-e2e",
  movieName: "Avengers: Doomsday",
  movieSlug: "avengers-doomsday",
};

describe("End-to-End Monitoring Lifecycle Simulation", () => {
  it("progresses cleanly through not_found -> upcoming -> showtimes -> booking_available", async () => {
    // Stage 1: Not Listed
    const s1 = normalizeStarCineplexData([], [], FIXTURE_VENUES, TARGET, "2026-12-01");
    expect(s1.stage).toBe("movie_not_found");
    expect(detectMeaningfulChanges(null, s1, TARGET.movieName)).toHaveLength(0);

    // Stage 2: Appears as Upcoming
    const s2 = normalizeStarCineplexData(
      [FIXTURE_MOVIE_UPCOMING],
      [],
      FIXTURE_VENUES,
      TARGET,
      "2026-12-01"
    );
    expect(s2.stage).toBe("upcoming");
    const e2 = detectMeaningfulChanges(s1, s2, TARGET.movieName);
    expect(e2.map((e) => e.eventType)).toContain("movie_first_detected");

    // Stage 3: Duplicate run produces zero events and identical hash
    const s2Dup = normalizeStarCineplexData(
      [FIXTURE_MOVIE_UPCOMING],
      [],
      FIXTURE_VENUES,
      TARGET,
      "2026-12-01"
    );
    expect(await computeSnapshotHash(s2)).toBe(await computeSnapshotHash(s2Dup));
    expect(detectMeaningfulChanges(s2, s2Dup, TARGET.movieName)).toHaveLength(0);

    // Stage 4: Showtimes appear (not yet bookable)
    const s3 = normalizeStarCineplexData(
      [FIXTURE_MOVIE_RELEASED],
      [FIXTURE_SHOW_UPCOMING_NOT_SELLING],
      FIXTURE_VENUES,
      TARGET,
      "2026-12-01"
    );
    expect(s3.stage).toBe("showtimes_found");
    const e3 = detectMeaningfulChanges(s2, s3, TARGET.movieName);
    expect(e3.map((e) => e.eventType)).toContain("show_schedule_first_detected");
    expect(e3.map((e) => e.eventType)).not.toContain("booking_availability_detected");

    // Stage 5: Tickets become bookable -> CRITICAL booking alert
    const s4 = normalizeStarCineplexData(
      [FIXTURE_MOVIE_RELEASED],
      [FIXTURE_SHOW_BOOKABLE],
      FIXTURE_VENUES,
      TARGET,
      "2026-12-01"
    );
    expect(s4.stage).toBe("booking_available");
    const e4 = detectMeaningfulChanges(s3, s4, TARGET.movieName);
    expect(e4.map((e) => e.eventType)).toContain("booking_availability_detected");
    expect(e4.map((e) => e.eventType)).toContain("booking_link_detected");
  });
});
