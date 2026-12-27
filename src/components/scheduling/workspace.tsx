"use client";

import { FormEvent, ReactNode, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Check, FileText, Loader2, Pencil, Plane, Plus, RefreshCw, Users } from "lucide-react";
import { CrewHeader } from "@/components/crew-header";
import { useI18n } from "@/lib/i18n";
import {
  CrewEmpty,
  CrewFlightRow,
  CrewPageHeader,
  CrewStat,
} from "@/components/crew-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { FlightForm } from "./flight-form";
import { AircraftEditor } from "./aircraft-editor";
import { AircraftSchedulesDialog } from "./aircraft-schedules";
import { LiveFleet } from "./live-fleet";
import { InfiniteFlightPanel } from "./infinite-flight-panel";
import { PublishFlightButton } from "./publish-flight-button";
import { FlightInput, LiveAircraft, ScheduledFlight, SchedulingData } from "./types";
import { crewCount, errorMessage, formatRequestTime, formatUtc, publishingLabel, statusLabels } from "./utils";
import { schedulingResponse, useScheduling } from "./use-scheduling";
import { authFetch } from "@/lib/utils/api";
import { flightTypeLabel } from "@/lib/scheduling/flight-types";

type Confirmation = {
  title: string;
  description: string;
  action: string;
  flight: ScheduledFlight;
  memberId?: number;
  reasonRequired?: boolean;
  completion?: boolean;
  reassign?: boolean;
};

function StatusBadge({ flight }: { flight: ScheduledFlight }) {
  const { t } = useI18n();
  const zhStatus: Record<string, string> = {
    pending: "待审批",
    approved: "已批准",
    in_progress: "执飞中",
    completed: "已完成",
    rejected: "已驳回",
    cancelled: "已取消",
    needs_review: "需复核",
  };
  return <Badge variant={flight.status === "approved" || flight.status === "in_progress" ? "default" : flight.status === "rejected" || flight.status === "needs_review" ? "destructive" : "secondary"}>{t(statusLabels[flight.status] || flight.status, zhStatus[flight.status] || flight.status)}</Badge>;
}

function EmptyState({ title, description }: { title: string; description: string }) {
  return <CrewEmpty title={title} description={description} />;
}

function FlightList({ flights, aircraft, admin, pilotId, onSelect, onQuickApprove, onQuickReject }: {
  flights: ScheduledFlight[];
  aircraft: LiveAircraft[];
  admin?: boolean;
  pilotId?: number;
  onSelect: (flight: ScheduledFlight) => void;
  onQuickApprove?: (flight: ScheduledFlight) => void;
  onQuickReject?: (flight: ScheduledFlight) => void;
}) {
  const { t } = useI18n();
  if (!flights.length) return <EmptyState title={t("No flights to show", "暂无符合条件的航班")} description={t("Try another filter, or request a flight for an available aircraft.", "请尝试切换筛选条件，或为可用飞机申请新航段。")} />;
  return <div className="space-y-2">{flights.map((flight) => {
    const tail = aircraft.find((item) => item.id === flight.live_aircraft_id);
    const pendingCrew = flight.members.filter((member) => member.status === "pending").length;
    const canQuickReview = Boolean(admin && ["pending", "needs_review"].includes(flight.status));
    const seats = crewCount(flight);
    const canJoin = Boolean(!admin && pilotId && flight.status === "approved" && flight.captain_id !== pilotId && !flight.members.some(m => m.pilot_id === pilotId && ["pending", "approved"].includes(m.status)) && seats < 3);
    return (
      <div key={flight.id} className="space-y-1.5">
        <CrewFlightRow
          flightnum={flight.callsign || tail?.registration || "Flight"}
          liveryname={tail?.liveryname}
          badge={<StatusBadge flight={flight} />}
          subtitle={<>
            <span className="block">{tail?.registration || tail?.name || t("Live aircraft", "实时飞机")} · {flight.captain?.callsign || flight.captain?.name || "—"}</span>
            <span className="mt-1 block whitespace-normal font-mono tabular-nums">{t("Requested", "申请时间")} {formatRequestTime(flight.created_at)}</span>
          </>}
          departure={flight.departure}
          arrival={flight.arrival}
          routeMeta={formatUtc(flight.scheduled_departure)}
          onClick={() => onSelect(flight)}
          trailing={
            <div className="flex flex-wrap items-center justify-end gap-2">
              <span className="text-[12px] text-[var(--v2-text-text-faint,#737373)]">
                {seats}/3{pendingCrew ? ` · ${pendingCrew} ${t("pending", "待批")}` : ""}
              </span>
              {canJoin && <Badge variant="outline" className="text-[11px]">{t("Join crew", "可加入机组")}</Badge>}
            </div>
          }
        />
        {canQuickReview && onQuickApprove && onQuickReject && (
          <div className="flex flex-wrap items-center justify-end gap-2 px-1">
            <Button size="sm" className="h-7 px-3 text-xs" onClick={() => onQuickApprove(flight)}>{t("Approve", "批准")}</Button>
            <Button size="sm" variant="outline" className="h-7 px-3 text-xs" onClick={() => onQuickReject(flight)}>{t("Reject", "驳回")}</Button>
          </div>
        )}
      </div>
    );
  })}</div>;
}

