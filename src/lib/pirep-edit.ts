import { models } from "@/lib/models";
import { formatFlightTime } from "@/lib/utils/time";

export const PENDING_PIREP_STATUS = 0;

type PirepCommentLike = {
  userid?: number;
  content?: string;
};

export function originalPirepNotes(
  comments: PirepCommentLike[] | undefined,
  pilotId: number,
) {
  const first = comments?.[0];
  if (!first || Number(first.userid) !== Number(pilotId)) return "";
  return typeof first.content === "string" ? first.content : "";
}

export async function originalBlockSeconds(flighttime: number, multi?: string | null) {
  const stored = Math.max(0, Number(flighttime) || 0);
  const name = String(multi ?? "").trim();
  if (!name || name.toLowerCase() === "none") return stored;

  const multiplier = await models.Multiplier.findOne({ where: { name } });
  const factor = Number(multiplier?.multiplier);
  if (!multiplier || !Number.isFinite(factor) || factor <= 0) return stored;
  return Math.round(stored / factor);
}

export async function pirepEditFields({
  flighttime,
  multi,
  comments,
  pilotId,
}: {
  flighttime: number;
  multi?: string | null;
  comments?: PirepCommentLike[];
  pilotId: number;
}) {
  const name = String(multi ?? "").trim();
  const multiplier =
    name && name.toLowerCase() !== "none"
      ? await models.Multiplier.findOne({ where: { name } })
      : null;

  return {
    originalFlightTime: formatFlightTime(await originalBlockSeconds(flighttime, multi)),
    multiplierCode: multiplier?.code != null ? String(multiplier.code) : "",
    editNotes: originalPirepNotes(comments, pilotId),
  };
}
