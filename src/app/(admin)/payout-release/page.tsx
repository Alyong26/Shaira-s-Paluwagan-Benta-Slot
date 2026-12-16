"use client";

import { ArrowDownLeft, ArrowUpRight, Ban, CalendarClock, CheckCircle2, Send } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { useFlows } from "@/components/flows/flows-provider";
import { ConfirmDialog } from "@/components/ui/modal";
import { Avatar, Badge, Button, Card, EmptyState, PageHeader, Pagination, SearchInput, Select, StatCard, Table, Tabs, Td, Th, Tr } from "@/components/ui/primitives";
import { PageSkeleton } from "@/components/ui/skeleton";
import { payoutRows, type PayoutRow } from "@/lib/domain";
import { formatDate, formatPeso, relativeDays } from "@/lib/format";
import { useData } from "@/lib/store";
import type { Payout } from "@/lib/types";
import { usePaged } from "@/lib/use-list";

type Tab = "ready" | "upcoming" | "released";

export default function PayoutReleasePage() {
  return (
    <Suspense fallback={<PageSkeleton cols={6} />}>
      <PayoutRelease />
    </Suspense>
  );
}

/**
 * The only place where payouts are released. A payout belongs to a SLOT and
 * goes to whoever holds it on the release date: the original member, or the
 * buyer after a Benta Slot transfer.
 */
