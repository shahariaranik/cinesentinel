import type {
  RawKicholeMovie,
  RawKicholeShow,
  RawKicholeVenue,
} from "../../supabase/functions/_shared/monitor-engine";

export const FIXTURE_VENUES: RawKicholeVenue[] = [
  {
    id: "8be12859-1385-45b6-89da-46ab8154ea3d",
    name: { en: "Bashundhara Shopping Mall, Panthapath", bn: "বসুন্ধরা সিটি" },
    slug: "bashundhara-city",
    cityName: "Dhaka",
  },
  {
    id: "429925b0-b1a5-42bd-b109-4d189c608797",
    name: { en: "Bali Arcade, Chattogram", bn: "বালি আর্কেড" },
    slug: "bali-arcade",
    cityName: "Chittagong",
  },
];

export const FIXTURE_MOVIE_UPCOMING: RawKicholeMovie = {
  id: "644a3bb9-0dca-4b45-87b4-f86c90936dc5",
  title: { en: "Avengers: Doomsday", bn: "Avengers: Doomsday" },
  slug: "avengers-doomsday",
  synopsis: { en: "Beloved heroes from three distinct universes collide." },
  posterUrl: "https://cdn.kichole.com/mock/poster.png",
  releaseDate: "2026-12-16",
  localReleaseDate: "2026-12-18",
  releaseClassification: "ComingSoon",
  isNowShowing: false,
  isUpcoming: true,
  formats: ["2D", "3D"],
};

export const FIXTURE_MOVIE_RELEASED: RawKicholeMovie = {
  ...FIXTURE_MOVIE_UPCOMING,
  releaseClassification: "Released",
  isNowShowing: true,
  isUpcoming: false,
};

export const FIXTURE_SHOW_CANCELLED_PAST: RawKicholeShow = {
  id: "3ea00453-1792-4785-bf67-97713b8b30bd",
  movieId: FIXTURE_MOVIE_UPCOMING.id,
  venueId: FIXTURE_VENUES[0].id,
  date: "2026-10-16",
  time: "11:45",
  format: "3D",
  status: "Cancelled",
  totalSeats: 248,
  availableSeats: 243,
  onlineSeats: 248,
  effectiveSalesChannel: "Both",
};

export const FIXTURE_SHOW_UPCOMING_NOT_SELLING: RawKicholeShow = {
  id: "11111111-1111-4111-8111-111111111111",
  movieId: FIXTURE_MOVIE_RELEASED.id,
  venueId: FIXTURE_VENUES[0].id,
  date: "2026-12-18",
  time: "14:00",
  format: "3D",
  status: "Upcoming",
  totalSeats: 248,
  availableSeats: 248,
  onlineSeats: 248,
  effectiveSalesChannel: "Both",
};

export const FIXTURE_SHOW_BOOKABLE: RawKicholeShow = {
  id: "22222222-2222-4222-8222-222222222222",
  movieId: FIXTURE_MOVIE_RELEASED.id,
  venueId: FIXTURE_VENUES[0].id,
  date: "2026-12-18",
  time: "19:30",
  format: "3D",
  status: "Selling",
  totalSeats: 248,
  availableSeats: 190,
  onlineSeats: 190,
  effectiveSalesChannel: "Both",
  priceRange: { minPaisa: 60000, maxPaisa: 120000 },
};
