import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/gdrive/callback")({
  server: {
    handlers: {
      GET: async ({ request }) =>
        (await import("@/server/gdrive/routes")).connectCallbackHandler(request),
    },
  },
});
