import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/gdrive/destination/check")({
  server: {
    handlers: {
      GET: async ({ request }) =>
        (await import("@/server/gdrive/routes")).checkDestinationHandler(request),
    },
  },
});
