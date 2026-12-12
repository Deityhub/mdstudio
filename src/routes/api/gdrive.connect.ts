import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/gdrive/connect")({
  server: {
    handlers: {
      POST: async ({ request }) => (await import("@/server/gdrive/routes")).connectHandler(request),
    },
  },
});
