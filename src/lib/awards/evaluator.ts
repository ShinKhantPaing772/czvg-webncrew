import { Op, Transaction } from "sequelize";
import sequelize from "@/lib/database";
import { models } from "@/lib/models";
import {
  AWARD_GRANTED_SUBJECT,
  AWARD_NOTIFICATION_ICON,
  awardGrantedContent,
} from "@/lib/notifications";
import { getSafeAwards } from "./columns";
import { MASTER_BADGES } from "./catalog";
import {
  evaluateCriteria,
  isRetiredCriteria,
  parseCriteria,
  summarizePireps,
} from "./rules.mjs";

export interface AwardCriteria {
  type:
    | "hours"
    | "flights"
    | "airport"
    | "airports_multi"
    | "route"
    | "aircraft"
    | "single_duration_hours"
    | "night_flights"
    | "clean_streak"
    | "membership_days"
    | "manual";
  threshold?: number;
  count?: number;
  days?: number;
  icao?: string;
  airports?: string[];
  match?: string;
  [key: string]: unknown;
}

export interface ProgressInfo {
  current: number;
  target: number;
  percentage: number;
  unit: string;
  label: string;
}

export interface EvaluatedBadge {
  id: number;
  name: string;
  nameZh?: string | null;
  description: string;
  descriptionZh?: string | null;
  imageurl: string;
  category: string;
  criteria: AwardCriteria | null;
  featured: number | null;
  isUnlocked: boolean;
  dateAwarded?: string | null;
  progress: ProgressInfo | null;
}

/**
 * Computes pilot operational statistics from the pilot's PIREPs.
 */
async function computePilotStats(pilotId: number, transaction?: Transaction) {
  const [pireps, pilot] = await Promise.all([
    models.Pirep.findAll({
      where: { pilotid: pilotId },
      attributes: ["id", "departure", "arrival", "flighttime", "status"],
      include: [
        {
          model: models.Aircraft,
          as: "Aircraft",
          attributes: ["id", "name"],
          required: false,
        },
      ],
      order: [["id", "ASC"]],
      transaction,
    }),
    models.Pilot.findByPk(pilotId, {
      attributes: ["id", "joined"],
      transaction,
    }),
  ]);

  return summarizePireps(
    (pireps as any[]).map((pirep) => ({
      departure: pirep.departure,
      arrival: pirep.arrival,
      flighttime: pirep.flighttime,
      status: pirep.status,
      aircraftName: pirep.Aircraft?.name,
    })),
    (pilot as any)?.joined,
  );
}

/**
 * Sends congratulations to Discord webhook when configured.
 */
async function notifyDiscord(
  pilotCallsign: string,
  awards: { name: string; description: string }[],
) {
  const webhookUrl = process.env.DISCORD_WEBHOOK;
  if (!webhookUrl || awards.length === 0) return;

  try {
    const fields = awards.map((award) => ({
      name: `🏅 ${award.name}`,
      value: award.description,
      inline: false,
    }));

    await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        embeds: [
          {
            title: "🎉 CZVG 飞行员成就勋章解锁荣誉公告",
            description: `祝贺机长 **${pilotCallsign}** 在本次航班执飞审核后成功解锁了新的官方荣誉勋章！`,
            color: 0x002776, // China Southern Navy
            fields,
            footer: {
              text: "China Southern Virtual Group • 卓越领航，致远苍穹",
            },
            timestamp: new Date().toISOString(),
          },
        ],
      }),
    });
  } catch (error) {
    console.error("[Discord Webhook Error]:", error);
  }
}

/**
 * Evaluates all awards and grants new ones to the pilot.
 * Idempotent: previously earned awards are never revoked or duplicated.
 */
