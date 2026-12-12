import { z } from "zod";
import { getSession } from "@/lib/auth";
import { PresentationAccessError } from "@/modules/wiki/presentation-access";
import { changeWorkshop, getWorkshopState, getWorkshopSummary, WorkshopConflictError } from "@/modules/wiki/presentation-workshop";
import { workshopIdSchema } from "@/modules/wiki/presentation-workshop-validation";

type RouteContext = { params: Promise<{ id: string }> };
const MAX_REQUEST_BYTES = 8192;

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
}

function errorResponse(error: unknown) {
  if (error instanceof PresentationAccessError) return json({ error: "access" }, 403);
  if (error instanceof WorkshopConflictError) return json({ error: "changed" }, 409);
  if (error instanceof z.ZodError || error instanceof SyntaxError) return json({ error: "invalid" }, 400);
  return json({ error: "failed" }, 500);
}

async function readBody(request: Request) {
  if (Number(request.headers.get("content-length")) > MAX_REQUEST_BYTES) return null;
  const reader = request.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let bytes = 0;
  let body = "";
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) return body + decoder.decode();
    bytes += chunk.value.byteLength;
    if (bytes > MAX_REQUEST_BYTES) {
      await reader.cancel();
      return null;
    }
    body += decoder.decode(chunk.value, { stream: true });
  }
}

export async function GET(request: Request, { params }: RouteContext) {
  const session = await getSession();
  if (!session) return json({ error: "access" }, 401);
  try {
    const id = workshopIdSchema.parse((await params).id);
    const search = new URL(request.url).searchParams;
    if (search.get("summary") === "1") return json(getWorkshopSummary(id, session.user));
    const round = workshopIdSchema.optional().parse(search.get("round") ?? undefined);
    return json(getWorkshopState(id, session.user, round));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request, { params }: RouteContext) {
  const session = await getSession();
  if (!session) return json({ error: "access" }, 401);
  if (request.headers.get("sec-fetch-site") === "cross-site") return json({ error: "access" }, 403);
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    return json({ error: "invalid" }, 415);
  }
  try {
    const body = await readBody(request);
    if (body === null) return json({ error: "invalid" }, 413);
    const id = workshopIdSchema.parse((await params).id);
    const round = workshopIdSchema.optional().parse(new URL(request.url).searchParams.get("round") ?? undefined);
    changeWorkshop(id, session.user, JSON.parse(body));
    return json(getWorkshopState(id, session.user, round));
  } catch (error) {
    return errorResponse(error);
  }
}
