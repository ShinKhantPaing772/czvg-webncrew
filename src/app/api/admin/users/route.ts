import { after, NextResponse } from "next/server";
import { QueryTypes } from "sequelize";
import { models } from "@/lib/models";
import sequelize from "@/lib/database";
import { canAccessCrewCenter } from "@/lib/pilot-status";
import { hasPermission, requirePermission } from "@/lib/server-auth";
import {
  CALLSIGN_PATTERN,
  CallsignPoolExhaustedError,
  findActiveCallsignOwner,
  generateUniqueCallsign,
  REJECTED_PILOT_STATUS,
} from "@/lib/callsign";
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

    if (!id) {
      return NextResponse.json(
        { success: false, message: "Missing pilot id" },
        { status: 400 },
      );
    }

    const updateFields: Record<string, string | number> = {};
    let nextExamScore: number | null | undefined;
    let nextDiscordInviteUrl: string | null | undefined;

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

    const requestedStatus =
      updateFields.status !== undefined
        ? Number(updateFields.status)
        : undefined;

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

    let providedCallsign: string | undefined;
    if (callsign !== undefined) {
      if (typeof callsign !== "string") {
        return NextResponse.json(
          { success: false, message: "Assigned callsign is required" },
          { status: 400 },
        );
      }
      const trimmedCallsign = callsign.trim();
      if (requestedStatus === REJECTED_PILOT_STATUS) {
        // Rejected accounts release their system callsign regardless of input.
        providedCallsign = "";
      } else if (trimmedCallsign) {
        if (!CALLSIGN_PATTERN.test(trimmedCallsign)) {
          return NextResponse.json(
            {
              success: false,
              message: "Callsign must match China Southern ###VG",
            },
            { status: 400 },
          );
        }
        providedCallsign = trimmedCallsign;
      } else if (requestedStatus !== undefined) {
        return NextResponse.json(
          { success: false, message: "Assigned callsign is required" },
          { status: 400 },
        );
      } else {
        // Defer empty-callsign validation until the pilot's current status is known.
        providedCallsign = "";
      }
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
      Object.keys(applicationUpdates).length === 0 &&
      providedCallsign === undefined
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
    const effectiveStatus =
      requestedStatus !== undefined ? requestedStatus : previousStatus;
    const currentCallsign = String(pilot.get("callsign") || "").trim();

    if (effectiveStatus === REJECTED_PILOT_STATUS) {
      if (currentCallsign !== "" || providedCallsign !== undefined) {
        updateFields.callsign = "";
      }
    } else if (providedCallsign !== undefined) {
      if (!providedCallsign) {
        return NextResponse.json(
          { success: false, message: "Assigned callsign is required" },
          { status: 400 },
        );
      }
      const existingPilot = await findActiveCallsignOwner(
        models.Pilot,
        providedCallsign,
        id,
      );
      if (existingPilot) {
        return NextResponse.json(
          {
            success: false,
            message: "Callsign is already assigned to another user",
          },
          { status: 409 },
        );
      }
      updateFields.callsign = providedCallsign;
    } else if (previousStatus === REJECTED_PILOT_STATUS) {
      // Restoring a rejected pilot: ensure they have an unoccupied callsign.
      const currentOccupied = currentCallsign
        ? Boolean(
            await findActiveCallsignOwner(models.Pilot, currentCallsign, id),
          )
        : false;
      if (
        !currentCallsign ||
        !CALLSIGN_PATTERN.test(currentCallsign) ||
        currentOccupied
      ) {
        try {
          updateFields.callsign = await generateUniqueCallsign(models.Pilot);
        } catch (error) {
          if (error instanceof CallsignPoolExhaustedError) {
            return NextResponse.json(
              {
                success: false,
                message:
                  "All system callsigns are currently assigned. Assign a free callsign manually.",
              },
              { status: 503 },
            );
          }
          throw error;
        }
      }
    }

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

export async function DELETE(request: Request) {
  try {
    const auth = await requirePermission(request, "users");
    if (!auth.ok) return auth.response;

    const url = new URL(request.url);
    let rawId: unknown = url.searchParams.get("id");
    if (!rawId) {
      try {
        const body = await request.json();
        rawId = body?.id;
      } catch {
        rawId = null;
      }
    }

    const pilotId = Number(rawId);
    if (!Number.isInteger(pilotId) || pilotId <= 0) {
      return NextResponse.json(
        { success: false, message: "Missing or invalid pilot id" },
        { status: 400 },
      );
    }

    if (Number(auth.user.id) === pilotId) {
      return NextResponse.json(
        { success: false, message: "You cannot delete your own account" },
        { status: 400 },
      );
    }

    const pilot = await models.Pilot.findByPk(pilotId);
    if (!pilot) {
      return NextResponse.json(
        { success: false, message: "Pilot not found" },
        { status: 404 },
      );
    }

    if (Number(pilot.get("status")) !== REJECTED_PILOT_STATUS) {
      return NextResponse.json(
        {
          success: false,
          message: "Only rejected accounts can be deleted",
        },
        { status: 400 },
      );
    }

    const pilotEmail = String(pilot.get("email") || "").trim().toLowerCase();

    const result = await sequelize.transaction(async (transaction) => {
      const counts = await sequelize.query<{
        pirep_count: string | number;
        comment_count: string | number;
        captain_flight_count: string | number;
        member_flight_count: string | number;
        connection_count: string | number;
      }>(
        `SELECT
          (SELECT COUNT(*) FROM pireps WHERE pilotid = ?) AS pirep_count,
          (SELECT COUNT(*) FROM pireps_comments WHERE userid = ?) AS comment_count,
          (SELECT COUNT(*) FROM live_flights WHERE captain_id = ?) AS captain_flight_count,
          (SELECT COUNT(*) FROM live_flight_members WHERE pilot_id = ?) AS member_flight_count,
          (SELECT COUNT(*) FROM if_live_connections WHERE connected_by = ?) AS connection_count`,
        {
          replacements: [pilotId, pilotId, pilotId, pilotId, pilotId],
          type: QueryTypes.SELECT,
          transaction,
        },
      );

      const row = counts[0];
      const hasOperationalHistory =
        Number(row?.pirep_count || 0) > 0 ||
        Number(row?.comment_count || 0) > 0 ||
        Number(row?.captain_flight_count || 0) > 0 ||
        Number(row?.member_flight_count || 0) > 0 ||
        Number(row?.connection_count || 0) > 0;

      if (hasOperationalHistory) {
        if (String(pilot.get("callsign") || "").trim() !== "") {
          await pilot.update({ callsign: "" }, { transaction });
        }
        return { blocked: true as const };
      }

      // Clear nullable audit references so foreign keys do not block deletion.
      await sequelize.query(
        `UPDATE live_aircraft SET location_updated_by = NULL WHERE location_updated_by = ?`,
        { replacements: [pilotId], type: QueryTypes.UPDATE, transaction },
      );
      await sequelize.query(
        `UPDATE live_flights SET reviewed_by = NULL WHERE reviewed_by = ?`,
        { replacements: [pilotId], type: QueryTypes.UPDATE, transaction },
      );
      await sequelize.query(
        `UPDATE live_flight_members SET reviewed_by = NULL WHERE reviewed_by = ?`,
        { replacements: [pilotId], type: QueryTypes.UPDATE, transaction },
      );
      await sequelize.query(
        `UPDATE live_schedule_events SET actor_id = NULL WHERE actor_id = ?`,
        { replacements: [pilotId], type: QueryTypes.UPDATE, transaction },
      );

      // Remove non-operational rows referencing this rejected applicant.
      await sequelize.query(`DELETE FROM applications WHERE pilotid = ?`, {
        replacements: [pilotId],
        type: QueryTypes.DELETE,
        transaction,
      });
      await sequelize.query(`DELETE FROM notifications WHERE pilotid = ?`, {
        replacements: [pilotId],
        type: QueryTypes.DELETE,
        transaction,
      });
      await sequelize.query(`DELETE FROM permissions WHERE userid = ?`, {
        replacements: [pilotId],
        type: QueryTypes.DELETE,
        transaction,
      });
      await sequelize.query(`DELETE FROM awards_granted WHERE pilotid = ?`, {
        replacements: [pilotId],
        type: QueryTypes.DELETE,
        transaction,
      });
      await sequelize.query(`DELETE FROM tokens WHERE "pilotId" = ?`, {
        replacements: [pilotId],
        type: QueryTypes.DELETE,
        transaction,
      });

      if (pilotEmail) {
        await sequelize.query(
          `DELETE FROM otps
           WHERE lower(email) = ?
             AND NOT EXISTS (
               SELECT 1 FROM pilots WHERE id <> ? AND lower(email) = ?
             )`,
          {
            replacements: [pilotEmail, pilotId, pilotEmail],
            type: QueryTypes.DELETE,
            transaction,
          },
        );
      }

      await pilot.destroy({ transaction });
      return { blocked: false as const };
    });

    if (result.blocked) {
      return NextResponse.json(
        {
          success: false,
          message:
            "This rejected account has flight or scheduling history and cannot be deleted. Its callsign has been released.",
        },
        { status: 409 },
      );
    }

    return NextResponse.json({
      success: true,
      message: "Rejected user deleted successfully",
      deletedId: pilotId,
    });
  } catch (error) {
    console.error("Error deleting pilot", error);
    return NextResponse.json(
      { success: false, message: "Failed to delete user" },
      { status: 500 },
    );
  }
}
