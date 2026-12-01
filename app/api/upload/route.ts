import { getStore } from "@/lib/data";
import { ownerOnly } from "@/lib/auth";
import { analyseUpload } from "@/lib/import/service";

// Step 1 of an upload. A file with only known items is saved at once. A file with new item names saves NOTHING and
// answers with a review list (Smart import); the owner confirms it with /api/upload/confirm.
export async function POST(req: Request) {
  const denied = await ownerOnly();
  if (denied) return denied;
  const text = await req.text();
  if (text.length > 2_000_000) return new Response("File too large (max 2 MB)", { status: 400 });
  try {
    const answer = await analyseUpload(getStore(), text);
    return answer.ok ? Response.json(answer.value) : new Response(answer.error, { status: 400 });
  } catch (e) {
    return new Response((e as Error).message, { status: 400 });
  }
}
