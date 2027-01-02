import { describe, expect, it } from "vitest";
import {
  extractAirportFromFlightPlan,
  extractAirportFromRecord,
  extractFlightTime,
  mergeFlightRecords,
  parseInfiniteFlightDate,
} from "./infinite-flight-data";

describe("infinite-flight-data", () => {
  describe("parseInfiniteFlightDate", () => {
    it("parses standard ISO date strings", () => {
      const date = parseInfiniteFlightDate("2026-10-26T15:30:00Z");
      expect(date).not.toBeNull();
      expect(date?.toISOString()).toBe("2026-10-26T15:30:00.000Z");
    });

    it("parses space-separated date strings without crashing or returning invalid date", () => {
      const date = parseInfiniteFlightDate("2026-10-26 15:30:00Z");
      expect(date).not.toBeNull();
      expect(date?.toISOString()).toBe("2026-10-26T15:30:00.000Z");
    });

    it("parses space-separated date strings without timezone by treating as UTC", () => {
      const date = parseInfiniteFlightDate("2026-10-26 15:30:00");
      expect(date).not.toBeNull();
      expect(date?.toISOString()).toBe("2026-10-26T15:30:00.000Z");
    });

    it("returns null for invalid inputs", () => {
      expect(parseInfiniteFlightDate(null)).toBeNull();
      expect(parseInfiniteFlightDate("not-a-date")).toBeNull();
      expect(parseInfiniteFlightDate("")).toBeNull();
    });
  });

  describe("extractFlightTime", () => {
    it("extracts flight time from totalTime in minutes", () => {
      expect(extractFlightTime({ totalTime: 142.5 })).toBe("02:22");
      expect(extractFlightTime({ totalTime: 60 })).toBe("01:00");
      expect(extractFlightTime({ totalTime: 45 })).toBe("00:45");
    });

    it("extracts flight time from numeric strings", () => {
      expect(extractFlightTime({ totalTime: "120" })).toBe("02:00");
    });

    it("computes duration from created and lastReport for live flights", () => {
      const time = extractFlightTime({
        created: "2026-10-26T10:00:00Z",
        lastReport: "2026-10-26T11:45:00Z",
      });
      expect(time).toBe("01:45");
    });

    it("returns empty string when no duration can be determined", () => {
      expect(extractFlightTime({})).toBe("");
    });
  });

  describe("extractAirportFromRecord", () => {
    it("extracts ICAO codes from record fields", () => {
      expect(
        extractAirportFromRecord({ departure: "ZGGG" }, ["departure"]),
      ).toBe("ZGGG");
      expect(
        extractAirportFromRecord(
          { departureAirport: { icao: "VHHH" } },
          ["departureAirport"],
        ),
      ).toBe("VHHH");
    });
  });

  describe("extractAirportFromFlightPlan", () => {
    it("extracts origin and destination from flight plan items", () => {
      const plan = {
        flightPlanItems: [
          { name: "ZGGG" },
          { name: "P123" },
          { name: "ZSPD" },
        ],
      };
      expect(extractAirportFromFlightPlan(plan, 0)).toBe("ZGGG");
      expect(extractAirportFromFlightPlan(plan, -1)).toBe("ZSPD");
    });

    it("skips procedures, runways, and 5-letter waypoints when extracting airports", () => {
      const plan = {
        flightPlanItems: [
          { name: "AMAHE", identifier: "AMAHE", children: null },
          { name: "ZGGG", identifier: "ZGGG", children: null },
          {
            name: "SID1A",
            identifier: "SID1A",
            type: 0,
            children: [{ name: "WPT1", identifier: "WPT1" }],
          },
          { name: "ZSPD", identifier: "ZSPD", children: null },
          {
            name: "L12R",
            identifier: "L12R",
            type: 2,
            children: [{ name: "RW12R", identifier: "RW12R" }],
          },
          { name: "RW12", identifier: "RW12", children: null },
        ],
      };
      expect(extractAirportFromFlightPlan(plan, 0)).toBe("ZGGG");
      expect(extractAirportFromFlightPlan(plan, -1)).toBe("ZSPD");
    });

    it("falls back to string-array waypoints when flightPlanItems is empty", () => {
      const plan = {
        waypoints: ["ZGGG", "AMAHE", "ZSPD"],
      };
      expect(extractAirportFromFlightPlan(plan, 0)).toBe("ZGGG");
      expect(extractAirportFromFlightPlan(plan, -1)).toBe("ZSPD");
    });
  });

  describe("mergeFlightRecords", () => {
    it("does not overwrite valid fields with null, empty strings, or zero placeholders", () => {
      const merged = mergeFlightRecords(
        {
          id: "flight-1",
          originAirport: "ZGGG",
          destinationAirport: "ZSPD",
          totalTime: 120,
          fuelUsedKg: 13500,
        },
        {
          originAirport: null,
          destinationAirport: "",
          totalTime: 0,
          fuelUsedKg: null,
          callsign: "CSN123VG",
        },
      );

      expect(merged.originAirport).toBe("ZGGG");
      expect(merged.destinationAirport).toBe("ZSPD");
      expect(merged.totalTime).toBe(120);
      expect(merged.fuelUsedKg).toBe(13500);
      expect(merged.callsign).toBe("CSN123VG");
    });

    it("prefers larger cumulative values when fresher telemetry arrives", () => {
      const merged = mergeFlightRecords(
        {
          originAirport: "ZGGG",
          destinationAirport: null,
          totalTime: 90,
          fuelUsedKg: 9000,
        },
        {
          destinationAirport: "ZSPD",
          totalTime: 128,
          fuelUsedKg: 14120,
        },
      );

      expect(merged.originAirport).toBe("ZGGG");
      expect(merged.destinationAirport).toBe("ZSPD");
      expect(merged.totalTime).toBe(128);
      expect(merged.fuelUsedKg).toBe(14120);
    });
  });
});
