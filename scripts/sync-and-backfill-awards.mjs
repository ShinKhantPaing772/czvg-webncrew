#!/usr/bin/env node

/**
 * CZVG Comprehensive Awards Sync & Retroactive Backfill Script
 *
 * 1. Automatically uploads and synchronizes all 102 badges into the database
 *    (creates missing columns, updates/inserts badge definitions idempotently).
 * 2. Scans all registered pilots and automatically grants newly earned badges
 *    based on historical verified PIREPs and operational milestones.
 *
 * Usage:
 *   node scripts/sync-and-backfill-awards.mjs
 *   or
 *   pnpm sync:awards
 */

import process from "node:process";
import nextEnv from "@next/env";
import pg from "pg";
import { insertAwardGrants } from "./postgres-awards.mjs";
import {
  evaluateCriteria,
  parseCriteria,
  summarizePireps,
} from "../src/lib/awards/rules.mjs";
import { databaseSslOptions } from "../src/lib/database-ssl.mjs";
import {
  AWARD_GRANTED_SUBJECT,
  AWARD_NOTIFICATION_ICON,
  awardGrantedContent,
} from "../src/lib/notification-format.mjs";
import { MASTER_BADGES } from "./build-all-badges.mjs";

const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");

function resolveBadgeImageUrl(pathOrFilename) {
  if (!pathOrFilename) return "";
  const trimmed = String(pathOrFilename).trim();
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) return trimmed;
  const filename = trimmed.replace(/^\/?(public\/)?(badges\/)?/, "");
  const cdnBase =
    process.env.NEXT_PUBLIC_BADGES_CDN_URL ||
    process.env.BADGES_CDN_URL ||
    "https://cdn.jsdelivr.net/gh/ShinKhantPaing772/czvg-webncrew@main/public/badges";
  if (cdnBase.trim().toLowerCase() === "local") {
    return `/badges/${filename}`;
  }
  return `${cdnBase.trim().replace(/\/+$/, "")}/${filename}`;
}

function databaseConfiguration() {
  const port = Number(process.env.DB_PORT || 5432);
  return {
    host: process.env.DB_HOST || "127.0.0.1",
    user: process.env.DB_USER || "crewcenter",
    password: process.env.DB_PASSWORD || "",
    database: process.env.DB_NAME || "crewcenter",
    port,
    ssl: process.env.DB_SSL === "false" ? false : databaseSslOptions(),
  };
}

