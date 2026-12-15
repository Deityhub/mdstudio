-- 0018_github_token_refresh.sql
-- GitHub user access tokens expire after 8 hours and are renewed with a refresh token that
-- expires after 6 months unused. Keep the sealed refresh token and both expiries beside the
-- access token; NULL means the token never expires (a connection made before this change).
ALTER TABLE `github_connections` ADD `refresh_token_sealed` text;--> statement-breakpoint
ALTER TABLE `github_connections` ADD `token_expires_at` integer;--> statement-breakpoint
ALTER TABLE `github_connections` ADD `refresh_token_expires_at` integer;