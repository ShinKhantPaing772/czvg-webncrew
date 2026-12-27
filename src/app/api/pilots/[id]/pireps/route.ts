import { NextResponse } from "next/server";
import { cast, col, Op, where as sqlWhere } from "sequelize";
import type { Includeable } from "sequelize";
import { models } from "@/lib/models";
import sequelize from "@/lib/database";
import {
  MAX_PIREP_COMMENTS,
  PirepCommentLimitError,
} from "@/lib/pirep-comments";
import { formatFlightTime } from "@/lib/utils/time";
import { hasPermission, requireCrewAuth } from "@/lib/server-auth";
import { transferTimeSeconds } from "@/lib/pilot-flight-time";
import { pirepEditFields } from "@/lib/pirep-edit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const pirepInclude: Includeable[] = [
  {
    model: models.Aircraft,
    as: "Aircraft",
    attributes: ["id", "name", "liveryname"],
  },
  {
    model: models.PirepComment,
    as: "Comments",
    attributes: ["id", "userid", "content", "dateposted"],
    separate: true,
    order: [["id", "ASC"] as [string, string]],
    include: [
      {
        model: models.Pilot,
        as: "User",
        attributes: ["id", "callsign", "name"],
      },
    ],
  },
];

const pirepAttributes = [
  "id",
  "flightnum",
  "departure",
  "arrival",
  "flighttime",
  "date",
  "aircraftid",
  "fuelused",
  "multi",
  "status",
];

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireCrewAuth(request);
    if (!auth.ok) return auth.response;

    const { id } = await params;
    const pilotId = Number(id);
    if (!Number.isInteger(pilotId) || pilotId <= 0) {
      return NextResponse.json({ error: "Invalid pilot id" }, { status: 400 });
    }

    const canViewPireps =
      String(auth.user.id) === String(pilotId) ||
      hasPermission(auth.user, ["pireps", "users"]);

    if (!canViewPireps) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    if (searchParams.has("pirepId")) {
      const pirepId = Number(searchParams.get("pirepId"));
      if (!Number.isSafeInteger(pirepId) || pirepId <= 0) {
        return NextResponse.json({ error: "Invalid PIREP id" }, { status: 400 });
      }

      const pirep = await models.Pirep.findOne({
        where: { id: pirepId, pilotid: pilotId },
        include: pirepInclude,
        attributes: pirepAttributes,
      });
      if (!pirep) {
        return NextResponse.json({ error: "PIREP not found" }, { status: 404 });
      }

      const serialized = pirep.get() as Record<string, unknown> & {
        flighttime?: number;
        multi?: string;
        pilotid?: number;
        Comments?: Array<{ userid: number; content: string }>;
      };
      const editFields = String(auth.user.id) === String(pilotId)
        ? await pirepEditFields({
            flighttime: Number(serialized.flighttime || 0),
            multi: serialized.multi,
            comments: serialized.Comments,
            pilotId,
          })
        : {};

      return NextResponse.json({
        pirep: {
          ...serialized,
          flighttime: formatFlightTime(pirep.flighttime || 0),
          ...editFields,
        },
      });
    }

    const pageParam = Number(searchParams.get("page") ?? "1");
    const limitParam = Number(searchParams.get("limit") ?? "10");
    const searchQuery = searchParams.get("search")?.trim();
    const page = Number.isInteger(pageParam) && pageParam > 0 ? pageParam : 1;
    const limit =
      Number.isInteger(limitParam) && limitParam > 0 && limitParam <= 100
        ? limitParam
        : 10;
    const offset = (page - 1) * limit;
    const where: Record<string | symbol, unknown> = { pilotid: pilotId };

    if (searchQuery) {
      const normalizedSearch = searchQuery.toLowerCase();
      const statusSearch = [];
      if ("approved".includes(normalizedSearch)) statusSearch.push(1);
      if ("pending".includes(normalizedSearch)) statusSearch.push(0);
      if ("rejected".includes(normalizedSearch)) statusSearch.push(2);

      where[Op.or] = [
        { flightnum: { [Op.iLike]: `%${searchQuery}%` } },
        { departure: { [Op.iLike]: `%${searchQuery}%` } },
        { arrival: { [Op.iLike]: `%${searchQuery}%` } },
        sqlWhere(cast(col("Pirep.date"), "TEXT"), { [Op.iLike]: `%${searchQuery}%` }),
        sqlWhere(cast(col("Pirep.fuelused"), "TEXT"), { [Op.iLike]: `%${searchQuery}%` }),
        { multi: { [Op.iLike]: `%${searchQuery}%` } },
        { "$Aircraft.name$": { [Op.iLike]: `%${searchQuery}%` } },
        { "$Aircraft.liveryname$": { [Op.iLike]: `%${searchQuery}%` } },
        ...(statusSearch.length > 0 ? [{ status: { [Op.in]: statusSearch } }] : []),
      ];
    }

    const count = await models.Pirep.count({
      where,
      include: searchQuery
        ? [
            {
              model: models.Aircraft,
              as: "Aircraft",
              attributes: [],
            },
          ]
        : undefined,
    });

    const pireps = await models.Pirep.findAll({
      where,
      include: pirepInclude,
      attributes: pirepAttributes,
      order: [["date", "DESC"]],
      limit,
      offset,
      subQuery: false,
    });

    // Format flight time for each PIREP (for display)
    const formattedPireps = pireps.map((pirep) => ({
      ...pirep.get(),
      flighttime: formatFlightTime(pirep.flighttime || 0),
    }));

    const [approvedPireps, pilot] = await Promise.all([
      models.Pirep.findAll({
        where: { pilotid: pilotId, status: 1 },
        attributes: ["flighttime"],
      }),
      models.Pilot.findByPk(pilotId, {
        attributes: ["transhours"],
        raw: true,
      }),
    ]);

    // Approved PIREP time plus flight time transferred from another VA
    const totalSeconds =
      approvedPireps.reduce(
        (total, pirep) => total + (pirep.flighttime || 0),
        0,
      ) + transferTimeSeconds(pilot?.transhours);

    // Fetch all ranks
    const ranks = await models.Rank.findAll({
      order: [["timereq", "ASC"]],
    });

    // Determine the pilot's rank based on that total
    let pilotRank = { id: 0, name: "Trainee", timereq: 0 }; // Default rank
    for (const rank of ranks) {
      if (totalSeconds >= rank.timereq) {
        pilotRank = rank.get();
      } else {
        break;
      }
    }

    // Calculate progress toward next rank
    let nextRank = null;
    let progressToNextRank = 100;

    const currentRankIndex = ranks.findIndex(
      (rank) => rank.id === pilotRank.id,
    );
    if (currentRankIndex < ranks.length - 1) {
      nextRank = ranks[currentRankIndex + 1].get();
      const remainingTime = nextRank.timereq - totalSeconds;
      const totalRankTime = nextRank.timereq - pilotRank.timereq;
      progressToNextRank = Math.min(
        100,
        Math.max(0, ((totalRankTime - remainingTime) / totalRankTime) * 100),
      );
    }

    // Return all PIREPs but stats based only on approved ones
    return NextResponse.json({
      pireps: formattedPireps,
      pagination: {
        total: count,
        totalPages: Math.ceil(count / limit),
        currentPage: page,
        limit,
      },
      statistics: {
        totalFlightTime: formatFlightTime(totalSeconds),
        totalPireps: approvedPireps.length,
        rank: pilotRank.name,
        rankId: pilotRank.id,
        nextRank: nextRank ? nextRank.name : null,
        nextRankTimeReq: nextRank ? formatFlightTime(nextRank.timereq) : null,
        progressToNextRank: progressToNextRank.toFixed(2),
      },
    });
  } catch (error) {
    console.error("[PIREPs] Error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireCrewAuth(request);
    if (!auth.ok) return auth.response;

    const { id } = await params;
    const pilotId = Number(id);
    if (!Number.isInteger(pilotId) || pilotId <= 0) {
      return NextResponse.json({ error: "Invalid pilot id" }, { status: 400 });
    }

    if (String(auth.user.id) !== String(pilotId)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const body = await request.json();
    const pirepId = Number(body.pirepId);
    const content =
      typeof body.content === "string" ? body.content.trim() : "";

    if (!Number.isInteger(pirepId) || pirepId <= 0) {
      return NextResponse.json(
        { success: false, error: "Invalid PIREP id" },
        { status: 400 },
      );
    }

    if (!content) {
      return NextResponse.json(
        { success: false, error: "Comment is required" },
        { status: 400 },
      );
    }

    const pirep = await models.Pirep.findOne({
      where: {
        id: pirepId,
        pilotid: pilotId,
      },
      attributes: ["id"],
    });

    if (!pirep) {
      return NextResponse.json(
        { success: false, error: "PIREP not found" },
        { status: 404 },
      );
    }

    const createdComment = await sequelize.transaction(async (transaction) => {
      const lockedPirep = await models.Pirep.findOne({
        where: {
          id: pirepId,
          pilotid: pilotId,
        },
        attributes: ["id"],
        transaction,
        lock: transaction.LOCK.UPDATE,
      });

      if (!lockedPirep) {
        throw new Error("PIREP no longer exists");
      }

      const commentCount = await models.PirepComment.count({
        where: { pirepid: pirepId },
        transaction,
      });

      if (commentCount >= MAX_PIREP_COMMENTS) {
        throw new PirepCommentLimitError();
      }

      return models.PirepComment.create(
        {
          pirepid: pirepId,
          userid: auth.user.id,
          content,
        },
        { transaction },
      );
    });

    const comment = await models.PirepComment.findByPk(createdComment.id, {
      attributes: ["id", "userid", "content", "dateposted"],
      include: [
        {
          model: models.Pilot,
          as: "User",
          attributes: ["id", "callsign", "name"],
        },
      ],
    });

    return NextResponse.json(
      {
        success: true,
        comment: comment?.toJSON() ?? createdComment.toJSON(),
      },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof PirepCommentLimitError) {
      return NextResponse.json(
        { success: false, error: error.message },
        { status: 409 },
      );
    }

    console.error("[PIREPs] Error adding pilot comment:", error);
    return NextResponse.json(
      { success: false, error: "Failed to add comment" },
      { status: 500 },
    );
  }
}
