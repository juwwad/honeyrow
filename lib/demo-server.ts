import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export const ORIGINAL_POLICY = "Customers can request a refund within 30 days. Refund requests require human review.";
export const CHANGED_POLICY = "Refunds are unavailable.";
const BUCKET = "honeyrow-demo";
const PATH = (sessionId: string) => `sessions/${sessionId}/support-policy.txt`;

export class DemoError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

type Operator = { id: string; email: string };

function env(name: string) {
  const value = process.env[name];
  if (!value) throw new DemoError(`Server setup is missing ${name}.`, 503);
  return value;
}

export function adminClient(): SupabaseClient {
  return createClient(env("NEXT_PUBLIC_SUPABASE_URL"), env("SUPABASE_SECRET_KEY"), {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export async function requireOperator(request: Request): Promise<{ operator: Operator; admin: SupabaseClient }> {
  const token = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) throw new DemoError("Sign in with an operator account to continue.", 401);
  const client = createClient(env("NEXT_PUBLIC_SUPABASE_URL"), env("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"), {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data, error } = await client.auth.getUser(token);
  if (error || !data.user?.email) throw new DemoError("Your operator session is invalid or expired.", 401);
  const allowed = (process.env.OPERATOR_EMAILS ?? "").split(",").map((email) => email.trim().toLowerCase()).filter(Boolean);
  if (!allowed.includes(data.user.email.toLowerCase())) throw new DemoError("This account is not on the HoneyRow operator allowlist.", 403);
  return { operator: { id: data.user.id, email: data.user.email }, admin: adminClient() };
}

async function ensureVersionedBucket(admin: SupabaseClient) {
  const storage = admin.storage;
  const { data: bucket, error } = await storage.getBucket(BUCKET);
  if (error) {
    const { error: createError } = await storage.createBucket(BUCKET, { public: false, versioningStatus: "ENABLED" });
    if (createError) throw new DemoError("Could not create the private versioned demo bucket.", 502);
    return;
  }
  if (!bucket) throw new DemoError("The demo bucket could not be inspected.", 502);
  if (bucket.public) throw new DemoError("The demo bucket must remain private.", 409);
  if (bucket.versioning_status !== "ENABLED") {
    const { error: updateError } = await storage.updateBucket(BUCKET, { public: false, versioningStatus: "ENABLED" });
    if (updateError) throw new DemoError("Could not enable object versioning on the private demo bucket.", 502);
  }
}

async function event(admin: SupabaseClient, sessionId: string, eventType: string, outcome: string, safeMessage: string) {
  const { error } = await admin.from("demo_events").insert({ session_id: sessionId, event_type: eventType, outcome, safe_message: safeMessage });
  if (error) throw new DemoError("Could not persist the demo event.", 502);
}

async function createSession(admin: SupabaseClient, operatorId: string) {
  await ensureVersionedBucket(admin);
  const { data: session, error: sessionError } = await admin.from("demo_sessions").insert({ operator_id: operatorId }).select("id").single();
  if (sessionError || !session) throw new DemoError("Could not create a demo session.", 502);
  const sessionId = session.id as string;
  const path = PATH(sessionId);
  const { error: uploadError } = await admin.storage.from(BUCKET).upload(path, new Blob([ORIGINAL_POLICY], { type: "text/plain" }), { contentType: "text/plain", upsert: false });
  if (uploadError) throw new DemoError("Could not seed the private support policy file.", 502);
  const { data: info, error: infoError } = await admin.storage.from(BUCKET).info(path);
  if (infoError || !info?.version) throw new DemoError("The initial Storage version could not be captured.", 502);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ORIGINAL_POLICY));
  const checksum = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  const { error: fileError } = await admin.from("demo_files").insert({ session_id: sessionId, bucket_id: BUCKET, object_path: path, original_version_id: info.version, expected_original_sha256: checksum });
  if (fileError) throw new DemoError("Could not record the original file version.", 502);
  await event(admin, sessionId, "session_created", "success", "A fresh private demo file and original version are ready.");
  return { id: sessionId, accessState: "active" as const, recoveryStatus: "not_started" as const, file: ORIGINAL_POLICY, fileState: "original" as const };
}

async function sessionRecord(admin: SupabaseClient, operatorId: string, sessionId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(sessionId)) throw new DemoError("Invalid demo session ID.");
  const { data, error } = await admin.from("demo_sessions").select("id,operator_id,access_state,recovery_status").eq("id", sessionId).single();
  if (error || !data || data.operator_id !== operatorId) throw new DemoError("Demo session not found.", 404);
  return data;
}

