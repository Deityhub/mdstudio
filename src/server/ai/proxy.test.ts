import { afterEach, describe, expect, it, vi } from "vitest";
import { proxyHandler } from "./proxy";

const makeReq = (body: unknown) =>
  new Request("http://localhost/api/ai/proxy", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AI proxyHandler", () => {
  it("rejects non-HTTPS and private/localhost targets", async () => {
    for (const url of [
      "http://localhost:11434/v1/chat/completions",
      "http://127.0.0.1:11434/v1/models",
      "https://localhost/v1/models",
      "https://192.168.1.10/v1/models",
      "https://10.0.0.1/v1/models",
      "https://169.254.169.254/latest/meta-data",
    ]) {
      const res = await proxyHandler(makeReq({ url, method: "GET" }));
      expect(res.status).toBe(400);
    }
  });

  it("forwards allowed headers and returns upstream response", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ id: "ok" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const res = await proxyHandler(
      makeReq({
        url: "https://integrate.api.nvidia.com/v1/chat/completions",
        method: "POST",
        headers: {
          Authorization: "Bearer nvapi-test",
          "Content-Type": "application/json",
          Cookie: "should-be-stripped=1",
        },
        body: JSON.stringify({ model: "meta/llama-3.1-8b-instruct" }),
      }),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: "ok" });
    const [, init] = fetchSpy.mock.calls[0]!;
    expect(init?.headers).toEqual({
      Authorization: "Bearer nvapi-test",
      "Content-Type": "application/json",
    });
  });
});
