# Villicus cloud accounts

Cloud accounts use Supabase Auth and a single private farm snapshot per account. The browser sends a revision number with each write; the database rejects stale revisions so a second device cannot silently overwrite newer farm data. Farm state, regional profile settings, and crop tracker records are included in the snapshot.

## Enable a project

1. Create a Supabase project and enable email/password sign-in in Authentication.
2. Run `migrations/202611210001_farm_snapshots.sql` in the project's SQL editor.
3. In Villicus, open **Settings → Account & Cloud Sync** and enter the project URL and publishable (or legacy anon) key.
4. Sign in, then choose **Sync Now**. When a cloud farm already exists, choose **Use Cloud Copy** or **Replace Cloud Copy** explicitly.

The publishable client key is public by design; row-level security and the authenticated SQL function protect farm records. The auth session is stored only on the device and is excluded from farm backups and farm snapshots. Farm profile settings that affect display and regional advice are synced with the farm snapshot. Legacy AI-key fields from older app versions are not used or synced.

This repository contains the client and database schema only. A Supabase project must be created and configured before sign-up or cloud sync can succeed.