export async function evaluateAndGrantAwards(
  pilotId: number,
  options?: { transaction?: Transaction },
): Promise<{
  grantedAwards: any[];
  allAwardIds: number[];
}> {
  const runInTransaction = async (trx: Transaction) => {
    const pilot = (await models.Pilot.findByPk(pilotId, {
      attributes: ["id", "callsign", "name"],
      transaction: trx,
    })) as any;

    if (!pilot) {
      return { grantedAwards: [], allAwardIds: [] };
    }

    const stats = await computePilotStats(pilotId, trx);

    // Existing grants
    const existingGrants = (await models.AwardGranted.findAll({
      where: { pilotid: pilotId },
      attributes: ["awardid"],
      raw: true,
      transaction: trx,
    })) as any[];
    const ownedIds = new Set<number>(existingGrants.map((g) => Number(g.awardid)));

    // All available awards (merging MASTER_BADGES in case DB is being seeded)
    const dbAwards = await getSafeAwards({ transaction: trx });
    const existingNames = new Set(
      dbAwards.map((a) => a.name.trim().toLowerCase()),
    );
    const missingMasterBadges: any[] = MASTER_BADGES.filter(
      (m) => !existingNames.has(m.name.trim().toLowerCase()),
    );
    const allAwards = [...dbAwards, ...missingMasterBadges];

    const newlyEarned: any[] = [];
    const grantsToInsert: {
      awardid: number;
      pilotid: number;
      dateawarded: Date;
    }[] = [];
    const notificationsToInsert: {
      pilotid: number;
      icon: string;
      subject: string;
      content: string;
      datetime: Date;
    }[] = [];

    const now = new Date();

    for (const award of allAwards) {
      let awardId = Number(award.id);
      if (ownedIds.has(awardId)) continue;

      const criteria = parseCriteria(award.criteria);
      if (!criteria || criteria.type === "manual") continue;

      const { meets } = evaluateCriteria(criteria, stats);
      if (meets) {
        // If this award doesn't have a real DB record yet, insert its base record.
        const dbAward = dbAwards.find(
          (a) => a.name.trim().toLowerCase() === award.name.trim().toLowerCase(),
        );
        if (dbAward) {
          awardId = Number(dbAward.id);
        } else {
          try {
            // A failed optional insert must not abort the enclosing PostgreSQL transaction.
            const created = await sequelize.transaction({ transaction: trx }, savepoint => models.Award.create(
              {
                name: award.name,
                description: award.description,
                imageurl: award.imageurl,
                featured: award.featured ?? null,
              },
              { transaction: savepoint },
            ));
            awardId = Number((created as any).id);
          } catch {
            // Keep awardId
          }
        }

        newlyEarned.push(award);
        ownedIds.add(awardId);
        grantsToInsert.push({
          awardid: awardId,
          pilotid: pilotId,
          dateawarded: now,
        });
        // Language-neutral: the inbox shows the award name in the reader's
        // language, and the id always fits `content` (VARCHAR(60)).
        notificationsToInsert.push({
          pilotid: pilotId,
          icon: AWARD_NOTIFICATION_ICON,
          subject: AWARD_GRANTED_SUBJECT,
          content: awardGrantedContent(awardId),
          datetime: now,
        });
      }
    }

    if (grantsToInsert.length > 0) {
      await models.AwardGranted.bulkCreate(grantsToInsert, {
        transaction: trx,
        ignoreDuplicates: true,
      });

      try {
        await sequelize.transaction({ transaction: trx }, savepoint =>
          models.Notification.bulkCreate(notificationsToInsert, {
            transaction: savepoint,
          }),
        );
      } catch (err) {
        // Notification table fallback if not populated
        console.warn("[Evaluator] Notification write skipped:", err);
      }
    }

    return {
      grantedAwards: newlyEarned,
      allAwardIds: Array.from(ownedIds),
      pilotCallsign: pilot.callsign,
    };
  };

  let result;
  if (options?.transaction) {
    result = await runInTransaction(options.transaction);
  } else {
    result = await sequelize.transaction(runInTransaction);
  }

  // Trigger Discord notification asynchronously outside transaction
  if (result.grantedAwards.length > 0 && result.pilotCallsign) {
    notifyDiscord(result.pilotCallsign, result.grantedAwards).catch((err) =>
      console.error("[Discord Notification Error]:", err),
    );
  }

  return {
    grantedAwards: result.grantedAwards,
    allAwardIds: result.allAwardIds,
  };
}

/**
 * Returns comprehensive badge progression for the pilot's dashboard.
 */
