import { after, NextResponse } from "next/server";
import { col, fn, QueryTypes, where as sqlWhere } from "sequelize";
import { models } from "@/lib/models";
import sequelize from "@/lib/database";
import { canAccessCrewCenter } from "@/lib/pilot-status";
import { hasPermission, requirePermission } from "@/lib/server-auth";
import {
  discordInviteEmail,
  examGradeEmail,
  getApplicantPortalUrl,
  getCrewCenterUrl,
  pilotApprovedEmail,
  sendEmail,
} from "@/lib/email";

// Mark this route as dynamic to prevent static optimization
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_TRANSFER_SECONDS = 100_000 * 3600; // 100,000 hours
const MAX_TRANSFER_FLIGHTS = 100_000;

function normalizeNullableNumber(value: unknown) {
  if (value === null || value === undefined || value === "") return null;

  const numberValue =
    typeof value === "number" ? value : Number(String(value).trim());

  return Number.isFinite(numberValue) ? numberValue : null;
}

function normalizeNullableString(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export async function GET(request: Request) {
  try {
    const auth = await requirePermission(request, "users");
    if (!auth.ok) return auth.response;

    const users = await sequelize.query<Record<string, unknown> & { examScore: number | string | null }>(`
      SELECT
        p."id",
        p."name",
        p."callsign",
        p."ifc",
        p."ifuserid",
        p."email",
        p."joined",
        p."status",
        p."notes",
        p."transhours",
        p."transflights",
        a."exam_status" AS "examStatus",
        a."exam_score" AS "examScore",
        a."exam_completed_at" AS "examCompletedAt",
        a."exam_result_received_at" AS "examResultReceivedAt",
        a."flight_replay_url" AS "flightReplayUrl",
        a."flight_replay_submitted_at" AS "flightReplaySubmittedAt",
        a."discord_invite_url" AS "discordInviteUrl",
        a."discord_invite_sent_at" AS "discordInviteSentAt",
        a."if_grade" AS "ifGrade",
        a."if_violations" AS "ifViolations",
        a."if_metrics_updated_at" AS "ifMetricsUpdatedAt",
        (
          SELECT MAX("date")
          FROM "pireps"
          WHERE "pilotid" = p."id" AND "status" = 1
        ) AS "lastActivity"
      FROM "pilots" p
      LEFT JOIN "applications" a ON a."pilotid" = p."id"
    `, { type: QueryTypes.SELECT });

    return NextResponse.json(users.map((user) => ({
      ...user,
      examScore: user.examScore === null ? null : Number(user.examScore),
    })));
  } catch (error) {
    console.error("Error fetching admin users", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

export async function PUT(request: Request) {
  try {
    const auth = await requirePermission(request, "users");
    if (!auth.ok) return auth.response;

    const body = await request.json();
    const {
      id,
      name,
      email,
      callsign,
      status,
      notes,
      transhours,
      transflights,
      application,
    } = body;
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const callsignPattern = /^China Southern \d{3}VG$/;

    if (!id) {
      return NextResponse.json(
        { success: false, message: "Missing pilot id" },
        { status: 400 },
      );
    }

    const updateFields: Record<string, string | number> = {};
    let nextExamScore: number | null | undefined;
    let nextDiscordInviteUrl: string | null | undefined;

    if (name !== undefined) {
      if (typeof name !== "string" || !name.trim()) {
        return NextResponse.json(
          { success: false, message: "Name is required" },
          { status: 400 },
        );
      }
      updateFields.name = name.trim();
    }

    if (email !== undefined) {
      if (typeof email !== "string" || !email.trim()) {
        return NextResponse.json(
          { success: false, message: "Email is required" },
          { status: 400 },
        );
      }
      const nextEmail = email.trim().toLowerCase();
      if (!emailPattern.test(nextEmail)) {
        return NextResponse.json(
          { success: false, message: "Enter a valid email address" },
          { status: 400 },
        );
      }
      updateFields.email = nextEmail;
    }

    if (callsign !== undefined) {
      if (typeof callsign !== "string" || !callsign.trim()) {
        return NextResponse.json(
          { success: false, message: "Assigned callsign is required" },
          { status: 400 },
        );
      }
      const nextCallsign = callsign.trim();
      if (!callsignPattern.test(nextCallsign)) {
        return NextResponse.json(
          {
            success: false,
            message: "Callsign must match China Southern ###VG",
          },
          { status: 400 },
        );
      }
      const existingPilot = await models.Pilot.findOne({
        where: sqlWhere(fn("lower", col("callsign")), nextCallsign.toLowerCase()),
      });
      if (existingPilot && String(existingPilot.get("id")) !== String(id)) {
        return NextResponse.json(
          {
            success: false,
            message: "Callsign is already assigned to another user",
          },
          { status: 409 },
        );
      }
      updateFields.callsign = nextCallsign;
    }

    if (status !== undefined) {
      const nextStatus = Number(status);
      if (!Number.isInteger(nextStatus) || nextStatus < 0 || nextStatus > 3) {
        return NextResponse.json(
          { success: false, message: "Invalid status" },
          { status: 400 },
        );
      }
      updateFields.status = nextStatus;
    }

    if (notes !== undefined) {
      updateFields.notes = typeof notes === "string" ? notes : "";
    }

    // Flight time (in seconds, despite the column name) and flights carried
    // over from a pilot's previous VA. Transfer time counts toward rank,
    // aircraft unlocks and multiplier access.
    const transferFields = [
      ["transhours", transhours, "Transfer flight time (seconds)", MAX_TRANSFER_SECONDS],
      ["transflights", transflights, "Transfer flights", MAX_TRANSFER_FLIGHTS],
    ] as const;
    for (const [field, value, label, max] of transferFields) {
      if (value === undefined) continue;
      const amount = Number(value);
      if (!Number.isInteger(amount) || amount < 0 || amount > max) {
        return NextResponse.json(
          {
            success: false,
            message: `${label} must be a whole number from 0 to ${max}`,
          },
          { status: 400 },
        );
      }
      updateFields[field] = amount;
    }

    const applicationUpdates: Record<string, string | number | Date | null> =
      {};

    if (application !== undefined) {
      if (!application || typeof application !== "object") {
        return NextResponse.json(
          { success: false, message: "Invalid application payload" },
          { status: 400 },
        );
      }

      if ("examScore" in application) {
        const rawScore = application.examScore;
        if (rawScore === "" || rawScore === null || rawScore === undefined) {
          applicationUpdates.exam_score = null;
          nextExamScore = null;
        } else {
          const nextScore = Number(rawScore);
          if (
            !Number.isFinite(nextScore) ||
            nextScore < 0 ||
            nextScore > 100
          ) {
            return NextResponse.json(
              { success: false, message: "Exam score must be between 0 and 100" },
              { status: 400 },
            );
          }
          nextExamScore = Number(nextScore.toFixed(2));
          applicationUpdates.exam_score = nextExamScore;
          applicationUpdates.exam_status = 2;
          applicationUpdates.exam_result_received_at = new Date();
        }
      }

      if ("discordInviteUrl" in application) {
        const inviteUrl =
          typeof application.discordInviteUrl === "string"
            ? application.discordInviteUrl.trim()
            : "";

        applicationUpdates.discord_invite_url = inviteUrl || null;
        applicationUpdates.discord_invite_sent_at = inviteUrl ? new Date() : null;
        nextDiscordInviteUrl = inviteUrl || null;
      }
    }

    if (
      Object.keys(updateFields).length === 0 &&
      Object.keys(applicationUpdates).length === 0
    ) {
      return NextResponse.json(
        { success: false, message: "No fields to update" },
        { status: 400 },
      );
    }

    const pilot = await models.Pilot.findByPk(id);
    if (!pilot) {
      return NextResponse.json(
        { success: false, message: "Pilot not found" },
        { status: 404 },
      );
    }

    // The email decides who can reset the password, and the status who can sign
    // in to the crew area, so neither may be used against someone with
    // permissions the editor lacks. Reactivating them, or deciding on an
    // application (status 0), is fine.
    const currentStatus = Number(pilot.get("status"));
    const changesEmail =
      updateFields.email !== undefined &&
      updateFields.email !== String(pilot.get("email")).toLowerCase();
    const shutsOut =
      currentStatus !== 0 &&
      updateFields.status !== undefined &&
      updateFields.status !== currentStatus &&
      !canAccessCrewCenter(Number(updateFields.status));
    if (changesEmail || shutsOut) {
      const held = await models.Permission.findAll({
        where: { userid: Number(pilot.get("id")) },
        attributes: ["name"],
      });
      if (held.some(({ name }) => !hasPermission(auth.user, name))) {
        return NextResponse.json(
          {
            success: false,
            message:
              "This person has permissions you don't have, so only a Super Admin can change their email or deactivate them",
          },
          { status: 403 },
        );
      }
    }

    const previousStatus = Number(pilot.get("status"));

    await pilot.update(updateFields);

    if (
      status !== undefined &&
      Number(status) === 1 &&
      previousStatus !== 1
    ) {
      // `after` keeps the serverless function alive until the email is sent.
      after(() =>
        sendEmail({
          to: {
            email: String(pilot.get("email")),
            name: String(pilot.get("name") || "Pilot"),
          },
          subject: "Your CZVG application has been approved",
          htmlContent: pilotApprovedEmail({
            name: String(pilot.get("name") || "Pilot"),
            callsign: String(pilot.get("callsign") || ""),
            crewCenterUrl: getCrewCenterUrl(),
          }),
        }).catch((error) => {
          console.error("[Admin Users] Failed to send approval email:", error);
        }),
      );
    }

    if (Object.keys(applicationUpdates).length > 0) {
      const [applicationRecord] = await models.Application.findOrCreate({
        where: { pilotid: Number(id) },
        defaults: {
          pilotid: Number(id),
          exam_status: 0,
        },
      });
      const previousExamScore = normalizeNullableNumber(
        applicationRecord.get("exam_score"),
      );
      const previousDiscordInviteUrl = normalizeNullableString(
        applicationRecord.get("discord_invite_url"),
      );

      await applicationRecord.update(applicationUpdates);

      const portalUrl = getApplicantPortalUrl();

      if (
        nextExamScore !== undefined &&
        nextExamScore !== null &&
        previousExamScore !== nextExamScore
      ) {
        const score = nextExamScore;
        after(() =>
          sendEmail({
            to: {
              email: String(pilot.get("email")),
              name: String(pilot.get("name") || "Pilot"),
            },
            subject:
              previousExamScore === null
                ? "Your CZVG entrance examination grade is available"
                : "Your CZVG entrance examination grade has been updated",
            htmlContent: examGradeEmail({
              name: String(pilot.get("name") || "Pilot"),
              score,
              requiresReplay: score < 80,
              portalUrl,
              isUpdate: previousExamScore !== null,
            }),
          }).catch((error) => {
            console.error("[Admin Users] Failed to send grade email:", error);
          }),
        );
      }

      if (
        nextDiscordInviteUrl !== undefined &&
        nextDiscordInviteUrl &&
        previousDiscordInviteUrl !== nextDiscordInviteUrl
      ) {
        const inviteUrl = nextDiscordInviteUrl;
        after(() =>
          sendEmail({
            to: {
              email: String(pilot.get("email")),
              name: String(pilot.get("name") || "Pilot"),
            },
            subject: "Your CZVG Discord invite is available",
            htmlContent: discordInviteEmail({
              name: String(pilot.get("name") || "Pilot"),
              inviteUrl,
              portalUrl,
            }),
          }).catch((error) => {
            console.error(
              "[Admin Users] Failed to send Discord invite email:",
              error,
            );
          }),
        );
      }
    }

    return NextResponse.json({
      success: true,
      message: "Pilot Updated Successfully",
      user: pilot,
    });
  } catch (error) {
    console.error("Error updating pilot", error);
    return NextResponse.json({
      success: false,
      message: "Pilot Update Failed",
    });
  }
}