function PayoutRelease() {
  const data = useData();
  const flows = useFlows();
  const focus = useSearchParams().get("focus");
  const [tab, setTab] = useState<Tab | null>(null);
  const [group, setGroup] = useState("all");
  const [q, setQ] = useState("");
  const [voiding, setVoiding] = useState<Payout | null>(null);

  const view = useMemo(() => {
    if (!data) return null;
    const { db, idx } = data;
    const all = payoutRows(db, idx);
    const term = q.trim().toLowerCase();
    const keep = (r: PayoutRow) =>
      (group === "all" || r.group.id === group) &&
      (!term || [r.holder?.fullName, r.seller?.fullName, r.payer?.fullName, r.group.name].some((n) => n?.toLowerCase().includes(term)));
    // Contributions collected and payouts released are always separate totals
    const inGroup = (gid: string) => group === "all" || gid === group;
    let collected = 0;
    for (const pay of db.payments) {
      if (pay.voided || pay.kind !== "contribution") continue;
      for (const a of pay.allocations) {
        const c = db.contributions.find((x) => x.id === a.contributionId);
        if (c && inGroup(c.groupId) && !idx.group.get(c.groupId)?.archived) collected += a.amount;
      }
    }
    const releasedRows = all.released.filter((r) => inGroup(r.group.id));
    return {
      ready: all.ready.filter(keep),
      upcoming: all.upcoming.filter(keep),
      released: all.released.filter(keep),
      collected,
      releasedTotal: releasedRows.reduce((a, r) => a + (r.po.release?.amount ?? 0), 0),
      releasedCount: releasedRows.length,
      focusTab: (["ready", "upcoming", "released"] as Tab[]).find((t) => all[t].some((r) => r.po.id === focus)),
    };
  }, [data, group, q, focus]);

  // open the tab that holds a linked payout (from a notification), else Ready to Release
  const current: Tab = tab ?? view?.focusTab ?? "ready";
  const rows = view ? view[current] : [];
  const paged = usePaged(rows, 15, `${current}${group}${q}`);

  if (!data || !view) return <PageSkeleton cols={6} />;
  const { db, actions, today } = data;

  const person = (r: PayoutRow) => (
    <div className="flex items-center gap-2.5">
      <Avatar name={r.holder?.fullName ?? "?"} size="sm" />
      <div className="min-w-0">
        {r.holder ? (
          <Link href={`/people/${r.holder.id}`} className="text-ink hover:text-primary-700">
            {r.holder.fullName}
          </Link>
        ) : (
          <span className="text-muted">No member</span>
        )}
        {r.seller && <p className="text-xs text-violet-700">Bought from {r.seller.fullName}</p>}
      </div>
    </div>
  );
  const slotCell = (r: PayoutRow) => (
    <Td className="whitespace-nowrap">
      <span className="num font-medium">Position {r.slot.position}</span>
    </Td>
  );
  const groupCell = (r: PayoutRow) => (
    <Td>
      <Link href={`/groups/${r.group.id}`} className="hover:text-primary-700">
        {r.group.name}
      </Link>
    </Td>
  );

  return (
    <div>
      <PageHeader title="Payout Release" description="Release each slot's payout on its payout date. The payout goes to whoever holds the slot: the member, or the buyer if the slot was sold." />

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Contributions collected" icon={ArrowDownLeft} tone="green" value={formatPeso(view.collected)} sub="Money in from members" />
        <StatCard label="Payouts released" icon={ArrowUpRight} tone="violet" value={formatPeso(view.releasedTotal)} sub={`${view.releasedCount} payout${view.releasedCount === 1 ? "" : "s"} · money out`} />
      </div>

      <Card className="overflow-hidden">
        <Tabs
          className="px-3 sm:px-4"
          value={current}
          onChange={setTab}
          tabs={[
            { value: "ready", label: "Ready to Release", count: view.ready.length },
            { value: "upcoming", label: "Coming Up", count: view.upcoming.length },
            { value: "released", label: "Released", count: view.released.length },
          ]}
        />
        <div className="flex flex-col gap-2 border-b border-line p-3 sm:flex-row sm:p-4">
          <SearchInput value={q} onChange={setQ} placeholder="Search by name" className="sm:max-w-xs" />
          <Select value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Group" className="sm:w-56">
            <option value="all">All groups</option>
            {db.groups
              .filter((g) => !g.archived)
              .map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
          </Select>
        </div>

        {rows.length === 0 ? (
          <EmptyState
            icon={current === "ready" ? CheckCircle2 : CalendarClock}
            title={current === "ready" ? "Nothing to release today" : current === "upcoming" ? "No upcoming payouts" : "No payouts released yet"}
            description={current === "ready" ? "Payouts appear here on their payout date, once the group is Active." : undefined}
          />
        ) : current === "released" ? (
          <Table className="min-w-[860px]">
            <thead>
              <tr>
                <Th>Slot</Th>
                <Th>Group</Th>
                <Th>Received by</Th>
                <Th align="right">Amount</Th>
                <Th>Release date</Th>
                <Th>Method</Th>
                <Th>Reference</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {paged.rows.map((r) => {
                const rel = r.po.release!;
                return (
                  <Tr key={r.po.id} flash={focus === r.po.id}>
                    {slotCell(r)}
                    {groupCell(r)}
                    <Td>{person(r)}</Td>
                    <Td align="right">{formatPeso(rel.amount)}</Td>
                    <Td className="whitespace-nowrap">{formatDate(rel.date)}</Td>
                    <Td>{rel.method}</Td>
                    <Td className="text-[13px] text-muted">{rel.reference ?? "—"}</Td>
                    <Td align="right">
                      <Button size="sm" variant="ghost" icon={Ban} className="text-red-600 hover:bg-red-50" onClick={() => setVoiding(r.po)}>
                        Void release
                      </Button>
                    </Td>
                  </Tr>
                );
              })}
            </tbody>
          </Table>
        ) : (
          <Table className="min-w-[820px]">
            <thead>
              <tr>
                <Th>Slot</Th>
                <Th>Group</Th>
                <Th>Receives payout</Th>
                <Th>Payout date</Th>
                <Th align="right">Amount</Th>
                <Th align="right">{current === "ready" ? "Release" : ""}</Th>
              </tr>
            </thead>
            <tbody>
              {paged.rows.map((r) => (
                <Tr key={r.po.id} flash={focus === r.po.id}>
                  {slotCell(r)}
                  {groupCell(r)}
                  <Td>
                    {person(r)}
                    {r.owed > 0 && r.payer && (
                      <p className="mt-1 text-xs text-amber-700">
                        {r.payer.fullName} still owes {formatPeso(r.owed)} in this group
                      </p>
                    )}
                  </Td>
                  <Td className="whitespace-nowrap">
                    {formatDate(r.po.scheduledDate)}
                    <div className="mt-0.5">
                      {r.delayed && r.ready ? (
                        <Badge tone="red" dot>
                          Delayed
                        </Badge>
                      ) : (
                        <span className="text-xs text-muted">{relativeDays(r.po.scheduledDate, today)}</span>
                      )}
                    </div>
                  </Td>
                  <Td align="right">{formatPeso(r.po.scheduledAmount)}</Td>
                  <Td align="right">
                    {r.ready ? (
                      <Button size="sm" icon={Send} onClick={() => flows.releasePayout(r.po.id)}>
                        Release {formatPeso(r.po.scheduledAmount)}
                      </Button>
                    ) : r.waiting ? (
                      <span className="text-xs text-amber-700">{r.waiting}</span>
                    ) : (
                      <span className="text-xs whitespace-nowrap text-muted">Releases on {formatDate(r.po.scheduledDate)}</span>
                    )}
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        )}
        {rows.length > 0 && <Pagination {...paged} onPage={paged.setPage} />}
      </Card>

      <ConfirmDialog
        open={!!voiding}
        onClose={() => setVoiding(null)}
        tone="danger"
        title="Void this payout release?"
        confirmLabel="Void release"
        loadingText="Voiding…"
        description={voiding?.release && <p>{formatPeso(voiding.release.amount)} released on {formatDate(voiding.release.date)}. The payout goes back to Ready to Release; record it again with the correct details.</p>}
        reason={{ label: "Reason for voiding", placeholder: "e.g. Wrong date entered" }}
        onConfirm={async (reason) => (await actions.voidPayoutRelease(voiding!.id, reason)).ok}
      />
    </div>
  );
}
