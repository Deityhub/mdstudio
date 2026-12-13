import { z } from "zod";

const proxySchema = z.object({
  url: z.string().url(),
  method: z.enum(["GET", "POST"]).default("POST"),
  headers: z.record(z.string(), z.string()).optional(),
  body: z.string().optional(),
});

const ALLOWED_HEADERS = new Set([
  "accept",
  "anthropic-version",
  "authorization",
  "content-type",
  "x-api-key",
  "x-goog-api-key",
]);

function isPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    h === "localhost" ||
    h === "0.0.0.0" ||
    h === "::1" ||
    h.endsWith(".local") ||
    h.endsWith(".internal")
  )
    return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h))
    return true;
  const m = h.match(/^172\.(\d+)\./);
  if (m && Number(m[1]) >= 16 && Number(m[1]) <= 31) return true;
  return false;
}

/**
 * Stateless CORS-fallback proxy for HTTPS AI provider requests.
 * Never logs or persists API keys or prompt bodies.
 */
export async function proxyHandler(request: Request): Promise<Response> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const parsed = proxySchema.safeParse(raw);
  if (!parsed.success) return Response.json({ error: "Invalid proxy request." }, { status: 400 });

  let target: URL;
  try {
    target = new URL(parsed.data.url);
  } catch {
    return Response.json({ error: "Invalid target URL." }, { status: 400 });
  }

  if (
    target.protocol !== "https:" ||
    target.username ||
    target.password ||
    isPrivateHost(target.hostname)
  ) {
    return Response.json({ error: "Target URL is not allowed." }, { status: 400 });
  }

  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed.data.headers ?? {})) {
    if (ALLOWED_HEADERS.has(k.toLowerCase())) headers[k] = v;
  }

  try {
    const upstream = await fetch(target.toString(), {
      method: parsed.data.method,
      headers,
      ...(parsed.data.method === "POST" && parsed.data.body !== undefined
        ? { body: parsed.data.body }
        : {}),
      signal: request.signal,
    });
    const contentType = upstream.headers.get("content-type") ?? "application/json";
    return new Response(upstream.body, {
      status: upstream.status,
      headers: { "Content-Type": contentType },
    });
  } catch (error) {
    // Log the upstream failure server-side only (never the request body or headers,
    // which may contain API keys or prompt text). The client gets a generic 502.
    console.error(
      "AI proxy upstream error:",
      target.hostname,
      error instanceof Error ? error.message : String(error),
    );
    return Response.json({ error: "Could not reach AI provider." }, { status: 502 });
  }
}