export function SchedulingWorkspace({ admin = false }: { admin?: boolean }) {
  const { t } = useI18n();
  const { data: schedulingData, loading, refreshing, error, refresh, mutate } = useScheduling(admin);
  const data = useMemo(() => admin || !schedulingData ? schedulingData : {
    ...schedulingData,
    flights: schedulingData.flights.filter(flight => !["rejected", "cancelled"].includes(flight.status)),
  }, [admin, schedulingData]);
  const [tab, setTab] = useState(admin ? "approvals" : "flights");
  const [query, setQuery] = useState("");
  const [aircraftFilter, setAircraftFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState(admin ? "attention" : "upcoming");
  const [detailId, setDetailId] = useState<number | null>(null);
  const [flightForm, setFlightForm] = useState<{ flight?: ScheduledFlight; aircraftId?: number } | null>(null);
  const [aircraftEditor, setAircraftEditor] = useState<{ aircraft?: LiveAircraft } | null>(null);
  const [aircraftStatusTarget, setAircraftStatusTarget] = useState<{ aircraft: LiveAircraft; retire: boolean } | null>(null);
  const [scheduleAircraftId, setScheduleAircraftId] = useState<number | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [success, setSuccess] = useState("");
  const selectedFlight = data?.flights.find((flight) => flight.id === detailId);
  const scheduleAircraft = data?.aircraft.find(aircraft => aircraft.id === scheduleAircraftId);
  const awaitingFlights = data?.flights.filter((flight) => ["pending", "needs_review"].includes(flight.status)).length || 0;
  const awaitingCrew = data?.flights.reduce((total, flight) => total + flight.members.filter((member) => member.status === "pending").length, 0) || 0;
  const unscheduledAircraft = useMemo(() => {
    if (admin || !data) return [];
    const search = query.trim().toLowerCase();
    return data.aircraft.filter(aircraft => aircraft.active &&
      aircraft.pending_request_count === 0 && aircraft.approved_schedule_count === 0 && aircraft.in_progress_count === 0 &&
      (aircraftFilter === "all" || aircraft.id === Number(aircraftFilter)) &&
      (!search || [aircraft.registration, aircraft.name, aircraft.liveryname, aircraft.current_airport].some(value => value?.toLowerCase().includes(search))));
  }, [admin, data, query, aircraftFilter]);

  useEffect(() => {
    if (admin && new URLSearchParams(window.location.search).has("if")) setTab("if");
  }, [admin]);

  const visibleFlights = useMemo(() => {
    if (!data) return [];
    const search = query.trim().toLowerCase();
    return data.flights.filter((flight) => {
      if (tab === "mine" && flight.captain_id !== data.pilotId && !flight.members.some((member) => member.pilot_id === data.pilotId)) return false;
      if (aircraftFilter !== "all" && flight.live_aircraft_id !== Number(aircraftFilter)) return false;
      if (statusFilter === "upcoming" && !["pending", "approved", "in_progress", "needs_review"].includes(flight.status)) return false;
      if (statusFilter === "attention" && !["pending", "needs_review"].includes(flight.status) && !flight.members.some((member) => member.status === "pending") && !flight.eligibility_issues?.length) return false;
      if (statusFilter === "history" && !["completed", "rejected", "cancelled"].includes(flight.status)) return false;
      if (!["all", "upcoming", "attention", "history"].includes(statusFilter) && flight.status !== statusFilter) return false;
      const tail = data.aircraft.find((item) => item.id === flight.live_aircraft_id);
      return !search || [tail?.registration, tail?.name, flight.departure, flight.arrival, flight.callsign, flight.captain?.name, flight.captain?.callsign].some((value) => value?.toLowerCase().includes(search));
    }).sort((first, second) => {
      if (admin && ["attention", "pending"].includes(statusFilter)) {
        const firstRequested = Date.parse(first.created_at || "");
        const secondRequested = Date.parse(second.created_at || "");
        return (Number.isFinite(firstRequested) ? firstRequested : Number.MAX_SAFE_INTEGER) -
          (Number.isFinite(secondRequested) ? secondRequested : Number.MAX_SAFE_INTEGER) || first.id - second.id;
      }
      return first.live_aircraft_id - second.live_aircraft_id || (first.queue_order ?? Number.MAX_SAFE_INTEGER) - (second.queue_order ?? Number.MAX_SAFE_INTEGER) || first.id - second.id;
    });
  }, [data, query, tab, aircraftFilter, statusFilter, admin]);

  async function act(body: Record<string, unknown>, message: string) {
    if (busy) return;
    setBusy(true); setActionError(""); setSuccess("");
    try {
      if (body.action === "retry_publish" || body.action === "reconcile_publish") {
        await schedulingResponse(await authFetch("/api/admin/scheduling/if/retry", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ flightId: body.flight_id, action: "retry" }) }));
        await refresh();
      } else {
        const result = await mutate(body);
        const publicationMessage = body.action === "approve"
          ? result?.publication?.flight?.message || result?.publication?.message
          : null;
        setSuccess(publicationMessage ? `Flight approved. ${publicationMessage}` : message);
      }
    } catch (actionFailure) {
      setActionError(errorMessage(actionFailure));
      throw actionFailure;
    } finally { setBusy(false); }
  }

  function ask(flight: ScheduledFlight, action: string, title: string, description: string, options: Partial<Confirmation> = {}) {
    setActionError("");
    setConfirmation({ flight, action, title, description, ...options });
  }

  async function saveFlight(input: FlightInput) {
    setActionError(""); setSuccess("");
    await mutate({ action: flightForm?.flight ? admin ? "amend" : "edit" : "request", ...(flightForm?.flight ? { flight_id: flightForm.flight.id } : {}), ...input }, flightForm?.flight ? "PATCH" : "POST");
    setSuccess(flightForm?.flight ? "Flight updated." : "Flight request submitted for admin approval.");
  }

  return <CrewHeader><main className="flex-1 space-y-5 pb-24 md:pb-6">
    <CrewPageHeader
      title={admin ? t("Manage live scheduling", "管理实时排班") : t("Live scheduling", "实时排班")}
      meta={<p className="mt-2 text-[13px] text-[var(--v2-text-text-muted,#525252)]">{admin ? t("Review requests, manage persistent fleet, and sync with Infinite Flight", "审批航段申请、管理持久化机队并与 Infinite Flight 同步") : t("Fly persistent VA aircraft from their current airport, join crews, and file PIREPs", "驾驶虚拟航司持久化机队从当前停场机场执飞，加入机组并提交飞行报告")}</p>}
      actions={<>
        <Button variant="outline" onClick={() => void refresh()} disabled={refreshing} aria-label="Refresh scheduling">
          <RefreshCw className={"h-4 w-4 " + (refreshing ? "animate-spin" : "")} strokeWidth={1.5} />
        </Button>
        {!admin && <Button onClick={() => setFlightForm({})} disabled={!data?.aircraft.some((item) => item.active)}><Plus className="h-4 w-4" strokeWidth={1.5} />{t("Request flight", "申请执飞航段")}</Button>}
      </>}
    />
    <div className="rounded-[12px] bg-[var(--v2-background-bg-layer-01,#f7f8fa)] px-4 py-3 text-[12px] text-[var(--v2-text-text-muted,#525252)]">
      {admin
        ? t("Workflow: 1. Connect Infinite Flight & import/link fleet → 2. Approve pilot flight & crew requests → 3. Flights sync to IF and update airport locations upon arrival.", "操作流程：1. 连接 Infinite Flight 并导入/关联机队 → 2. 审批飞行员航段与机组申请 → 3. 航段同步至 IF，落地确认后自动更新飞机停场机场。")
        : t("How it works: 1. Pick an available aircraft at its current airport → 2. Request a new leg or join an approved crew → 3. Start flight before takeoff, record arrival after landing, and submit your PIREP.", "使用流程：1. 选择当前停场机场的可用飞机 → 2. 申请新航段或加入已批准机组 → 3. 起飞前点击「开始执飞」、落地后「确认到达」并提交飞行报告。")}
    </div>
    {(error || actionError) && <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{actionError || error}</div>}
    {success && <div role="status" className="flex items-center gap-2 rounded-md border bg-muted/30 p-3 text-sm"><Check className="h-4 w-4 text-green-600" />{success}</div>}
    {admin && data?.configuration?.liveAwardConfigured === false && <div role="status" className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-sm">{t("The live pilot access award has not been configured. Set the live pilot award before approving pilots for flights.", "尚未配置实时飞行员勋章（LIVE_PILOT_AWARD_ID），请先在环境变量与勋章管理中完成设置。")}</div>}
    {loading ? <div role="status" className="flex items-center justify-center gap-2 py-16 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" />{t("Loading live scheduling…", "正在加载实时排班…")}</div> : !data ? <Card><CardContent className="space-y-3 py-8"><h2 className="font-semibold">{t("Scheduling is unavailable", "暂无法访问实时排班")}</h2><p className="text-sm text-muted-foreground">{error || t("Your account needs access to live scheduling.", "你的账号需要具备实时飞行员勋章权限。")}</p><Button variant="outline" onClick={() => void refresh()} disabled={refreshing}>{t("Try again", "重试")}</Button></CardContent></Card> : <>
      <div className="grid grid-cols-3 gap-3">
        <SummaryCard label={t("Live aircraft", "实时运营飞机")} count={data.aircraft.filter((item) => item.active).length} />
        <SummaryCard label={admin ? t("Awaiting review", "待审批航段") : t("Your pending", "我的待批申请")} count={admin ? awaitingFlights : data.flights.filter((flight) => flight.captain_id === data.pilotId && ["pending", "needs_review"].includes(flight.status)).length} accent />
        <SummaryCard label={admin ? t("Crew requests", "待批机组") : t("Open seats", "空余机组席位")} count={admin ? awaitingCrew : data.flights.filter((flight) => flight.status === "approved" && crewCount(flight) < 3).length} />
      </div>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="mb-4 grid w-full grid-cols-3 sm:w-auto sm:inline-flex">{admin ? <><TabsTrigger value="approvals">{t("Approvals", "审批与调度")}</TabsTrigger><TabsTrigger value="fleet">{t("Live fleet", "机队管理")}</TabsTrigger><TabsTrigger value="if">{t("Infinite Flight", "无限试飞联动")}</TabsTrigger></> : <><TabsTrigger value="flights">{t("Flights", "可飞动态")}</TabsTrigger><TabsTrigger value="mine">{t("My flights", "我的任务")}</TabsTrigger><TabsTrigger value="fleet">{t("Live fleet", "持久化机队")}</TabsTrigger></>}</TabsList>
        {(admin ? ["approvals"] : ["flights", "mine"]).map((flightTab) => <TabsContent key={flightTab} value={flightTab} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-[1fr_auto_auto]"><Input aria-label="Search flights" placeholder={t("Search callsign, airport, pilot…", "搜索呼号、机场、飞行员…")} value={query} onChange={(event) => setQuery(event.target.value)} /><select aria-label="Filter aircraft" className="h-8 rounded-[8px] border-0 bg-[var(--v2-background-bg-layer-02,#eef0f3)] px-2.5 text-[13px] outline-none" value={aircraftFilter} onChange={(event) => setAircraftFilter(event.target.value)}><option value="all">{t("All aircraft", "全部飞机")}</option>{data.aircraft.map((item) => <option key={item.id} value={item.id}>{item.registration}</option>)}</select><select aria-label="Filter flight status" className="h-8 rounded-[8px] border-0 bg-[var(--v2-background-bg-layer-02,#eef0f3)] px-2.5 text-[13px] outline-none" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>{admin && <option value="attention">{t("Awaiting review", "待审批与异常")}</option>}<option value="upcoming">{t("Upcoming and in flight", "待飞与执飞中")}</option><option value="all">{t("All flights", "全部航班")}</option><option value="history">{t("History", "历史记录")}</option>{Object.entries(statusLabels).filter(([value]) => admin || !["rejected", "cancelled"].includes(value)).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></div>
          <p className="text-[12px] text-[var(--v2-text-text-faint,#737373)]">{t("Times in UTC · 1 captain + up to 2 crew", "时间均为 UTC · 每班 1 名机长 + 最多 2 名机组")}</p>
          {admin && ["attention", "pending"].includes(statusFilter) && <p className="text-[12px] text-[var(--v2-text-text-faint,#737373)]">{t("Oldest flight requests first. Check conflicts before approving.", "按申请时间从早到晚排列，批准前请确认机场衔接与时间无冲突。")}</p>}
          {!admin && flightTab === "flights" && ["upcoming", "all"].includes(statusFilter) && unscheduledAircraft.length > 0 && <section aria-label="Unscheduled aircraft">
            <LiveFleet aircraft={unscheduledAircraft} admin={false} title={t("Unscheduled aircraft", "空闲可飞飞机")} description={t("These active aircraft have no pending requests, approved flights, or flights in progress in Crew Center. Request a flight from their confirmed airport.", "以下飞机当前没有排队或执飞中的航段，可直接从其停场机场申请执飞。")} onAdd={() => setAircraftEditor({})} onEdit={aircraft => setAircraftEditor({ aircraft })} onRequest={aircraft => setFlightForm({ aircraftId: aircraft.id })} onSchedules={aircraft => setScheduleAircraftId(aircraft.id)} />
          </section>}
          <FlightList
            flights={visibleFlights}
            aircraft={data.aircraft}
            admin={admin}
            pilotId={data.pilotId}
            onSelect={(flight) => { setActionError(""); setDetailId(flight.id); }}
            onQuickApprove={(flight) => ask(flight, "approve", "Approve this flight?", "The aircraft’s location, existing reservations, and crew eligibility will be checked.")}
            onQuickReject={(flight) => ask(flight, "reject", "Reject this flight?", "Give the captain a reason so they can update their plans.", { reasonRequired: true })}
          />
        </TabsContent>)}
        <TabsContent value="fleet" className="space-y-4">
          <LiveFleet aircraft={data.aircraft} admin={admin} onAdd={() => setAircraftEditor({})} onEdit={aircraft => setAircraftEditor({ aircraft })} onRetire={aircraft => { setActionError(""); setAircraftStatusTarget({ aircraft, retire: true }); }} onReactivate={aircraft => { setActionError(""); setAircraftStatusTarget({ aircraft, retire: false }); }} onRequest={aircraft => setFlightForm({ aircraftId: aircraft.id })} onSchedules={aircraft => setScheduleAircraftId(aircraft.id)} />
        </TabsContent>
        {admin && <TabsContent value="if"><InfiniteFlightPanel aircraft={data.aircraft} flights={data.flights} pilots={data.pilots} catalog={data.catalog} onRefresh={refresh} onSchedules={setScheduleAircraftId} /></TabsContent>}
      </Tabs>
    </>}
    {data && selectedFlight && <FlightDetail flight={selectedFlight} aircraft={data.aircraft.find((item) => item.id === selectedFlight.live_aircraft_id)} pilotId={data.pilotId} admin={admin} allowUnpublishedIfStarts={data.configuration?.allowUnpublishedIfStarts === true} busy={busy} error={actionError} onClose={() => setDetailId(null)} onEdit={() => { setFlightForm({ flight: selectedFlight }); setDetailId(null); }} onAsk={ask} onAct={(body, message) => { void act(body, message).catch(() => undefined); }} onRefresh={refresh} onPublishingBusyChange={setBusy} />}
    {data && scheduleAircraft && <AircraftSchedulesDialog aircraft={scheduleAircraft} flights={data.flights} pilots={admin ? data.pilots : undefined} admin={admin} onClose={() => setScheduleAircraftId(null)} onSelect={flight => { setScheduleAircraftId(null); setActionError(""); setDetailId(flight.id); }} onRefresh={refresh} />}
    {data && flightForm && (!flightForm.flight || data.flights.some(flight => flight.id === flightForm.flight?.id)) && <FlightForm data={data} {...flightForm} admin={admin} onClose={() => setFlightForm(null)} onSave={saveFlight} />}
    {data && aircraftEditor && <AircraftEditor catalog={data.catalog} aircraft={aircraftEditor.aircraft} onClose={() => setAircraftEditor(null)} onSave={async (input) => { await mutate(input, aircraftEditor.aircraft ? "PATCH" : "POST"); setSuccess(aircraftEditor.aircraft ? (input.active === false ? "Aircraft retired from the live fleet." : "Aircraft updated.") : "Aircraft added to the live fleet."); }} />}
    {data && aircraftStatusTarget && data.aircraft.some(aircraft => aircraft.id === aircraftStatusTarget.aircraft.id) && <Dialog open onOpenChange={open => { if (!open && !busy) setAircraftStatusTarget(null); }}><DialogContent><DialogHeader><DialogTitle>{aircraftStatusTarget.retire ? t("Retire this aircraft?", "确认退役该飞机？") : t("Return this aircraft to service?", "确认将该飞机恢复运营？")}</DialogTitle><DialogDescription>{aircraftStatusTarget.retire ? t("The aircraft leaves the live hangar. Approved flights on this tail are flagged for review, and flight history is kept.", "该飞机将退出实时机库。其已批准航段会标记为需复核，历史记录予以保留。") : t("Pilots can request flights on this aircraft again from its confirmed airport.", "飞行员可再次从该机确认停场机场申请执飞。")}</DialogDescription></DialogHeader>{actionError && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">{actionError}</p>}<DialogFooter><Button variant="outline" disabled={busy} onClick={() => setAircraftStatusTarget(null)}>{t("Cancel", "取消")}</Button><Button disabled={busy} onClick={() => { void act({ action: "edit_aircraft", live_aircraft_id: aircraftStatusTarget.aircraft.id, active: !aircraftStatusTarget.retire }, aircraftStatusTarget.retire ? "Aircraft retired from the live fleet." : "Aircraft returned to service.").then(() => setAircraftStatusTarget(null)).catch(() => undefined); }}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{aircraftStatusTarget.retire ? t("Retire", "退役") : t("Return to service", "恢复运营")}</Button></DialogFooter></DialogContent></Dialog>}
    {data && confirmation && data.flights.some(flight => flight.id === confirmation.flight.id) && <ConfirmAction confirmation={confirmation} pilots={data.pilots || []} onClose={() => setConfirmation(null)} onConfirm={async (fields) => { await act({ action: confirmation.action, flight_id: confirmation.flight.id, ...(confirmation.memberId ? { member_id: confirmation.memberId } : {}), ...fields }, "Flight updated."); setConfirmation(null); }} />}
  </main></CrewHeader>;
}

function SummaryCard({ label, count, accent = false }: { label: string; count: number; accent?: boolean }) {
  return <CrewStat label={label} value={count} accent={accent} />;
}

function FlightDetail({ flight, aircraft, pilotId, admin, allowUnpublishedIfStarts, busy, error, onClose, onEdit, onAsk, onAct, onRefresh, onPublishingBusyChange }: {
  flight: ScheduledFlight; aircraft?: LiveAircraft; pilotId: number; admin: boolean; allowUnpublishedIfStarts: boolean; busy: boolean; error: string;
  onClose: () => void; onEdit: () => void;
  onAsk: (flight: ScheduledFlight, action: string, title: string, description: string, options?: Partial<Confirmation>) => void;
  onAct: (body: Record<string, unknown>, message: string) => void;
  onRefresh: () => Promise<void>; onPublishingBusyChange: (busy: boolean) => void;
}) {
  const { t } = useI18n();
  const captain = flight.captain_id === pilotId;
  const ownMembership = flight.members.find((member) => member.pilot_id === pilotId);
  const canManageCrew = admin || captain;
  const canEdit = admin ? ["pending", "approved", "needs_review"].includes(flight.status) : captain && flight.status === "pending";
  const canApprove = admin && ["pending", "needs_review"].includes(flight.status);
  const issues = flight.eligibility_issues || [];
  const linkedNotPublished = Boolean(aircraft?.if_aircraft_id && (Number(flight.published_revision || 0) !== flight.revision || flight.publishing_state !== "published"));
  const airportMismatch = Boolean(aircraft?.current_airport && aircraft.current_airport !== flight.departure);
  const startBlocked = issues.length > 0 || (!allowUnpublishedIfStarts && linkedNotPublished) || airportMismatch;
  const canFilePirep = (captain || ownMembership?.status === "approved") && ["in_progress", "completed"].includes(flight.status);
  const pirepHref = `/crew/file-pirep?${new URLSearchParams({
    departure: flight.departure,
    arrival: flight.actual_arrival || flight.arrival,
    ...(flight.callsign ? { flightnum: flight.callsign } : {}),
    ...(aircraft?.aircraft_id ? { aircraftId: String(aircraft.aircraft_id) } : {}),
  }).toString()}`;

  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}><DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl"><DialogHeader><DialogTitle className="flex flex-wrap items-center gap-2">{aircraft?.registration || "Live aircraft"}<StatusBadge flight={flight} /></DialogTitle><DialogDescription>{flight.callsign ? flight.callsign + " · " : ""}{flight.departure} → {flight.arrival}</DialogDescription></DialogHeader>
    {error && <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
    <div className="grid gap-4 rounded-lg border p-4 sm:grid-cols-2"><div><p className="text-xs text-muted-foreground">Flight type</p><p className="mt-1 text-sm font-medium">{flightTypeLabel(flight.flight_type)}</p></div><div><p className="text-xs text-muted-foreground">Requested</p><p className="mt-1 text-sm font-medium">{formatRequestTime(flight.created_at)}</p></div><div><p className="text-xs text-muted-foreground">Scheduled departure</p><p className="mt-1 text-sm font-medium">{formatUtc(flight.scheduled_departure)}</p></div><div><p className="text-xs text-muted-foreground">Scheduled arrival</p><p className="mt-1 text-sm font-medium">{formatUtc(flight.scheduled_arrival)}</p></div><div><p className="text-xs text-muted-foreground">Aircraft confirmed airport</p><p className="mt-1 text-sm font-medium">{aircraft?.current_airport || "Unknown"}</p></div><div><p className="text-xs text-muted-foreground">Scheduling</p><p className="mt-1 text-sm font-medium">{publishingLabel(flight.publishing_state)}</p></div>{flight.actual_arrival && <div><p className="text-xs text-muted-foreground">Actual arrival airport</p><p className="mt-1 text-sm font-medium">{flight.actual_arrival}</p></div>}</div>
    {flight.notes && <div><h3 className="mb-1 text-sm font-semibold">Flight notes</h3><p className="whitespace-pre-wrap text-sm text-muted-foreground">{flight.notes}</p></div>}
    {flight.review_reason && <div className="rounded-md border p-3"><p className="text-xs font-medium text-muted-foreground">Review note</p><p className="mt-1 whitespace-pre-wrap text-sm">{flight.review_reason}</p></div>}
    {(issues.length > 0 || flight.error || (flight.status === "approved" && (linkedNotPublished || airportMismatch))) && <div role="status" className="space-y-1 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-sm"><p className="font-medium">This flight needs attention</p>{issues.map((issue, index) => <p key={index}>{issue}</p>)}{flight.error && <p>{flight.error}</p>}{flight.status === "approved" && linkedNotPublished && <p>{allowUnpublishedIfStarts ? "The latest schedule is not published to IF. An admin has enabled local starts without IF publication or departure checks." : "The latest schedule must be published to IF before departure."}</p>}{flight.status === "approved" && airportMismatch && <p>The aircraft must reach {flight.departure} before this flight can start.</p>}</div>}
    <div className="space-y-3"><div className="flex items-center justify-between"><h3 className="text-sm font-semibold">Crew</h3><span className="text-xs text-muted-foreground">{crewCount(flight)} of 3 seats</span></div><div className="flex items-center justify-between rounded-md bg-muted/40 p-3"><div><p className="text-sm font-medium">{flight.captain?.name || "Captain unavailable"}</p><p className="text-xs text-muted-foreground">{flight.captain?.callsign}</p></div><Badge variant="outline">Captain</Badge></div>{flight.members.map((member) => <div key={member.id} className="flex flex-col gap-3 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between"><div><p className="text-sm font-medium">{member.pilot?.name || "Pilot unavailable"}<span className="ml-2 text-xs text-muted-foreground">{member.pilot?.callsign}</span></p><p className="mt-1 text-xs text-muted-foreground">{member.status === "pending" ? "Awaiting crew approval" : member.status.charAt(0).toUpperCase() + member.status.slice(1)}{member.review_reason ? " · " + member.review_reason : ""}</p></div>{canManageCrew && ["approved", "needs_review"].includes(flight.status) && ["pending", "approved"].includes(member.status) && <div className="flex gap-2">{member.status === "pending" && flight.status === "approved" && <Button size="sm" disabled={busy || crewCount(flight) >= 3} onClick={() => onAct({ action: "approve_join", flight_id: flight.id, member_id: member.id }, "Crew request approved.")}>Approve</Button>}<Button size="sm" variant="outline" disabled={busy} onClick={() => onAsk(flight, "reject_join", member.status === "approved" ? "Remove crew member?" : "Reject crew request?", (member.pilot?.name || "This pilot") + " can see the decision on their flight request.", { memberId: member.id, reasonRequired: true })}>{member.status === "approved" ? "Remove" : "Reject"}</Button></div>}</div>)}</div>
    {ownMembership && !captain && ["pending", "approved"].includes(ownMembership.status) && ["approved", "needs_review", "in_progress"].includes(flight.status) && (ownMembership.status === "approved"
      ? <Button variant="outline" disabled={busy} onClick={() => onAsk(flight, "withdraw_join", t("Request leave from this crew?", "确认向本机组请假？"), t("Your crew seat will be released so the captain can fill it. You can request to join again later if a seat is still open.", "请假后将空出机组席位，机长可再安排其他人。若仍有空位，之后可以再次申请加入。"))}>{t("Request leave", "请假")}</Button>
      : <Button variant="outline" disabled={busy} onClick={() => onAsk(flight, "withdraw_join", "Withdraw from this crew?", "Your seat or pending crew request will be removed.")}>{t("Withdraw crew request", "撤回加入机组申请")}</Button>)}
    {!admin && !captain && flight.status === "approved" && (!ownMembership || ["rejected", "withdrawn"].includes(ownMembership.status)) && <Button disabled={busy || crewCount(flight) >= 3} onClick={() => onAct({ action: "join", flight_id: flight.id }, "Crew request sent to the captain and admins.")}><Users className="mr-2 h-4 w-4" />{crewCount(flight) >= 3 ? "Crew is full" : "Request to join crew"}</Button>}
    {admin && flight.status === "approved" && aircraft?.if_aircraft_id && <div className="space-y-2 rounded-md border p-3">
      <p className="text-sm text-muted-foreground">Publish this approved schedule and its crew to Infinite Flight. Earlier legs must be published first.</p>
      <PublishFlightButton flightId={flight.id} disabled={busy} onRefresh={onRefresh} onDenied={onClose} onBusyChange={onPublishingBusyChange} />
    </div>}
    <DialogFooter className="flex-wrap sm:justify-start">
      {canEdit && <Button variant="outline" disabled={busy} onClick={onEdit}><Pencil className="mr-2 h-4 w-4" />Edit flight</Button>}
      {canApprove && <><Button disabled={busy} onClick={() => onAsk(flight, "approve", "Approve this flight?", "The aircraft’s location, existing reservations, and crew eligibility will be checked. " + (allowUnpublishedIfStarts ? "The start policy permits IF-linked flights to start locally without IF publication or departure checks." : "IF-linked flights must be published before departure."))}>Approve flight</Button><Button variant="outline" disabled={busy} onClick={() => onAsk(flight, "reject", "Reject this flight?", "Give the captain a reason so they can update their plans.", { reasonRequired: true })}>Reject</Button></>}
      {!admin && captain && flight.status === "pending" && <Button variant="outline" disabled={busy} onClick={() => onAsk(flight, "withdraw", "Withdraw this request?", "The pending request will no longer be reviewed.")}>Withdraw request</Button>}
      {(admin || captain) && flight.status === "approved" && <Button disabled={busy || startBlocked} onClick={() => onAsk(flight, "start", "Start this flight?", aircraft?.if_aircraft_id ? allowUnpublishedIfStarts ? "Confirm the aircraft is at the departure airport and the crew is ready. The admin start policy skips IF publication and departure checks; local approval, location, crew, and aircraft queue checks still apply." : "Confirm the aircraft is at the departure airport and the crew is ready. Its current IF location, schedule, and crew will be checked. Start here before departing in Infinite Flight." : "Confirm the aircraft is at the departure airport and the crew is ready. This records the flight as in progress.")}><Plane className="mr-2 h-4 w-4" />Start flight</Button>}
      {admin && ["approved", "needs_review"].includes(flight.status) && <Button variant="outline" disabled={busy} onClick={() => onAsk(flight, "cancel", "Cancel this flight?", "Later flights may need admin review if their departure airport depends on this flight.", { reasonRequired: true })}>Cancel flight</Button>}
      {(admin || captain) && flight.status === "in_progress" && <Button disabled={busy} onClick={() => onAsk(flight, "complete", "Complete this flight", "Enter the actual arrival airport, including any diversion. The aircraft’s location will be updated.", { completion: true })}>{t("Record arrival", "确认到达")}</Button>}
      {canFilePirep && <Button variant="outline" asChild><Link href={pirepHref}><FileText className="mr-2 h-4 w-4" />{t("File PIREP", "提交飞行报告")}</Link></Button>}
      {admin && ["pending", "approved", "needs_review"].includes(flight.status) && <Button variant="outline" disabled={busy} onClick={() => onAsk(flight, "reassign", "Change captain", "Select an eligible live pilot. Future reservations and IF crew assignments will be checked.", { reassign: true })}>Change captain</Button>}
      {admin && aircraft?.if_aircraft_id && ["failed", "partial", "conflict", "reconcile", "reconciliation", "reconciliation_required", "needs_reconciliation"].includes(flight.publishing_state || "") && <Button variant="outline" disabled={busy} onClick={() => onAct({ action: flight.publishing_state === "failed" ? "retry_publish" : "reconcile_publish", flight_id: flight.id }, "IF synchronization queued.")}><RefreshCw className="mr-2 h-4 w-4" />{flight.publishing_state === "failed" ? "Retry IF publishing" : "Reconcile with IF"}</Button>}
    </DialogFooter>
  </DialogContent></Dialog>;
}

function ConfirmAction({ confirmation, pilots, onClose, onConfirm }: {
  confirmation: Confirmation; pilots: NonNullable<SchedulingData["pilots"]>; onClose: () => void; onConfirm: (fields: Record<string, unknown>) => Promise<void>;
}) {
  const [reason, setReason] = useState("");
  const [arrival, setArrival] = useState(confirmation.flight.arrival);
  const [captainId, setCaptainId] = useState(String(confirmation.flight.captain_id));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault(); setError("");
    if (confirmation.reasonRequired && !reason.trim()) { setError("Enter a reason for this decision."); return; }
    if (confirmation.completion && !/^[A-Z0-9]{4}$/.test(arrival.trim())) { setError("Enter a four-character ICAO code for the actual arrival airport."); return; }
    if (confirmation.reassign && (!Number(captainId) || Number(captainId) === confirmation.flight.captain_id)) { setError("Select a different eligible captain."); return; }
    setSaving(true);
    try { await onConfirm({ ...(reason.trim() ? { reason: reason.trim() } : {}), ...(confirmation.completion ? { actual_arrival: arrival.trim() } : {}), ...(confirmation.reassign ? { captain_id: Number(captainId) } : {}) }); }
    catch (actionFailure) { setError(errorMessage(actionFailure)); }
    finally { setSaving(false); }
  }
  return <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose(); }}><DialogContent><DialogHeader><DialogTitle>{confirmation.title}</DialogTitle><DialogDescription>{confirmation.description}</DialogDescription></DialogHeader><form className="space-y-4" onSubmit={submit}>{error && <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}{confirmation.completion && <div className="space-y-2"><Label htmlFor="actual-arrival">Actual arrival airport</Label><Input id="actual-arrival" autoFocus value={arrival} onChange={(event) => setArrival(event.target.value.toUpperCase())} maxLength={4} required disabled={saving} /></div>}{confirmation.reassign && <div className="space-y-2"><Label htmlFor="new-captain">Captain</Label><select id="new-captain" value={captainId} onChange={(event) => setCaptainId(event.target.value)} className="h-10 w-full rounded-md border-0 bg-[var(--v2-background-bg-layer-02,#eef0f3)] px-3 text-sm" required disabled={saving}><option value={confirmation.flight.captain_id}>{confirmation.flight.captain?.name} (current captain)</option>{pilots.filter((pilot) => pilot.eligible && pilot.id !== confirmation.flight.captain_id).map((pilot) => <option key={pilot.id} value={pilot.id}>{pilot.name} · {pilot.callsign}</option>)}</select></div>}{!confirmation.completion && !confirmation.reassign && <div className="space-y-2"><Label htmlFor="review-reason">Reason {confirmation.reasonRequired ? "" : "(optional)"}</Label><Textarea id="review-reason" value={reason} onChange={(event) => setReason(event.target.value)} required={confirmation.reasonRequired} maxLength={500} disabled={saving} /></div>}<DialogFooter><Button type="button" variant="outline" disabled={saving} onClick={onClose}>Back</Button><Button type="submit" disabled={saving}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Confirm</Button></DialogFooter></form></DialogContent></Dialog>;
}
