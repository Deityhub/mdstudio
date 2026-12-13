import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/gdrive/connection")({
  server: {
    handlers: {
      GET: async ({ request }) => (await import("@/server/gdrive/routes")).statusHandler(request),
    },
  },
});