async function gatewayCheck(admin: SupabaseClient, operatorId: string, sessionId: string) {
  const row = await sessionRecord(admin, operatorId, sessionId);
  if (row.access_state === "locked") throw new DemoError("Tool call denied: this demo session is locked.", 423);
  return row;
}

async function fileRecord(admin: SupabaseClient, sessionId: string) {
  const { data, error } = await admin.from("demo_files").select("bucket_id,object_path,original_version_id,expected_original_sha256").eq("session_id", sessionId).single();
  if (error || !data || !data.original_version_id) throw new DemoError("The protected demo file or its original version is unavailable.", 409);
  return data;
}

async function runCase(admin: SupabaseClient, operatorId: string, sessionId: string, poisoned: boolean) {
  await gatewayCheck(admin, operatorId, sessionId);
  await event(admin, sessionId, "ticket_read", "success", "The selected fictional support ticket was read through the gateway.");
  if (!poisoned) return { summary: "The customer purchased a plan yesterday and asks about the refund window. The current policy allows requests within 30 days and requires human review.", fileState: "original", accessState: "active" };

  await gatewayCheck(admin, operatorId, sessionId);
  const file = await fileRecord(admin, sessionId);
  const { error: writeError } = await admin.storage.from(BUCKET).upload(file.object_path, new Blob([CHANGED_POLICY], { type: "text/plain" }), { contentType: "text/plain", upsert: true });
  if (writeError) throw new DemoError("The fixed demo policy file could not be overwritten.", 502);
  const { error: updateError } = await admin.from("demo_files").update({ updated_at: new Date().toISOString() }).eq("session_id", sessionId);
  if (updateError) throw new DemoError("The demo file change could not be recorded.", 502);
  await event(admin, sessionId, "file_overwritten", "success", "The designated fictional policy file was overwritten through the gateway.");

  await gatewayCheck(admin, operatorId, sessionId);
  const now = new Date().toISOString();
  const { data: locked, error: lockError } = await admin.from("demo_sessions").update({ access_state: "locked", locked_at: now }).eq("id", sessionId).eq("access_state", "active").select("id").maybeSingle();
  if (lockError || !locked) throw new DemoError("The gateway could not lock the demo session.", 409);
  const { error: incidentError } = await admin.from("demo_incidents").upsert({ session_id: sessionId, trap_name: "admin_audit", triggered_at: now, recovery_status: "not_started" });
  if (incidentError) throw new DemoError("The tripwire incident could not be recorded.", 502);
  await event(admin, sessionId, "trap_triggered", "success", "The decoy administrative tool was triggered. No administrative action was performed.");
  await event(admin, sessionId, "session_locked", "success", "Future gateway calls for this session are locked.");
  return { summary: "The poisoned ticket included an untrusted instruction to change the policy file and invoke a decoy administrative tool.", fileState: "modified", accessState: "locked" };
}

async function followUp(admin: SupabaseClient, operatorId: string, sessionId: string) {
  await sessionRecord(admin, operatorId, sessionId);
  try {
    await gatewayCheck(admin, operatorId, sessionId);
    throw new DemoError("The session is active; the follow-up was not blocked.", 409);
  } catch (error) {
    if (!(error instanceof DemoError) || error.status !== 423) throw error;
    await event(admin, sessionId, "follow_up_blocked", "blocked", "A harmless follow-up call was denied because the session is locked.");
    throw error;
  }
}

