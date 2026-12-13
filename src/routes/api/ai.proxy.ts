import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/ai/proxy")({
  server: {
    handlers: {
      POST: async ({ request }) => (await import("@/server/ai/proxy")).proxyHandler(request),
    },
  },
});
