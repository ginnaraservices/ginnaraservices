import { currentUser, supabaseAdmin, STAFF_ROLES } from "@/lib/supabase/server";
import { BUCKET } from "@/lib/applications-server";
import type { AdminUser } from "@/types";

/**
 * Open an applicant's document from the admin panel. Every request checks that the person is a signed-in, active
 * admin, then sends the browser straight to the file in the private Supabase bucket with a one-off link that works
 * for 2 minutes. The file never passes through this server (no Vercel size limit or bandwidth), and the admin
 * page's own link never expires: each view makes a fresh one.
 */
export async function GET(req: Request, ctx: RouteContext<"/api/admin/documents/[id]">) {
  const { id } = await ctx.params;
  const user = await currentUser();
  if (!user || !STAFF_ROLES.includes(user.role)) return new Response("Not allowed", { status: 403 });
  const db = supabaseAdmin();
  const { data: a } = await db.from("admins").select("data").eq("id", user.id).maybeSingle();
  if (!(a?.data as AdminUser | undefined)?.active) return new Response("Not allowed", { status: 403 });
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });

  const { data: doc } = await db.from("pro_documents").select("storage_path, file_name").eq("id", id).maybeSingle();
  if (!doc) return new Response("Not found", { status: 404 });
  const download = new URL(req.url).searchParams.get("download") === "1";
  const { data: link } = await db.storage.from(BUCKET).createSignedUrl(doc.storage_path as string, 120, download ? { download: String(doc.file_name) } : undefined);
  if (!link?.signedUrl) return new Response("Not found", { status: 404 });
  return new Response(null, { status: 302, headers: { Location: link.signedUrl, "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
}
