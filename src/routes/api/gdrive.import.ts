import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/gdrive/import")({
  server: {
    handlers: {
      POST: async ({ request }) => (await import("@/server/gdrive/routes")).importHandler(request),
    },
  },
});
