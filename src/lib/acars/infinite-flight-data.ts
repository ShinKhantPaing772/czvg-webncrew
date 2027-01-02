export type UnknownRecord = Record<string, unknown>;

export function asRecord(value: unknown): UnknownRecord {
  return value && typeof value === "object" ? (value as UnknownRecord) : {};
}

export function getArray(value: unknown): UnknownRecord[] {
  if (Array.isArray(value)) {
    return value.filter(
      (item): item is UnknownRecord => Boolean(item) && typeof item === "object",
    );
  }

  const record = asRecord(value);
  const result = record.result;

  if (Array.isArray(result)) {
    return result.filter(
      (item): item is UnknownRecord => Boolean(item) && typeof item === "object",
    );
  }

  if (result && typeof result === "object") {
    const resultRecord = result as UnknownRecord;
    const nestedArrays = ["flights", "sessions", "items", "data"];
    for (const key of nestedArrays) {
      if (Array.isArray(resultRecord[key])) {
        return (resultRecord[key] as unknown[]).filter(
          (item): item is UnknownRecord =>
            Boolean(item) && typeof item === "object",
        );
      }
    }
  }

  return [];
}

export function getString(record: UnknownRecord, keys: string[]): string {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
    if (typeof value === "number") {
      return String(value);
    }
  }

  return "";
}

export function getNestedString(
  record: UnknownRecord,
  paths: string[],
): string {
  for (const path of paths) {
    const value = path
      .split(".")
      .reduce<unknown>((current, key) => asRecord(current)[key], record);

    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
    if (typeof value === "number") {
      return String(value);
    }
  }

  return "";
}

function normalizeIcao(value: string) {
  const trimmed = value.trim().toUpperCase();
  if (!/^[A-Z0-9]{4}$/.test(trimmed)) return "";
  // Exclude runway/approach tokens such as RW12, R25L, L12R, I25R
  if (/^RW\d{2}$/.test(trimmed)) return "";
  return trimmed;
}

function isPositiveFiniteNumber(value: unknown): value is number {
  const numeric = typeof value === "number" ? value : Number(value);
  return Number.isFinite(numeric) && numeric > 0;
}

/**
 * Merges two Infinite Flight flight records without allowing null, empty, or
 * zero placeholder values in `incoming` to overwrite valid data in `base`.
 * For cumulative telemetry fields (`totalTime`, `fuelUsedKg`, `landingCount`),
 * keeps the larger positive value so stale snapshots never regress fresher data.
 */
export function mergeFlightRecords(
  base: UnknownRecord,
  incoming: UnknownRecord,
): UnknownRecord {
  const merged: UnknownRecord = { ...base };
  const monotonicNumericKeys = new Set([
    "totalTime",
    "totalFlightTime",
    "dayTime",
    "nightTime",
    "fuelUsedKg",
    "fuelUsed",
    "fuelBurnedKg",
    "fuelBurned",
    "landingCount",
    "xp",
  ]);

  for (const [key, value] of Object.entries(incoming)) {
    if (value === null || value === undefined) continue;
    if (typeof value === "string" && !value.trim()) continue;
    if (Array.isArray(value) && value.length === 0 && Array.isArray(merged[key]) && (merged[key] as unknown[]).length > 0) {
      continue;
    }

    if (monotonicNumericKeys.has(key)) {
      const nextNum = typeof value === "number" ? value : Number(value);
      const prevNum =
        typeof merged[key] === "number"
          ? (merged[key] as number)
          : Number(merged[key]);
      if (!Number.isFinite(nextNum) || nextNum <= 0) {
        if (!isPositiveFiniteNumber(prevNum)) {
          merged[key] = value;
        }
        continue;
      }
      if (isPositiveFiniteNumber(prevNum) && prevNum > nextNum) {
        continue;
      }
      merged[key] = value;
      continue;
    }

    merged[key] = value;
  }

  return merged;
}

function normalizeDurationSeconds(key: string, value: number) {
  const lowerKey = key.toLowerCase();

  if (lowerKey.includes("millisecond") || lowerKey.endsWith("ms")) {
    return value / 1000;
  }

  if (
    lowerKey === "totaltime" ||
    lowerKey === "flighttime" ||
    lowerKey.includes("minute") ||
    lowerKey.endsWith("mins")
  ) {
    return value * 60;
  }

  if (lowerKey.includes("hour")) {
    return value * 60 * 60;
  }

  return value > 604800 ? value / 1000 : value;
}

function secondsToFlightTime(totalSeconds: number) {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return "";
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);

  return `${hours.toString().padStart(2, "0")}:${minutes
    .toString()
    .padStart(2, "0")}`;
}

