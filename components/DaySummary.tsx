"use client";
import { useEffect, useState } from "react";
import Button from "@/components/ui/Button";
import { DotLabel, DotNumber } from "@/components/ui/DotText";
import { waLink } from "@/lib/whatsapp";

type Data = { dayLabel: string; summary: { units: number }; lines: { label: string; text: string }[]; text: string };

/**
 * The day summary: "today" (the shop date so far, before Close the day) or "previous" (the day before, with what it
 * changed in the reorder list). It is loaded after the page appears, so Home stays one database call.
 */
export default function DaySummary({ which, heading, withDate = false }: { which: "today" | "previous"; heading: string; withDate?: boolean }) {
  const title = (dayLabel: string) => (withDate ? `${heading} · ${dayLabel}` : heading);
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    fetch(`/api/day/summary?day=${which}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: Data) => { if (live) setData(d); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [which]);

  if (failed) return <p className="text-sm text-ink-2">The day summary could not be loaded just now.</p>;
  if (!data) return <p className="text-sm text-ink-2" role="status">Loading the day summary…</p>;
  const [sold, ...rest] = data.lines;
  return (
    <section aria-label={title(data.dayLabel)} className="space-y-3">
      <div className="flex items-end justify-between gap-3">
        <DotLabel>{title(data.dayLabel)}</DotLabel>
      </div>
      {data.summary.units > 0 ? (
        <p className="flex items-baseline gap-2">
          <DotNumber size={44}>{data.summary.units}</DotNumber>
          <span className="text-sm font-semibold">{sold.text.replace(/^\d+ units? /, data.summary.units === 1 ? "unit sold " : "units sold ")}</span>
        </p>
      ) : <p className="text-base font-semibold">{sold.text}</p>}
      <dl className="divide-y divide-line text-sm">
        {rest.map((l) => (
          <div key={l.label} className="flex gap-3 py-2">
            <dt className="w-24 shrink-0 font-semibold text-ink-2">{l.label}</dt>
            <dd className="min-w-0">{l.text}</dd>
          </div>
        ))}
      </dl>
      <Button full variant="ghost" icon="share" onClick={() => window.open(waLink("", data.text), "_blank")}>Share on WhatsApp</Button>
    </section>
  );
}
