"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import Glass from "@/components/ui/Glass";
import Button from "@/components/ui/Button";
import DotIcon from "@/components/ui/DotIcon";
import { DotLabel } from "@/components/ui/DotText";
import dynamic from "next/dynamic";
import type { Done } from "@/components/SmartImportReview";
import { count, type Review } from "@/lib/import/types";

// The review screen is big and rarely used, so it is downloaded only when a file has new items.
const SmartImportReview = dynamic(() => import("@/components/SmartImportReview"), { loading: () => <p className="p-4 text-sm font-semibold">Reading your file…</p> });

type Result = { saved: number; duplicates?: number; errors: { line: number; issue: string }[] };

export default function CsvUpload({ emptyShop = false }: { emptyShop?: boolean }) {
  const router = useRouter();
  const [result, setResult] = useState<Result | null>(null);
  const [pending, setPending] = useState<{ csv: string; review: Review } | null>(null); // new items waiting for a yes
  const [done, setDone] = useState<Done | null>(null);
  const [busy, setBusy] = useState(false);

  async function upload(input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file) return;
    setBusy(true); setResult(null); setDone(null); setPending(null);
    try {
      const csv = await file.text();
      const res = await fetch("/api/upload", { method: "POST", body: csv });
      if (!res.ok) { setResult({ saved: 0, errors: [{ line: 0, issue: await res.text() }] }); return; }
      const data = (await res.json()) as Result | { review: Review };
      if ("review" in data) { setPending({ csv, review: data.review }); return; } // nothing has been saved
      setResult(data);
      router.refresh();
    } catch {
      setResult({ saved: 0, errors: [{ line: 0, issue: "No network. Nothing was saved. Please try again." }] });
    } finally {
      setBusy(false);
      input.value = ""; // the same file can be picked again, for example after Cancel
    }
  }

  if (pending) {
    return (
      <SmartImportReview
        csv={pending.csv} review={pending.review}
        onCancel={() => setPending(null)}
        onDone={(d) => { setPending(null); setDone(d); router.refresh(); }}
      />
    );
  }

  return (
    <Glass as="section" blur={false} className="space-y-2 p-4">
      {done && (
        <div role="status" className="space-y-2">
          <p className="flex items-start gap-2 font-semibold"><DotIcon name="check" size={18} />{count(done.items, "item")} added, {count(done.sales, "sale")} imported, forecast ready</p>
          {done.duplicates > 0 && <p className="text-sm">{count(done.duplicates, "row")} already saved before, so skipped.</p>}
          <Button href="/reorder" full icon="reorder">Open Reorder today</Button>
        </div>
      )}
      {emptyShop && !done && <p className="text-sm font-semibold">New shop? Upload your sales file and we&apos;ll set up your items.</p>}
      <h2><DotLabel>Upload past sales (CSV)</DotLabel></h2>
      <p className="text-sm text-ink-2">Three columns: date (YYYY-MM-DD), item_name, quantity.</p>
      <input type="file" accept=".csv,text/csv" disabled={busy} onChange={(e) => upload(e.target)}
        className="field block w-full py-1.5 text-sm file:mr-3 file:min-h-[36px] file:cursor-pointer file:rounded-full file:border-0 file:bg-ink file:px-4 file:font-semibold file:text-inverse" />
      {busy && <p className="text-sm">Reading your file…</p>}
      {result && (
        <div className="text-sm">
          <p className="flex items-center gap-2 font-semibold"><DotIcon name="check" size={18} />{result.saved} rows saved</p>
          {!!result.duplicates && <p className="mt-1">{result.duplicates} {result.duplicates === 1 ? "row was" : "rows were"} already saved by an earlier upload, so {result.duplicates === 1 ? "it was" : "they were"} skipped.</p>}
          {result.errors.length > 0 && (
            <ul role="alert" className="glass-alert mt-2 max-h-40 space-y-1 overflow-auto rounded-[16px] border p-3 font-semibold">
              {result.errors.map((e, i) => <li key={i}>{e.line ? `Row ${e.line}: ` : ""}{e.issue}</li>)}
            </ul>
          )}
        </div>
      )}
    </Glass>
  );
}
