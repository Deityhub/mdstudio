import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/gdrive/files")({
  server: {
    handlers: {
      GET: async ({ request }) => (await import("@/server/gdrive/routes")).filesHandler(request),
    },
  },
});