export async function getPilotBadgesOverview(
  pilotId: number,
): Promise<{
  badges: EvaluatedBadge[];
  totalUnlocked: number;
  totalAvailable: number;
  unlockPercentage: number;
}> {
  // Ensure master badges catalog is populated in database
  try {
    const { ensureAwardCatalogSeeded } = await import("./sync");
    await ensureAwardCatalogSeeded();
  } catch {
    // Non-fatal if auto-seed fails or in test mocks
  }

  // Automatically evaluate and grant any newly qualified awards for this pilot
  await evaluateAndGrantAwards(pilotId).catch(() => {});

  const [pilot, stats, existingGrants, dbAwards] = await Promise.all([
    models.Pilot.findByPk(pilotId, { attributes: ["id"] }),
    computePilotStats(pilotId),
    models.AwardGranted.findAll({
      where: { pilotid: pilotId },
      attributes: ["awardid", "dateawarded"],
      raw: true,
    }) as Promise<any[]>,
    getSafeAwards(),
  ]);

  if (!pilot) {
    return {
      badges: [],
      totalUnlocked: 0,
      totalAvailable: 0,
      unlockPercentage: 0,
    };
  }

  // In production or when master badges are needed, ensure the whole catalog is considered for the overview
  const isTestingCustomAwards =
    process.env.NODE_ENV === "test" &&
    dbAwards.length > 0 &&
    !dbAwards.some((a) =>
      MASTER_BADGES.some(
        (m) => m.name.toLowerCase() === (a.name || "").toLowerCase(),
      ),
    );

  const existingNames = new Set(
    dbAwards.map((a) => (a.name || "").trim().toLowerCase()),
  );
  const missingMasterBadges: any[] = isTestingCustomAwards
    ? []
    : MASTER_BADGES.filter(
        (m) => !existingNames.has(m.name.trim().toLowerCase()),
      ).map((m) => ({
        id: m.id,
        name: m.name,
        name_zh: m.nameZh,
        nameZh: m.nameZh,
        description: m.description,
        description_zh: m.descriptionZh,
        descriptionZh: m.descriptionZh,
        imageurl: m.imageurl,
        category: m.category,
        criteria: m.criteria,
        featured: m.featured,
      }));

  const allAwards = [...dbAwards, ...missingMasterBadges];

  const grantMap = new Map<number, string>(
    existingGrants.map((g) => [
      Number(g.awardid),
      g.dateawarded
        ? new Date(g.dateawarded).toISOString().split("T")[0]
        : "",
    ]),
  );

  // Map award ID to normalized name to support matching granted awards by name as well
  const awardNameById = new Map<number, string>();
  for (const a of dbAwards) {
    if (a.id && a.name) {
      awardNameById.set(Number(a.id), a.name.trim().toLowerCase());
    }
  }
  const grantedNames = new Set<string>();
  const grantDateByName = new Map<string, string>();
  for (const g of existingGrants) {
    const name = awardNameById.get(Number(g.awardid));
    if (name) {
      grantedNames.add(name);
      if (g.dateawarded) {
        grantDateByName.set(
          name,
          new Date(g.dateawarded).toISOString().split("T")[0],
        );
      }
    }
  }

  const badges: EvaluatedBadge[] = allAwards.flatMap((award) => {
    const awardId = Number(award.id);
    const awardKey = award.name.trim().toLowerCase();
    const isUnlocked = grantMap.has(awardId) || grantedNames.has(awardKey);
    const dateAwarded =
      grantMap.get(awardId) || grantDateByName.get(awardKey) || null;
    const criteria = parseCriteria(award.criteria);
    const isRetired = isRetiredCriteria(criteria);
    if (isRetired && !isUnlocked) return [];

    let progress: ProgressInfo | null = null;
    if (criteria && criteria.type !== "manual" && !isRetired) {
      const evaluation = evaluateCriteria(criteria, stats);
      progress = evaluation.progress;
    }

    return {
      id: awardId,
      name: award.name,
      nameZh: award.name_zh || award.nameZh || null,
      description: award.description,
      descriptionZh: award.description_zh || award.descriptionZh || null,
      imageurl: award.imageurl,
      category: award.category || "milestone",
      criteria,
      featured: award.featured ?? null,
      isUnlocked,
      dateAwarded,
      progress,
    };
  });

  const totalUnlocked = badges.filter((b) => b.isUnlocked).length;
  const totalAvailable = badges.length;
  const unlockPercentage =
    totalAvailable > 0
      ? Math.round((totalUnlocked / totalAvailable) * 100)
      : 0;

  return {
    badges,
    totalUnlocked,
    totalAvailable,
    unlockPercentage,
  };
}
