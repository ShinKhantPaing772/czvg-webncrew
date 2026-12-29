// Award rules. Plain ESM so the app (via evaluator.ts) and the Node scripts in
// /scripts grant awards by the same rules.

const APPROVED_PIREP_STATUS = 1;
const REJECTED_PIREP_STATUS = 2;

/**
 * Parses criteria from database JSON or string.
 * @param {unknown} raw
 * @returns {import("./evaluator").AwardCriteria | null}
 */
export function parseCriteria(raw) {
  if (!raw) return null;
  if (typeof raw === "object") return raw;
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * The night awards are retired. A PIREP stores its date without a time, so a
 * night flight cannot be told from a day flight. Nobody can earn one any more,
 * and only pilots who already hold one still see it.
 * @param {import("./evaluator").AwardCriteria | null} criteria
 */
export function isRetiredCriteria(criteria) {
  return criteria?.type === "night_flights";
}

/**
 * Adds up what the award rules look at. Only approved PIREPs count, and a
 * rejected one ends the pilot's run of approvals.
 * @param {Array<{ departure: string, arrival: string, flighttime: number, status: number, aircraftName?: string | null }>} pireps
 *   All PIREPs of one pilot, in the order they were filed.
 * @param {Date | string | null | undefined} joined
 */
export function summarizePireps(pireps, joined) {
  let totalSeconds = 0;
  let totalFlights = 0;
  let maxSingleSeconds = 0;
  let cleanStreak = 0;
  let bestCleanStreak = 0;
  /** @type {Map<string, number>} */
  const airportCounts = new Map();
  /** @type {Map<string, number>} */
  const routeCounts = new Map();
  /** @type {Map<string, number>} */
  const aircraftCounts = new Map();

  for (const pirep of pireps) {
    if (pirep.status === REJECTED_PIREP_STATUS) cleanStreak = 0;
    if (pirep.status !== APPROVED_PIREP_STATUS) continue;

    totalFlights += 1;
    cleanStreak += 1;
    bestCleanStreak = Math.max(bestCleanStreak, cleanStreak);

    const seconds = Number(pirep.flighttime || 0);
    totalSeconds += seconds;
    maxSingleSeconds = Math.max(maxSingleSeconds, seconds);

    const dep = String(pirep.departure || "").trim().toUpperCase();
    const arr = String(pirep.arrival || "").trim().toUpperCase();
    if (dep) addOne(airportCounts, dep);
    if (arr) addOne(airportCounts, arr);
    if (dep && arr) {
      addOne(routeCounts, `${dep}-${arr}`);
      if (dep !== arr) addOne(routeCounts, `${arr}-${dep}`);
    }

    const aircraftName = String(pirep.aircraftName || "").toUpperCase();
    if (aircraftName) addOne(aircraftCounts, aircraftName);
  }

  const membershipDays = joined
    ? Math.max(
        0,
        Math.floor(
          (Date.now() - new Date(joined).getTime()) / (1000 * 60 * 60 * 24),
        ),
      )
    : 0;

  return {
    totalHours: totalSeconds / 3600,
    totalFlights,
    maxSingleDurationHours: maxSingleSeconds / 3600,
    airportCounts,
    routeCounts,
    aircraftCounts,
    cleanStreak,
    bestCleanStreak,
    membershipDays,
  };
}

/**
 * Checks if pilot meets criteria and computes progress.
 * @param {import("./evaluator").AwardCriteria} criteria
 * @param {ReturnType<typeof summarizePireps>} stats
 * @returns {{ meets: boolean, progress: import("./evaluator").ProgressInfo }}
 */
export function evaluateCriteria(criteria, stats) {
  switch (criteria.type) {
    case "hours": {
      const target = Number(criteria.threshold || 0);
      const current = Math.round(stats.totalHours * 10) / 10;
      return compare(current, target, "hours", `${current} / ${target} hrs`);
    }

    case "flights": {
      const target = Number(criteria.threshold || 0);
      const current = stats.totalFlights;
      return compare(current, target, "flights", `${current} / ${target} flights`);
    }

    case "airport": {
      const icao = String(criteria.icao || "").toUpperCase();
      const target = Number(criteria.count || 1);
      const current = stats.airportCounts.get(icao) || 0;
      return compare(current, target, "flights", `${current} / ${target} flights at ${icao}`);
    }

    case "route": {
      const [apt1, apt2] = (criteria.airports || []).map((a) =>
        String(a).toUpperCase(),
      );
      const target = Number(criteria.count || 1);
      const current =
        apt1 && apt2 ? stats.routeCounts.get(`${apt1}-${apt2}`) || 0 : 0;
      return compare(current, target, "flights", `${current} / ${target} sectors`);
    }

    case "aircraft": {
      const regex = new RegExp(String(criteria.match || "").toUpperCase(), "i");
      const target = Number(criteria.count || 1);
      let current = 0;
      for (const [name, count] of stats.aircraftCounts) {
        if (regex.test(name)) current += count;
      }
      return compare(current, target, "flights", `${current} / ${target} flights on ${criteria.match}`);
    }

    case "single_duration_hours": {
      const target = Number(criteria.threshold || 10);
      const current = Math.round(stats.maxSingleDurationHours * 10) / 10;
      return compare(current, target, "hours", `Max ${current} / ${target} hrs`);
    }

    case "airports_multi": {
      const target = Number(criteria.count || 1);
      let current = 0;
      for (const icao of criteria.airports || []) {
        current += stats.airportCounts.get(String(icao).toUpperCase()) || 0;
      }
      return compare(current, target, "flights", `${current} / ${target} sectors in region`);
    }

    case "clean_streak": {
      const target = Number(criteria.count || 20);
      // A run that was long enough still counts after a later rejection.
      // Until then, progress is the run the pilot is on now.
      const current =
        stats.bestCleanStreak >= target ? stats.bestCleanStreak : stats.cleanStreak;
      return compare(current, target, "flights", `${current} / ${target} approved in a row`);
    }

    case "membership_days": {
      const target = Number(criteria.days || 365);
      const current = stats.membershipDays;
      return compare(current, target, "days", `${current} / ${target} days active`);
    }

    // Flying earns neither "manual" awards, which staff grant, nor retired ones.
    default:
      return {
        meets: false,
        progress: {
          current: 0,
          target: 1,
          percentage: 0,
          unit: "manual",
          label: "Special commendation",
        },
      };
  }
}

/**
 * @param {number} current
 * @param {number} target
 * @param {string} unit
 * @param {string} label
 */
function compare(current, target, unit, label) {
  const percentage =
    target > 0 ? Math.min(100, Math.round((current / target) * 100)) : 100;
  return {
    meets: current >= target,
    progress: { current, target, percentage, unit, label },
  };
}

/**
 * @param {Map<string, number>} counts
 * @param {string} key
 */
function addOne(counts, key) {
  counts.set(key, (counts.get(key) || 0) + 1);
}
