"use client";

import { FormEvent, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useI18n } from "@/lib/i18n";
import { LiveAircraft, SchedulingData } from "./types";
import { errorMessage } from "./utils";

export function AircraftEditor({ catalog, aircraft, ifAircraft, canLink = false, publishingReady = false, allowUnpublishedIfStarts = false, onClose, onSave }: {
  catalog?: SchedulingData["catalog"];
  aircraft?: LiveAircraft;
  ifAircraft?: { id: string; registration: string };
  canLink?: boolean;
  publishingReady?: boolean;
  allowUnpublishedIfStarts?: boolean;
  onClose: () => void;
  onSave: (input: Record<string, unknown>) => Promise<void>;
}) {
  const { t } = useI18n();
  // IF details remain a temporary reference. The admin authors the local record.
  const [registration, setRegistration] = useState(aircraft?.registration || "");
  const [catalogId, setCatalogId] = useState(String(aircraft?.aircraft_id || ""));
  const [airport, setAirport] = useState((aircraft?.current_airport || "").trim());
  const [active, setActive] = useState(aircraft ? Boolean(aircraft.active) : true);
  const [linkToIf, setLinkToIf] = useState(Boolean(ifAircraft && canLink));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => { if (!canLink) setLinkToIf(false); }, [canLink]);

  async function submit(event: FormEvent) {
    event.preventDefault(); setError("");
    if (!registration.trim() || !Number(catalogId)) { setError("Enter a registration and select an aircraft type."); return; }
    if (airport.trim() && !/^[A-Z0-9]{4}$/.test(airport.trim())) { setError("Enter a four-character ICAO airport code, or leave the airport unknown."); return; }
    if (linkToIf && !canLink) { setError("Aircraft linking is unavailable. Choose local scheduling or refresh the IF connection."); return; }
    setSaving(true);
    try {
      await onSave({
        action: aircraft ? "edit_aircraft" : "add_aircraft",
        ...(aircraft ? { live_aircraft_id: aircraft.id } : {}),
        registration: registration.trim().toUpperCase(), aircraft_id: Number(catalogId),
        current_airport: airport.trim() || null, active,
        ...(ifAircraft && linkToIf ? { if_aircraft_id: ifAircraft.id } : {}),
      });
      onClose();
    } catch (saveError) { setError(errorMessage(saveError)); }
    finally { setSaving(false); }
  }

  return <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose(); }}><DialogContent className="max-h-[90vh] overflow-y-auto"><DialogHeader>
    <DialogTitle>{aircraft ? t("Edit live aircraft", "编辑实时运力飞机") : ifAircraft ? t("Add to local fleet", "加入本地运力机队") : t("Add live aircraft", "新增实时运力飞机")}</DialogTitle>
    <DialogDescription>{aircraft ? t("Retire an aircraft by clearing availability. Location corrections can require later flights to be reviewed.", "取消开放排班即可退役该飞机。修正停场机场后，后续航段可能需要复核。") : ifAircraft ? "Enter your local aircraft registration, select its type and livery, and confirm its airport. IF position and schedule data are shown separately." : "Create a persistent aircraft from the existing aircraft catalog."}</DialogDescription>
  </DialogHeader><form onSubmit={submit} className="space-y-4">
    {error && <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
    {ifAircraft && <p className="rounded-md border bg-muted/20 p-3 text-sm">IF aircraft: <span className="font-medium">{ifAircraft.registration}</span></p>}
    <div className="space-y-2"><Label htmlFor="tail-registration">{t("Registration", "航空器注册号（如 B-308D）")}</Label><Input id="tail-registration" value={registration} onChange={(event) => setRegistration(event.target.value.toUpperCase())} required maxLength={24} disabled={saving} placeholder={ifAircraft?.registration || "e.g. C-WNCB"} /></div>
    <div className="space-y-2"><Label htmlFor="tail-catalog">{t("Aircraft type and livery", "机型与涂装")}</Label><select id="tail-catalog" value={catalogId} onChange={(event) => setCatalogId(event.target.value)} className="h-10 w-full rounded-md border-0 bg-[var(--v2-background-bg-layer-02,#eef0f3)] px-3 text-sm" required disabled={saving}><option value="">{t("Select an aircraft", "选择机型")}</option>{aircraft && !catalog?.some(item => item.id === aircraft.aircraft_id) && <option value={aircraft.aircraft_id}>{aircraft.name}{aircraft.liveryname ? " · " + aircraft.liveryname : ""}</option>}{catalog?.map((item) => <option key={item.id} value={item.id}>{item.name}{item.liveryname ? " · " + item.liveryname : ""}</option>)}</select>{!catalog?.length && !aircraft && <p className="text-xs text-muted-foreground">Add a type to the aircraft catalog before creating a live aircraft.</p>}</div>
    <div className="space-y-2"><Label htmlFor="tail-airport">{t("Current airport", "当前停场机场")} <span className="font-normal text-muted-foreground">(optional)</span></Label><Input id="tail-airport" value={airport} onChange={(event) => setAirport(event.target.value.toUpperCase())} maxLength={4} placeholder="ICAO, or leave unknown" disabled={saving} /></div>
    <div className="flex items-center gap-2"><Checkbox id="tail-active" checked={active} disabled={saving} onCheckedChange={(checked) => setActive(checked === true)} /><Label htmlFor="tail-active">{t("Available for scheduling", "开放排班预约")}</Label></div>
    {ifAircraft && <div className="space-y-2 rounded-md border p-3"><div className="flex items-center gap-2"><Checkbox id="tail-if-link" checked={linkToIf} disabled={saving || !canLink} onCheckedChange={(checked) => setLinkToIf(checked === true)} /><Label htmlFor="tail-if-link">Link to this IF aircraft</Label></div>{!canLink && <p className="text-xs text-muted-foreground">This creates a local aircraft. Save the IF organization and enable aircraft linking to add its IF link later.</p>}{linkToIf && !publishingReady && <p className="text-sm text-amber-700 dark:text-amber-400">{allowUnpublishedIfStarts ? "Automatic publishing is disabled. The start policy permits linked aircraft flights to start locally without IF publication or departure checks." : "Automatic publishing is disabled. Flights for a linked aircraft must be published before they can start."}</p>}</div>}
    <DialogFooter><Button type="button" variant="outline" onClick={onClose} disabled={saving}>{t("Cancel", "取消")}</Button><Button type="submit" disabled={saving || (!aircraft && !catalog?.length)}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{aircraft ? t("Save aircraft", "保存飞机信息") : t("Add aircraft", "新增运力飞机")}</Button></DialogFooter>
  </form></DialogContent></Dialog>;
}
