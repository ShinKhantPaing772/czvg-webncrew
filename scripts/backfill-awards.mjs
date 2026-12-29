#!/usr/bin/env node

/**
 * CLI script to backfill awards for all existing pilots based on historical PIREP records.
 * Run with: node scripts/backfill-awards.mjs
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

const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd(), process.env.NODE_ENV !== "production");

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
  console.log("Starting retroactive award backfill scan...");

  const connection = new pg.Client(databaseConfiguration());
  await connection.connect();

  try {
    try {
      const { rows: columns } = await connection.query("SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'awards'");
      const existingColNames = new Set(
        columns.map((c) => String(c.column_name).toLowerCase()),
      );

      const alters = [];
      if (!existingColNames.has("name_zh")) {
        alters.push("ADD COLUMN IF NOT EXISTS name_zh VARCHAR(255) NULL");
      }
      if (!existingColNames.has("description_zh")) {
        alters.push("ADD COLUMN IF NOT EXISTS description_zh TEXT NULL");
      }
      if (!existingColNames.has("category")) {
        alters.push(
          "ADD COLUMN IF NOT EXISTS category VARCHAR(50) NOT NULL DEFAULT 'milestone'",
        );
      }
      if (!existingColNames.has("criteria")) {
        alters.push("ADD COLUMN IF NOT EXISTS criteria JSONB NULL");
      }

      if (alters.length > 0) {
        await connection.query(`ALTER TABLE "awards" ${alters.join(", ")}`);
        console.log(`✓ Added missing columns: ${alters.join(", ")}`);
      }
    } catch (schemaErr) {
      console.log("ℹ Note on column check:", schemaErr.message || schemaErr);
    }

    const { rows: pilots } = await connection.query(`
      SELECT id, callsign, name, joined
      FROM pilots
      ORDER BY id ASC
    `);

    const { rows: awards } = await connection.query(`
      SELECT id, name, category, criteria
      FROM awards
      ORDER BY id ASC
    `);

    console.log(`Found ${pilots.length} pilots and ${awards.length} awards.`);

    let totalNewGrants = 0;
    let affectedPilots = 0;
    const now = new Date();

    for (const pilot of pilots) {
      const pilotId = Number(pilot.id);

      // 1. Fetch PIREPs in filing order with aircraft name
      const { rows: pireps } = await connection.query(
        `
        SELECT p.departure, p.arrival, p.flighttime, p.status, a.name AS "aircraftName"
        FROM pireps p
        LEFT JOIN aircraft a ON p.aircraftid = a.id
        WHERE p.pilotid = $1
        ORDER BY p.id
      `,
        [pilotId],
      );

      const stats = summarizePireps(pireps, pilot.joined);

      // 2. Fetch already granted awards for this pilot
      const { rows: existingGrants } = await connection.query(
        `SELECT awardid FROM awards_granted WHERE pilotid = $1`,
        [pilotId],
      );
      const ownedIds = new Set(existingGrants.map((g) => Number(g.awardid)));

      const grantsToInsert = [];
      const notificationsToInsert = [];
      const grantedNames = [];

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
          grantedNames.push(award.name);
        }
      }

      if (grantsToInsert.length > 0) {
        const inserted = await insertAwardGrants(connection, grantsToInsert, notificationsToInsert);
        if (inserted) affectedPilots++;
        totalNewGrants += inserted;

        console.log(
          `[Pilot #${pilot.id} - ${pilot.callsign}] Granted ${inserted} new awards:`,
          grantedNames.join(", "),
        );
      }
    }

    console.log("\n==========================================");
    console.log("Backfill Complete!");
    console.log(`Total Pilots Checked: ${pilots.length}`);
    console.log(`Pilots Awarded:       ${affectedPilots}`);
    console.log(`Total Awards Granted: ${totalNewGrants}`);
    console.log("==========================================");
  } finally {
    await connection.end();
  }
}

main().catch((err) => {
  console.error("Fatal error during backfill:", err);
  process.exit(1);
});
