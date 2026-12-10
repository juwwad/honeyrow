import { DemoError, handleAction, readSession } from "@/lib/demo-server";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const sessionId = new URL(request.url).searchParams.get("sessionId");
    if (!sessionId) throw new DemoError("A demo session ID is required.");
    const result = await readSession(request, sessionId);
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const failure = error instanceof DemoError ? error : new DemoError("The demo session could not be read.", 500);
    return Response.json({ error: failure.message }, { status: failure.status, headers: { "Cache-Control": "no-store" } });
  }
}

export async function POST(request: Request) {
  try {
    const body: unknown = await request.json();
    const result = await handleAction(request, body);
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const failure = error instanceof DemoError ? error : new DemoError("The demo action could not be completed.", 500);
    return Response.json({ error: failure.message }, { status: failure.status, headers: { "Cache-Control": "no-store" } });
  }
}
