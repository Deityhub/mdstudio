import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/gdrive/files/$id/download")({
  server: {
    handlers: {
      GET: async ({ request, params }) =>
        (await import("@/server/gdrive/routes")).filesDownloadHandler(request, params.id as string),
    },
  },
});
