import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/gdrive/connect")({
  server: {
    handlers: {
      GET: async ({ request }) =>
        (await import("@/server/gdrive/routes")).connectStartHandler(request),
    },
  },
});
