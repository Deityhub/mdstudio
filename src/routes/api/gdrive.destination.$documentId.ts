import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/gdrive/destination/$documentId")({
  server: {
    handlers: {
      GET: async ({ request, params }) =>
        (await import("@/server/gdrive/routes")).destinationHandler(
          request,
          params.documentId as string,
        ),
      DELETE: async ({ request, params }) =>
        (await import("@/server/gdrive/routes")).removeDestinationHandler(
          request,
          params.documentId as string,
        ),
      POST: async ({ request, params }) =>
        (await import("@/server/gdrive/routes")).recordDestinationHandler(
          request,
          params.documentId as string,
        ),
    },
  },
});
