import { getStore } from "@/lib/data";
import { ownerOnly } from "@/lib/auth";
import { confirmUpload } from "@/lib/import/service";

// Step 2 of a Smart import: the owner confirmed the review list. New items and all the sales are saved in one go.
export async function POST(req: Request) {
  const denied = await ownerOnly();
  if (denied) return denied;
  const body = (await req.json().catch(() => null)) as { csv?: unknown; items?: unknown } | null;
  if (!body || typeof body.csv !== "string") return new Response("Upload the file again.", { status: 400 });
  if (body.csv.length > 2_000_000) return new Response("File too large (max 2 MB)", { status: 400 });
  try {
    const answer = await confirmUpload(getStore(), body.csv, body.items);
    return answer.ok ? Response.json(answer.value) : new Response(answer.error, { status: 400 });
  } catch (e) {
    return new Response((e as Error).message, { status: 400 });
  }
}
