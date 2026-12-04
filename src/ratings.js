// How a workout (or one exercise) went, 1–5 — see docs/progression-spec.md.
// Always optional: an unrated session counts normally. Wording stays gentle;
// the number does the work.
export const RATINGS = [
  { value: 1, label: "Tough one" },
  { value: 2, label: "Rough" },
  { value: 3, label: "OK" },
  { value: 4, label: "Good" },
  { value: 5, label: "Awesome" },
];
export const ratingLabel = v => RATINGS.find(r => r.value === v)?.label || null;

// Rating fields copied into an exercise's history entry: the workout's
// rating and, if given, the exercise's own (which wins when reading).
export const ratingFields = (entry, sessionRating) => ({
  ...(sessionRating ? { sessionRating } : {}),
  ...(entry?.rating ? { rating: entry.rating } : {}),
});
