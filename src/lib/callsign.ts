import { col, fn, Op, where as sqlWhere } from "sequelize";

export const REJECTED_PILOT_STATUS = 2;
export const CALLSIGN_PATTERN = /^China Southern \d{3}VG$/;

const CALLSIGN_MIN = 100;
const CALLSIGN_MAX = 999;

export class CallsignPoolExhaustedError extends Error {
  constructor() {
    super("No available callsigns remain in the China Southern 100VG-999VG pool");
    this.name = "CallsignPoolExhaustedError";
  }
}

type PilotLookupModel = {
  findOne: (options: Record<string, unknown>) => Promise<unknown>;
};

export function doesPilotStatusOccupyCallsign(status: number) {
  return status !== REJECTED_PILOT_STATUS;
}

/**
 * Finds a non-rejected pilot who currently holds the given callsign
 * (case-insensitive). Rejected accounts do not occupy system callsigns, even if
 * legacy rows in the database still retain an old callsign string.
 */
export async function findActiveCallsignOwner(
  pilotModel: PilotLookupModel,
  callsign: string,
  excludePilotId?: string | number,
) {
  const normalized = callsign.trim().toLowerCase();
  if (!normalized) return null;

  const conditions: unknown[] = [
    sqlWhere(fn("lower", col("callsign")), normalized),
    { status: { [Op.ne]: REJECTED_PILOT_STATUS } },
  ];

  if (excludePilotId !== undefined && excludePilotId !== null) {
    const numericId = Number(excludePilotId);
    conditions.push({
      id: { [Op.ne]: Number.isFinite(numericId) ? numericId : excludePilotId },
    });
  }

  return pilotModel.findOne({
    where: {
      [Op.and]: conditions,
    },
  });
}

/**
 * Generates a random unused callsign in the 100VG-999VG range, ignoring
 * callsigns still sitting on rejected accounts.
 */
export async function generateUniqueCallsign(pilotModel: PilotLookupModel) {
  const numbers: number[] = [];
  for (let n = CALLSIGN_MIN; n <= CALLSIGN_MAX; n += 1) {
    numbers.push(n);
  }

  for (let i = numbers.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [numbers[i], numbers[j]] = [numbers[j], numbers[i]];
  }

  for (const num of numbers) {
    const candidate = `China Southern ${num}VG`;
    const existing = await findActiveCallsignOwner(pilotModel, candidate);
    if (!existing) {
      return candidate;
    }
  }

  throw new CallsignPoolExhaustedError();
}
