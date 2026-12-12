import { getLocale } from "next-intl/server";
import { getSession } from "@/lib/auth";
import { canManagePersonnel } from "@/modules/personnel/queries";
import { accountingSourceSchema } from "@/modules/wiki/lib/presentation-integration-model";
import { presentationRole } from "@/modules/wiki/presentation-access";
import { presentationAccountingData } from "@/modules/wiki/presentation-integration-queries";

const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return new Response(null, { status: 401, headers });
  const { id } = await params;
  if (!presentationRole(id, session.user)) return new Response(null, { status: 404, headers });
  if (!canManagePersonnel(session.user)) return new Response(null, { status: 403, headers });
  const query = new URL(request.url).searchParams;
  const source = accountingSourceSchema.safeParse({ year: Number(query.get("year")), metric: query.get("metric") });
  if (!source.success) return new Response(null, { status: 400, headers });
  const data = presentationAccountingData(source.data, await getLocale());
  return Response.json({ data }, { headers });
}
