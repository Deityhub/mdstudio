-- 0017_drive_destinations_per_user.sql
-- Allow multiple users to remember their own Drive destination for the same shared draft.
drop index if exists google_drive_destinations_document;--> statement-breakpoint
create unique index if not exists google_drive_destinations_document
  on google_drive_destinations(document_id, user_id);
