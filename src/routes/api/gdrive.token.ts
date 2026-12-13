import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/gdrive/token")({
  server: {
    handlers: {
      GET: async ({ request }) => (await import("@/server/gdrive/routes")).tokenHandler(request),
    },
  },
});
