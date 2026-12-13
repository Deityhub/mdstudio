import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/gdrive/upload")({
  server: {
    handlers: {
      POST: async ({ request }) => (await import("@/server/gdrive/routes")).uploadHandler(request),
    },
  },
});
