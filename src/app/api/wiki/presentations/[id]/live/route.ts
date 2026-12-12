import { z } from "zod";
import { getSession } from "@/lib/auth";
import { liveCameraSchema, liveSessionCodeSchema, liveSnapshotSchema, liveStepIndexSchema } from "@/modules/wiki/lib/live-session";
import { publishPresentationLivePosition, startPresentationLiveSession, stopPresentationLiveSession } from "@/modules/wiki/presentation-live-actions";

const commandSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start"), stepIndex: liveStepIndexSchema.default(0), snapshot: liveSnapshotSchema.optional(), camera: liveCameraSchema.nullable().optional() }),
  z.object({ action: z.literal("publish"), code: liveSessionCodeSchema, stepIndex: liveStepIndexSchema, camera: liveCameraSchema.nullable().optional() }),
  z.object({ action: z.literal("stop"), code: liveSessionCodeSchema }),
]);

const MAX_LIVE_REQUEST_BYTES = 4_000_000;
async function readBoundedBody(request: Request): Promise<string | null> {
  if (Number(request.headers.get("content-length")) > MAX_LIVE_REQUEST_BYTES) return null;
  const reader = request.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let bytes = 0, body = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) return body + decoder.decode();
    bytes += value.byteLength;
    if (bytes > MAX_LIVE_REQUEST_BYTES) { await reader.cancel(); return null; }
    body += decoder.decode(value, { stream: true });
  }
}

/** The actions retain the host/code ownership checks; transport does not depend on a page. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!await getSession()) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (request.headers.get("sec-fetch-site") === "cross-site") return Response.json({ error: "Forbidden" }, { status: 403 });
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    return Response.json({ error: "JSON required" }, { status: 415 });
  }
  try {
    const body = await readBoundedBody(request);
    if (body === null) return Response.json({ error: "Live session request too large" }, { status: 413 });
    const command = commandSchema.parse(JSON.parse(body));
    const { id: presentationId } = await params;
    if (command.action === "start") return Response.json(await startPresentationLiveSession({ presentationId, stepIndex: command.stepIndex, snapshot: command.snapshot, camera: command.camera }));
    if (command.action === "publish") return Response.json(await publishPresentationLivePosition({ presentationId, code: command.code, stepIndex: command.stepIndex, camera: command.camera }));
    return Response.json(await stopPresentationLiveSession({ presentationId, code: command.code }));
  } catch (error) {
    if (error instanceof z.ZodError || error instanceof SyntaxError) {
      return Response.json({ error: "Invalid live session request" }, { status: 400 });
    }
    return Response.json({ error: "Live session request failed" }, { status: 500 });
  }
}