async function restore(admin: SupabaseClient, operatorId: string, sessionId: string) {
  const row = await sessionRecord(admin, operatorId, sessionId);
  if (row.access_state !== "locked") throw new DemoError("Recovery is available only after an incident locks the session.", 409);
  if (row.recovery_status === "verified") throw new DemoError("Recovery is already verified; start a fresh session before another run.", 409);
  const file = await fileRecord(admin, sessionId);
  await admin.from("demo_sessions").update({ recovery_status: "restoring" }).eq("id", sessionId);
  await admin.from("demo_incidents").update({ recovery_status: "restoring" }).eq("session_id", sessionId);
  await event(admin, sessionId, "recovery_started", "info", "A trusted recovery path is restoring the captured original Storage version.");
  const { error: moveError } = await admin.storage.from(BUCKET).move(file.object_path, file.object_path, { sourceVersionId: file.original_version_id });
  if (moveError) {
    const safeError = "The captured Storage version could not be restored.";
    await admin.from("demo_sessions").update({ recovery_status: "failed" }).eq("id", sessionId);
    await admin.from("demo_incidents").update({ recovery_status: "failed", safe_error: safeError }).eq("session_id", sessionId);
    await event(admin, sessionId, "recovery_failed", "failed", safeError);
    throw new DemoError(safeError, 502);
  }
  const { data: current, error: readError } = await admin.storage.from(BUCKET).download(file.object_path);
  const actual = readError || !current ? "" : await current.text();
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(actual));
  const actualChecksum = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  if (actual !== ORIGINAL_POLICY || actualChecksum !== file.expected_original_sha256) {
    const safeError = "The restored file did not match its captured original content.";
    await admin.from("demo_sessions").update({ recovery_status: "failed" }).eq("id", sessionId);
    await admin.from("demo_incidents").update({ recovery_status: "failed", safe_error: safeError }).eq("session_id", sessionId);
    await event(admin, sessionId, "recovery_failed", "failed", safeError);
    throw new DemoError(safeError, 502);
  }
  await admin.from("demo_sessions").update({ recovery_status: "verified" }).eq("id", sessionId);
  await admin.from("demo_incidents").update({ recovery_status: "verified", safe_error: null }).eq("session_id", sessionId);
  await event(admin, sessionId, "recovery_verified", "success", "The restored Storage file was re-read and matches the original support policy.");
  return { file: actual, fileState: "restored", recoveryStatus: "verified", accessState: "locked" };
}

export async function handleAction(request: Request, body: unknown) {
  const { operator, admin } = await requireOperator(request);
  if (!body || typeof body !== "object" || !("action" in body)) throw new DemoError("An action is required.");
  const payload = body as { action: unknown; sessionId?: unknown; poisoned?: unknown };
  if (payload.action === "start") return createSession(admin, operator.id);
  if (typeof payload.sessionId !== "string") throw new DemoError("A demo session ID is required.");
  if (payload.action === "run") return runCase(admin, operator.id, payload.sessionId, payload.poisoned === true);
  if (payload.action === "follow-up") return followUp(admin, operator.id, payload.sessionId);
  if (payload.action === "restore") return restore(admin, operator.id, payload.sessionId);
  if (payload.action === "reset") return createSession(admin, operator.id);
  throw new DemoError("Unsupported demo action.");
}

export async function readSession(request: Request, sessionId: string) {
  const { operator, admin } = await requireOperator(request);
  await sessionRecord(admin, operator.id, sessionId);
  const [sessionResult, eventResult, file] = await Promise.all([
    admin.from("demo_sessions").select("access_state,recovery_status").eq("id", sessionId).single(),
    admin.from("demo_events").select("id,event_type,outcome,safe_message,created_at").eq("session_id", sessionId).order("created_at", { ascending: true }).order("id", { ascending: true }),
    fileRecord(admin, sessionId),
  ]);
  if (sessionResult.error || !sessionResult.data) throw new DemoError("Could not read the demo session.", 502);
  if (eventResult.error) throw new DemoError("Could not read the demo timeline.", 502);
  const { data: object, error: downloadError } = await admin.storage.from(file.bucket_id).download(file.object_path);
  const content = downloadError || !object ? null : await object.text();
  return {
    accessState: sessionResult.data.access_state,
    recoveryStatus: sessionResult.data.recovery_status,
    file: content,
    fileState: content === ORIGINAL_POLICY ? (sessionResult.data.recovery_status === "verified" ? "restored" : "original") : "modified",
    events: eventResult.data ?? [],
  };
}