export function parseInfiniteFlightDate(value: unknown) {
  if (typeof value !== "string" && typeof value !== "number") {
    return null;
  }

  if (typeof value === "number") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  const trimmed = value.trim();
  if (!trimmed) return null;

  // Standardize space separator to 'T' for reliable parsing across environments (e.g. WebKit)
  const withT = trimmed.replace(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:)/, "$1T$2");
  const iso =
    /^\d{4}-\d{2}-\d{2}T/.test(withT) && !/(?:z|[+-]\d{2}:?\d{2})$/i.test(withT)
      ? `${withT}Z`
      : withT;

  const date = new Date(iso);

  return Number.isNaN(date.getTime()) ? null : date;
}

function dateToSeconds(value: unknown) {
  const date = parseInfiniteFlightDate(value);
  if (!date) return null;

  return Math.max(0, (Date.now() - date.getTime()) / 1000);
}

export function extractFlightTime(flight: UnknownRecord) {
  const durationKeys = [
    "totalTime",
    "totalFlightTime",
    "totalTimeMinutes",
    "flightTime",
    "flightTimeMinutes",
    "duration",
    "durationMinutes",
    "durationSeconds",
    "flightTimeSeconds",
    "flightTimeMilliseconds",
    "flightTimeMs",
    "durationMilliseconds",
    "durationMs",
    "flightTimeHours",
    "durationHours",
    "totalTimeHours",
  ];

  for (const key of durationKeys) {
    const rawValue = flight[key];
    const value = typeof rawValue === "number" ? rawValue : Number(rawValue);
    if (Number.isFinite(value) && value > 0) {
      const time = secondsToFlightTime(normalizeDurationSeconds(key, value));
      if (time) return time;
    }
  }

  const createdDate = parseInfiniteFlightDate(
    flight.created ?? flight.createdAt ?? flight.startTime ?? flight.startedAt,
  );
  const lastReportDate = parseInfiniteFlightDate(
    flight.lastReport ?? flight.lastReported ?? flight.updatedAt,
  );

  if (createdDate && lastReportDate) {
    const diffSeconds =
      (lastReportDate.getTime() - createdDate.getTime()) / 1000;
    if (diffSeconds > 0) {
      return secondsToFlightTime(diffSeconds);
    }
  }

  if (createdDate) {
    const elapsedSeconds = Math.max(
      0,
      (Date.now() - createdDate.getTime()) / 1000,
    );
    if (elapsedSeconds > 0) {
      return secondsToFlightTime(elapsedSeconds);
    }
  }

  return "";
}

export function extractAirportFromRecord(
  record: UnknownRecord,
  keys: string[],
) {
  for (const key of keys) {
    const value = record[key];

    if (typeof value === "string") {
      const normalized = normalizeIcao(value);
      if (normalized.length === 4) return normalized;
    }

    const nestedIcao = getString(asRecord(value), [
      "icao",
      "icaoCode",
      "identifier",
      "airportIdentifier",
      "name",
    ]);

    if (nestedIcao) {
      const normalized = normalizeIcao(nestedIcao);
      if (normalized.length === 4) return normalized;
    }
  }

  return "";
}

function isProcedureFlightPlanItem(item: UnknownRecord) {
  if (Array.isArray(item.children) && item.children.length > 0) {
    return true;
  }
  return false;
}

export function extractAirportFromFlightPlan(
  plan: UnknownRecord,
  index: 0 | -1,
) {
  const root = asRecord(plan.result ?? plan);
  const direct = extractAirportFromRecord(root, [
    index === 0 ? "originAirport" : "destinationAirport",
    index === 0 ? "departureAirport" : "arrivalAirport",
    index === 0 ? "departure" : "arrival",
    index === 0 ? "origin" : "destination",
  ]);

  if (direct) return direct;

  const items = getArray(root.flightPlanItems ?? root.items);
  if (items.length > 0) {
    const ordered = index === 0 ? items : [...items].reverse();
    for (const item of ordered) {
      if (isProcedureFlightPlanItem(item)) continue;
      const candidate = extractAirportFromRecord(item, [
        "icao",
        "icaoCode",
        "identifier",
        "airportIdentifier",
        "name",
      ]);
      if (candidate) return candidate;
    }
  }

  if (Array.isArray(root.waypoints)) {
    const orderedWaypoints =
      index === 0 ? root.waypoints : [...root.waypoints].reverse();
    for (const waypoint of orderedWaypoints) {
      if (typeof waypoint === "string") {
        const candidate = normalizeIcao(waypoint);
        if (candidate) return candidate;
      } else if (waypoint && typeof waypoint === "object") {
        const candidate = extractAirportFromRecord(waypoint as UnknownRecord, [
          "icao",
          "icaoCode",
          "identifier",
          "airportIdentifier",
          "name",
        ]);
        if (candidate) return candidate;
      }
    }
  }

  return "";
}
