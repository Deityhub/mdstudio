-- 0016_google_drive.sql
-- Google Drive connection + remembered save destinations.
create table if not exists google_drive_connections (
  user_id text not null primary key references users(id) on delete cascade,
  drive_user_id text not null,
  email text not null,
  scope text not null,
  token_sealed text not null,
  created_at integer not null,
  updated_at integer not null
);--> statement-breakpoint
create table if not exists google_drive_destinations (
  user_id text not null references users(id) on delete cascade,
  document_id text not null,
  drive_file_id text not null,
  folder_id text not null,
  folder_name text not null,
  file_name text not null,
  web_view_link text not null,
  saved_at integer not null
);--> statement-breakpoint
create unique index if not exists google_drive_destinations_document
  on google_drive_destinations(document_id);--> statement-breakpoint
create index if not exists idx_google_drive_destinations_user
  on google_drive_destinations(user_id);
