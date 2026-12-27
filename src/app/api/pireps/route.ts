import { after, NextRequest, NextResponse } from "next/server";
import { col, fn, Op, where as sqlWhere } from "sequelize";
import { models } from "@/lib/models";
import sequelize from "@/lib/database";
import { requireCrewAuth } from "@/lib/server-auth";
import { canPilotUseAircraft } from "@/lib/aircraft-eligibility";
import { postDiscordWebhook } from "@/lib/discord-webhook";
import { getPilotRankTime } from "@/lib/pilot-flight-time";
import {
  MAX_PIREP_COMMENTS,
} from "@/lib/pirep-comments";
import { PENDING_PIREP_STATUS } from "@/lib/pirep-edit";

function normalizeIcao(value: unknown) {
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

function parseFlightTime(value: unknown) {
  if (typeof value !== "string") return null;

  const match = value.trim().match(/^(\d{1,3}):([0-5]\d)$/);
  if (!match) return null;

  const hours = Number(match[1]);
  const minutes = Number(match[2]);

  if (!Number.isInteger(hours) || hours < 0) return null;

  return hours * 3600 + minutes * 60;
}

function parseFlightDate(value: unknown) {
  if (!value) return new Date();

  const parsed = new Date(value as string);
  if (Number.isNaN(parsed.getTime())) return null;

  const now = Date.now();
  const oneYearAgo = now - 365 * 24 * 60 * 60 * 1000;
  const oneDayAhead = now + 24 * 60 * 60 * 1000;

  if (parsed.getTime() < oneYearAgo || parsed.getTime() > oneDayAhead) {
    return null;
  }

  return parsed;
}

async function canUseMultiplier(pilotId: number, minrankid?: number | null) {
  if (!minrankid) return true;

  const rank = await models.Rank.findByPk(minrankid);
  if (!rank) return false;

  const { rankSeconds } = await getPilotRankTime(pilotId);
  return rankSeconds >= rank.timereq;
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireCrewAuth(request);
    if (!auth.ok) return auth.response;

    const body = await request.json();
    const {
      flightnum,
      departure,
      arrival,
      flightTime,
      date,
      aircraftId,
      fuelUsed,
      multi,
      pilotid,
      pilotname,
      pilotcallsign,
      notes,
    } = body;

    if (!pilotid) {
      return NextResponse.json(
        { error: "Pilot ID is required" },
        { status: 400 }
      );
    }

    if (String(auth.user.id) !== String(pilotid)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const normalizedDeparture = normalizeIcao(departure);
    const normalizedArrival = normalizeIcao(arrival);

    if (!/^[A-Z0-9]{4}$/.test(normalizedDeparture)) {
      return NextResponse.json(
        { error: "Departure ICAO must be 4 characters" },
        { status: 400 }
      );
    }

    if (!/^[A-Z0-9]{4}$/.test(normalizedArrival)) {
      return NextResponse.json(
        { error: "Arrival ICAO must be 4 characters" },
        { status: 400 }
      );
    }

    const parsedAircraftId = Number(aircraftId);
    if (!Number.isInteger(parsedAircraftId) || parsedAircraftId <= 0) {
      return NextResponse.json(
        { error: "Aircraft ID is required" },
        { status: 400 }
      );
    }

    const aircraft = await models.Aircraft.findOne({
      where: { id: parsedAircraftId, status: 1 },
    });
    if (!aircraft) {
      return NextResponse.json(
        { error: "Selected aircraft is not available" },
        { status: 400 }
      );
    }

    if (!(await canPilotUseAircraft(auth.user.id, aircraft))) {
      return NextResponse.json(
        { error: "You do not meet this aircraft's rank or award requirement" },
        { status: 403 },
      );
    }

    const totalSeconds = parseFlightTime(flightTime);
    if (totalSeconds === null || totalSeconds <= 0) {
      return NextResponse.json(
        { error: "Invalid flight time format. Expected HH:MM" },
        { status: 400 }
      );
    }

    const parsedDate = parseFlightDate(date);
    if (!parsedDate) {
      return NextResponse.json(
        { error: "Invalid flight date" },
        { status: 400 }
      );
    }

    // --- Parse fuel used ---
    let parsedFuel;
    try {
      parsedFuel = parseFloat(fuelUsed);
      if (!Number.isFinite(parsedFuel) || parsedFuel < 0) {
        throw new Error("Invalid fuel amount");
      }
    } catch {
      return NextResponse.json(
        { error: "Invalid fuel amount" },
        { status: 400 }
      );
    }

    // --- Fetch multiplier only if a code is provided ---
    let multiplier = null;
    if (multi && typeof multi === "string" && multi.trim() !== "") {
      const multiplierCode = Number(multi.trim());
      if (!Number.isInteger(multiplierCode) || multiplierCode < -2_147_483_648 || multiplierCode > 2_147_483_647) {
        return NextResponse.json({ error: "Invalid multiplier code" }, { status: 400 });
      }
      multiplier = await models.Multiplier.findOne({
        where: { code: multiplierCode },
      });

      if (!multiplier) {
        return NextResponse.json(
          { error: "Invalid multiplier code" },
          { status: 400 }
        );
      }

      if (!(await canUseMultiplier(auth.user.id, multiplier.minrankid))) {
        return NextResponse.json(
          { error: "You do not meet the rank requirement for this multiplier" },
          { status: 403 }
        );
      }
    }

    // Apply multiplier if available
    const adjustedSeconds = multiplier
      ? totalSeconds * multiplier.multiplier
      : totalSeconds;

    // Convert adjusted seconds back to HH:MM format for display
    const adjustedHours = Math.floor(adjustedSeconds / 3600);
    const adjustedMinutes = Math.floor((adjustedSeconds % 3600) / 60);
    const adjustedFlightTime = `${adjustedHours
      .toString()
      .padStart(2, "0")}:${adjustedMinutes.toString().padStart(2, "0")}`;

    // DATEONLY values must be passed as calendar-date strings. Passing a Date
    // lets Sequelize format it in the server's local timezone and shift a day.
    const flightDate = parsedDate.toISOString().slice(0, 10);
    const trimmedFlightnum = String(flightnum || "").trim();

    const duplicatePirep = await models.Pirep.findOne({
      where: {
        pilotid: auth.user.id,
        [Op.and]: [sqlWhere(fn("lower", col("flightnum")), trimmedFlightnum.toLowerCase())],
        departure: normalizedDeparture,
        arrival: normalizedArrival,
        aircraftid: parsedAircraftId,
        flighttime: Math.round(adjustedSeconds),
        date: flightDate,
      },
      attributes: ["id"],
    });

    if (duplicatePirep) {
      return NextResponse.json(
        {
          error:
            "This exact PIREP already exists for the same flight, route, aircraft, date, and duration.",
        },
        { status: 409 },
      );
    }

    const trimmedNotes = typeof notes === "string" ? notes.trim() : "";

    // --- Create PIREP and its optional pilot note ---
    const pirep = await sequelize.transaction(async (transaction) => {
      const createdPirep = await models.Pirep.create(
        {
          flightnum: trimmedFlightnum,
          departure: normalizedDeparture,
          arrival: normalizedArrival,
          flighttime: Math.round(adjustedSeconds),
          pilotid: auth.user.id,
          date: flightDate,
          aircraftid: parsedAircraftId,
          fuelused: Math.round(parsedFuel),
          multi: multiplier ? multiplier.name : "None",
          status: 0,
        },
        { transaction },
      );

      if (trimmedNotes) {
        await models.PirepComment.create(
          {
            pirepid: createdPirep.id,
            userid: auth.user.id,
            content: trimmedNotes,
          },
          { transaction },
        );
      }

      return createdPirep;
    });

    // --- Discord Webhook ---
    const webhookUrl = process.env.DISCORD_WEBHOOK;
    if (webhookUrl) {
      const discordPayload = {
        embeds: [
          {
            title: "New PIREP submitted!",
            color: 3447003,
            fields: [
              {
                name: "Flight Number",
                value: String(flightnum || "").trim(),
                inline: false,
              },
              {
                name: "Pilot",
                value: `${pilotname} (${pilotcallsign})`,
                inline: false,
              },
              {
                name: "Route",
                value: `${normalizedDeparture} - ${normalizedArrival}`,
                inline: false,
              },
              {
                name: "Fuel Used",
                value: `${parsedFuel} KG`,
                inline: false,
              },
              { name: "Flight Time", value: adjustedFlightTime, inline: false },
            ],
            footer: {
              text: `China Southern Virtual Group • ${new Date().toLocaleDateString()} ${new Date().toLocaleTimeString(
                [],
                { hour: "2-digit", minute: "2-digit" }
              )}`,
            },
          },
        ],
      };

      // The PIREP is already saved, so post after responding: a Discord
      // outage must not turn a successful submission into an error.
      after(() => postDiscordWebhook(webhookUrl, discordPayload, "[PIREP]"));
    }

    return NextResponse.json({ pirep });
  } catch (error) {
    console.error("[PIREP] Error:", error);
    return NextResponse.json(
      { error: "Failed to submit PIREP" },
      { status: 500 }
    );
  }
}

export async function PUT(request: NextRequest) {
  try {
    const auth = await requireCrewAuth(request);
    if (!auth.ok) return auth.response;

    const body = await request.json();
    const {
      id,
      flightnum,
      departure,
      arrival,
      flightTime,
      date,
      aircraftId,
      fuelUsed,
      multi,
      notes,
    } = body;

    const pirepId = Number(id);
    if (!Number.isInteger(pirepId) || pirepId <= 0) {
      return NextResponse.json({ error: "PIREP ID is required" }, { status: 400 });
    }

    const existing = await models.Pirep.findByPk(pirepId);
    if (!existing) {
      return NextResponse.json({ error: "PIREP not found" }, { status: 404 });
    }
    if (Number(existing.pilotid) !== Number(auth.user.id)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    if (Number(existing.status) !== PENDING_PIREP_STATUS) {
      return NextResponse.json(
        { error: "This PIREP can only be edited before review" },
        { status: 409 },
      );
    }

    const normalizedDeparture = normalizeIcao(departure);
    const normalizedArrival = normalizeIcao(arrival);

    if (!/^[A-Z0-9]{4}$/.test(normalizedDeparture)) {
      return NextResponse.json(
        { error: "Departure ICAO must be 4 characters" },
        { status: 400 },
      );
    }

    if (!/^[A-Z0-9]{4}$/.test(normalizedArrival)) {
      return NextResponse.json(
        { error: "Arrival ICAO must be 4 characters" },
        { status: 400 },
      );
    }

    const parsedAircraftId = Number(aircraftId);
    if (!Number.isInteger(parsedAircraftId) || parsedAircraftId <= 0) {
      return NextResponse.json(
        { error: "Aircraft ID is required" },
        { status: 400 },
      );
    }

    const keepingAircraft = parsedAircraftId === Number(existing.aircraftid);
    const aircraft = await models.Aircraft.findOne({
      where: keepingAircraft
        ? { id: parsedAircraftId }
        : { id: parsedAircraftId, status: 1 },
    });
    if (!aircraft) {
      return NextResponse.json(
        { error: "Selected aircraft is not available" },
        { status: 400 },
      );
    }

    if (!keepingAircraft && !(await canPilotUseAircraft(auth.user.id, aircraft))) {
      return NextResponse.json(
        { error: "You do not meet this aircraft's rank or award requirement" },
        { status: 403 },
      );
    }

    const totalSeconds = parseFlightTime(flightTime);
    if (totalSeconds === null || totalSeconds <= 0) {
      return NextResponse.json(
        { error: "Invalid flight time format. Expected HH:MM" },
        { status: 400 },
      );
    }

    const parsedDate = parseFlightDate(date);
    if (!parsedDate) {
      return NextResponse.json(
        { error: "Invalid flight date" },
        { status: 400 },
      );
    }

    let parsedFuel;
    try {
      parsedFuel = parseFloat(fuelUsed);
      if (!Number.isFinite(parsedFuel) || parsedFuel < 0) {
        throw new Error("Invalid fuel amount");
      }
    } catch {
      return NextResponse.json(
        { error: "Invalid fuel amount" },
        { status: 400 },
      );
    }

    let multiplier = null;
    if (multi && typeof multi === "string" && multi.trim() !== "") {
      const multiplierCode = Number(multi.trim());
      if (!Number.isInteger(multiplierCode) || multiplierCode < -2_147_483_648 || multiplierCode > 2_147_483_647) {
        return NextResponse.json({ error: "Invalid multiplier code" }, { status: 400 });
      }
      multiplier = await models.Multiplier.findOne({
        where: { code: multiplierCode },
      });

      if (!multiplier) {
        return NextResponse.json(
          { error: "Invalid multiplier code" },
          { status: 400 },
        );
      }

      if (!(await canUseMultiplier(auth.user.id, multiplier.minrankid))) {
        return NextResponse.json(
          { error: "You do not meet the rank requirement for this multiplier" },
          { status: 403 },
        );
      }
    }

    const adjustedSeconds = multiplier
      ? totalSeconds * multiplier.multiplier
      : totalSeconds;
    const flightDate = parsedDate.toISOString().slice(0, 10);
    const trimmedFlightnum = String(flightnum || "").trim();
    if (trimmedFlightnum.length < 2) {
      return NextResponse.json(
        { error: "Flight number must be at least 2 characters." },
        { status: 400 },
      );
    }

    const duplicatePirep = await models.Pirep.findOne({
      where: {
        id: { [Op.ne]: pirepId },
        pilotid: auth.user.id,
        [Op.and]: [sqlWhere(fn("lower", col("flightnum")), trimmedFlightnum.toLowerCase())],
        departure: normalizedDeparture,
        arrival: normalizedArrival,
        aircraftid: parsedAircraftId,
        flighttime: Math.round(adjustedSeconds),
        date: flightDate,
      },
      attributes: ["id"],
    });

    if (duplicatePirep) {
      return NextResponse.json(
        {
          error:
            "This exact PIREP already exists for the same flight, route, aircraft, date, and duration.",
        },
        { status: 409 },
      );
    }

    const trimmedNotes = typeof notes === "string" ? notes.trim() : "";

    const pirep = await sequelize.transaction(async (transaction) => {
      const lockedPirep = await models.Pirep.findByPk(pirepId, {
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!lockedPirep) {
        throw Object.assign(new Error("PIREP not found"), { status: 404 });
      }
      if (Number(lockedPirep.pilotid) !== Number(auth.user.id)) {
        throw Object.assign(new Error("Forbidden"), { status: 403 });
      }
      if (Number(lockedPirep.status) !== PENDING_PIREP_STATUS) {
        throw Object.assign(new Error("This PIREP can only be edited before review"), { status: 409 });
      }

      await lockedPirep.update(
        {
          flightnum: trimmedFlightnum,
          departure: normalizedDeparture,
          arrival: normalizedArrival,
          flighttime: Math.round(adjustedSeconds),
          date: flightDate,
          aircraftid: parsedAircraftId,
          fuelused: Math.round(parsedFuel),
          multi: multiplier ? multiplier.name : "None",
        },
        { transaction },
      );

      const comments = await models.PirepComment.findAll({
        where: { pirepid: pirepId },
        order: [["id", "ASC"]],
        transaction,
      });
      const firstComment = comments[0];
      if (firstComment && Number(firstComment.userid) === Number(auth.user.id)) {
        if (trimmedNotes) {
          await firstComment.update({ content: trimmedNotes }, { transaction });
        }
      } else if (trimmedNotes) {
        if (comments.length >= MAX_PIREP_COMMENTS) {
          throw Object.assign(
            new Error(`This PIREP has reached the ${MAX_PIREP_COMMENTS}-comment limit.`),
            { status: 409 },
          );
        }
        await models.PirepComment.create(
          {
            pirepid: pirepId,
            userid: auth.user.id,
            content: trimmedNotes,
          },
          { transaction },
        );
      }

      return lockedPirep;
    });

    return NextResponse.json({ pirep });
  } catch (error) {
    const status = typeof error === "object" && error && "status" in error
      ? Number((error as { status?: number }).status)
      : 500;
    if (status === 403 || status === 404 || status === 409) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Failed to update PIREP" },
        { status },
      );
    }
    console.error("[PIREP] Error updating:", error);
    return NextResponse.json(
      { error: "Failed to update PIREP" },
      { status: 500 },
    );
  }
}
