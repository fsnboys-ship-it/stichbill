// India has a fixed UTC offset. SQLite CURRENT_TIMESTAMP strings are UTC.
const offset = 330 * 60 * 1000;
export function businessDay(value = new Date().toISOString()) {
  const utc = value.includes(" ") ? value.replace(" ", "T") + "Z" : value;
  return new Date(Date.parse(utc) + offset).toISOString().slice(0, 10);
}
export function dateBoundary(day: string, next = false) {
  return new Date(
    Date.parse(day + "T00:00:00+05:30") + (next ? 86400000 : 0),
  ).toISOString();
}
