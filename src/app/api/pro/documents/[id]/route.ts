import { currentUser, supabaseAdmin } from "@/lib/supabase/server";
import { BUCKET, ownDocumentPath } from "@/lib/applications-server";

/** An applicant's own uploaded file (passport preview, profile picture). Only ever their own: checked on every request. */
export async function GET(_req: Request, ctx: RouteContext<"/api/pro/documents/[id]">) {
  const { id } = await ctx.params;
  const user = await currentUser();
  if (!user || user.role !== "pro") return new Response("Not allowed", { status: 403 });
  const path = await ownDocumentPath(user.id, id);
  if (!path) return new Response("Not found", { status: 404 });
  const { data } = await supabaseAdmin().storage.from(BUCKET).createSignedUrl(path, 120);
  if (!data?.signedUrl) return new Response("Not found", { status: 404 });
  return new Response(null, { status: 302, headers: { Location: data.signedUrl, "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
}