async function main() {
  console.log("==================================================");
  console.log("🛫 CZVG Awards Database Sync & Auto-Grant Engine");
  console.log("==================================================");

  const dbConfig = databaseConfiguration();
  console.log(`Connecting to database at ${dbConfig.host}:${dbConfig.port} (${dbConfig.database})...`);

  const connection = new pg.Client(dbConfig);
  await connection.connect();

  try {
    // -----------------------------------------------------------------
    // Step 1: Ensure Table Schema
    // -----------------------------------------------------------------
    console.log("\n[Step 1/2] Verifying table schema and columns...");
    let existingColNames = new Set();
    try {
      const { rows: columns } = await connection.query("SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'awards'");
      existingColNames = new Set(
        columns.map((c) =>
          String(
            c.column_name || "",
          ).toLowerCase(),
        ),
      );

      if (!existingColNames.has("name_zh")) {
        await connection
          .query("ALTER TABLE awards ADD COLUMN IF NOT EXISTS name_zh VARCHAR(255) NULL")
          .then(() => existingColNames.add("name_zh"))
          .catch((e) => console.log("ℹ Note on name_zh column:", e.message || e));
      }
      if (!existingColNames.has("description_zh")) {
        await connection
          .query("ALTER TABLE awards ADD COLUMN IF NOT EXISTS description_zh TEXT NULL")
          .then(() => existingColNames.add("description_zh"))
          .catch((e) => console.log("ℹ Note on description_zh column:", e.message || e));
      }
      if (!existingColNames.has("category")) {
        await connection
          .query("ALTER TABLE awards ADD COLUMN IF NOT EXISTS category VARCHAR(50) NOT NULL DEFAULT 'milestone'")
          .then(() => existingColNames.add("category"))
          .catch((e) => console.log("ℹ Note on category column:", e.message || e));
      }
      if (!existingColNames.has("criteria")) {
        await connection
          .query("ALTER TABLE awards ADD COLUMN IF NOT EXISTS criteria JSONB NULL")
          .then(() => existingColNames.add("criteria"))
          .catch((e) => console.log("ℹ Note on criteria column:", e.message || e));
      }
      console.log("✓ Awards schema check completed.");
    } catch (schemaErr) {
      console.log("ℹ Note on column check:", schemaErr.message || schemaErr);
    }

    // -----------------------------------------------------------------
    // Step 2: Sync All 102 Badges into Database
    // -----------------------------------------------------------------
    console.log(`\n[Step 2/3] Uploading and synchronizing ${MASTER_BADGES.length} badge definitions...`);
    const { rows: existingAwards } = await connection.query(`
      SELECT id, name FROM "awards"
    `);

    const existingMap = new Map();
    for (const a of existingAwards) {
      if (a.name) {
        existingMap.set(String(a.name).trim().toLowerCase(), Number(a.id));
      }
    }

    let insertedBadges = 0;
    let updatedBadges = 0;

    for (const badge of MASTER_BADGES) {
      const key = badge.name.trim().toLowerCase();
      const existingId = existingMap.get(key);
      const criteriaStr = JSON.stringify(badge.criteria);
      const cdnImageUrl = resolveBadgeImageUrl(badge.imageurl);

      if (existingId) {
        if (existingColNames.has("name_zh")) {
          await connection.query(
            `
            UPDATE "awards"
            SET "name_zh" = $1,
                "description" = $2,
                "description_zh" = $3,
                "imageurl" = $4,
                "category" = $5,
                "criteria" = $6,
                "featured" = $7
            WHERE "id" = $8
          `,
            [
              badge.nameZh,
              badge.description,
              badge.descriptionZh,
              cdnImageUrl,
              badge.category,
              criteriaStr,
              badge.featured ?? null,
              existingId,
            ],
          );
        } else {
          await connection.query(
            `
            UPDATE "awards"
            SET "description" = $1,
                "imageurl" = $2,
                "featured" = $3
            WHERE "id" = $4
          `,
            [
              badge.description,
              cdnImageUrl,
              badge.featured ?? null,
              existingId,
            ],
          );
        }
        updatedBadges++;
      } else {
        if (existingColNames.has("name_zh")) {
          const { rows: res } = await connection.query(
            `
            INSERT INTO "awards" ("name", "name_zh", "description", "description_zh", "imageurl", "category", "criteria", "featured")
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id
          `,
            [
              badge.name,
              badge.nameZh,
              badge.description,
              badge.descriptionZh,
              cdnImageUrl,
              badge.category,
              criteriaStr,
              badge.featured ?? null,
            ],
          );
          existingMap.set(key, Number(res[0].id));
        } else {
          const { rows: res } = await connection.query(
            `
            INSERT INTO "awards" ("name", "description", "imageurl", "featured")
            VALUES ($1, $2, $3, $4) RETURNING id
          `,
            [
              badge.name,
              badge.description,
              cdnImageUrl,
              badge.featured ?? null,
            ],
          );
          existingMap.set(key, Number(res[0].id));
        }
        insertedBadges++;
      }
    }

    console.log(`✓ Badges synced: ${insertedBadges} added, ${updatedBadges} updated (Total catalog: ${MASTER_BADGES.length}).`);

    // -----------------------------------------------------------------
    // Step 3: Retroactive One-Click Backfill to All Pilots
    // -----------------------------------------------------------------
    console.log("\n[Step 3/3] Running retroactive scan across all pilot records...");

    const { rows: pilots } = await connection.query(`
      SELECT id, callsign, name, joined
      FROM "pilots"
      ORDER BY id ASC
    `);

    const { rows: awards } = await connection.query(`
      SELECT id, name, category, criteria
      FROM "awards"
      ORDER BY id ASC
    `);

    console.log(`Evaluating ${pilots.length} pilots against ${awards.length} active awards...`);

    let affectedPilots = 0;
    let totalNewGrants = 0;
    const now = new Date();

    for (const pilot of pilots) {
      const pilotId = Number(pilot.id);

      // Fetch PIREPs in filing order with aircraft name
      const { rows: pireps } = await connection.query(
        `
        SELECT p.departure, p.arrival, p.flighttime, p.status, a.name AS "aircraftName"
        FROM "pireps" p
        LEFT JOIN "aircraft" a ON p.aircraftid = a.id
        WHERE p.pilotid = $1
        ORDER BY p.id
      `,
        [pilotId],
      );

      const stats = summarizePireps(pireps, pilot.joined);

      // Already granted awards
      const { rows: existingGrants } = await connection.query(
        `SELECT awardid FROM "awards_granted" WHERE pilotid = $1`,
        [pilotId],
      );
      const ownedIds = new Set(existingGrants.map((g) => Number(g.awardid)));

      const grantsToInsert = [];
      const notificationsToInsert = [];
      const newlyAwardedNames = [];

      for (const award of awards) {
        const awardId = Number(award.id);
        if (ownedIds.has(awardId)) continue;

        const criteria = parseCriteria(award.criteria);
        if (!criteria || criteria.type === "manual") continue;

        const { meets } = evaluateCriteria(criteria, stats);
        if (meets) {
          ownedIds.add(awardId);
          grantsToInsert.push([awardId, pilotId, now]);
          // Same language-neutral row as evaluateAndGrantAwards writes.
          notificationsToInsert.push([
            pilotId,
            AWARD_NOTIFICATION_ICON,
            AWARD_GRANTED_SUBJECT,
            awardGrantedContent(awardId),
            now,
          ]);
          newlyAwardedNames.push(award.name);
        }
      }

      if (grantsToInsert.length > 0) {
        const inserted = await insertAwardGrants(connection, grantsToInsert, notificationsToInsert);
        if (inserted) affectedPilots++;
        totalNewGrants += inserted;

        console.log(
          `  🎖️ [${pilot.callsign} - ${pilot.name}] Granted ${inserted} new badges:`,
          newlyAwardedNames.join(", "),
        );
      }
    }

    console.log("\n==================================================");
    console.log("🎉 Awards Sync & Retroactive Backfill Complete!");
    console.log("==================================================");
    console.log(`Badges Catalog Total: ${MASTER_BADGES.length}`);
    console.log(`Badges Added/Updated: ${insertedBadges} added / ${updatedBadges} updated`);
    console.log(`Total Pilots Checked: ${pilots.length}`);
    console.log(`Pilots Newly Awarded: ${affectedPilots}`);
    console.log(`Total Grants Awarded: ${totalNewGrants}`);
    console.log("==================================================");
  } finally {
    await connection.end();
  }
}

main().catch((err) => {
  console.error("\n❌ Fatal error during sync & backfill:", err);
  process.exit(1);
});
