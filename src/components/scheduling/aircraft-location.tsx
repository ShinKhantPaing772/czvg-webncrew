"use client";

import { ExternalLink, Loader2, MapPin } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { AircraftPositionView } from "./use-if-positions";
import { formatUtc } from "./utils";

export function AircraftLocation({ row, loading, error, expired, confirmedAirport }: {
  row?: AircraftPositionView;
  loading: boolean;
  error?: string;
  expired: boolean;
  confirmedAirport?: string | null;
}) {
  const { t } = useI18n();
  const stateLabels: Record<number, string> = {
    0: t("Unknown state", "状态未知"),
    1: t("On the ground", "地面停场"),
    2: t("In flight", "空中执飞"),
    3: t("Cancelled", "已取消"),
    4: t("Stopped", "已停止"),
    5: t("Maintenance", "维护中"),
  };
  const position = row?.position;
  const nearby = row?.nearbyAirport;

  if (!loading && !position && !error && !row?.error) {
    return (
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <MapPin className="h-3.5 w-3.5 shrink-0" />
        <span>{t("Use Refresh IF locations to check live position.", "点击「刷新 IF 位置」查看实时坐标")}</span>
      </p>
    );
  }

  return <section aria-label="IF aircraft location" className="space-y-1.5 rounded-md border bg-muted/20 p-2.5 text-xs">
    <p className="flex items-center gap-1.5 font-medium"><MapPin className="h-3.5 w-3.5 text-muted-foreground" />{t("Last IF position", "最新 IF 位置")}</p>
    {loading && <p role="status" className="flex items-center gap-2 text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" />{t("Refreshing IF location…", "正在刷新 IF 位置…")}</p>}
    {position ? <>
      <p>{stateLabels[position.state] || t("Unknown state", "状态未知")}{position.state !== 1 && position.state !== 2 ? position.isOnGround ? t(" · On the ground", " · 地面") : t(" · Airborne", " · 空中") : ""}</p>
      {nearby && <p className="font-medium">{t("Near", "靠近")} {nearby.icao} <span className="font-normal text-muted-foreground">· {nearby.distanceNm.toFixed(1)} NM ({t("estimate", "估算")})</span></p>}
      <p className="text-muted-foreground">{position.latitude.toFixed(4)}, {position.longitude.toFixed(4)}</p>
      <p className="text-muted-foreground">{t(`Last reported ${formatUtc(position.updatedAt)}`, `最新上报 ${formatUtc(position.updatedAt)}`)}</p>
      <a href={`https://www.openstreetmap.org/?mlat=${position.latitude}&mlon=${position.longitude}#map=13/${position.latitude}/${position.longitude}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium underline underline-offset-4">{t("View position on map", "在地图上查看")}<ExternalLink className="h-3 w-3" /></a>
      {nearby && confirmedAirport && nearby.icao !== confirmedAirport && <p className="text-amber-700 dark:text-amber-400">{t(`Nearby airport differs from ${confirmedAirport}. Confirm before scheduling.`, `附近机场与停场机场 ${confirmedAirport} 不一致，请核实。`)}</p>}
    </> : !loading && <p className="text-muted-foreground">{error || row?.error}</p>}
    {expired && position && <p role="status" className="text-amber-700 dark:text-amber-400">{t("Last refresh is older than 60 seconds. This position may be out of date.", "位置已超过 60 秒，建议刷新。")}</p>}
  </section>;
}
