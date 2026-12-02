import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/gdrive/destination/$documentId")({
  server: {
    handlers: {
      GET: async ({ request, params }) =>
        (await import("@/server/gdrive/routes")).destinationHandler(
          request,
          params.documentId as string,
        ),
    },
  },
});
