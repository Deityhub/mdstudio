import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/gdrive/disconnect")({
  server: {
    handlers: {
      DELETE: async ({ request }) =>
        (await import("@/server/gdrive/routes")).disconnectHandler(request),
    },
  },
});
