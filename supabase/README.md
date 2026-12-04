# Villicus shared farm accounts

Villicus uses Supabase Auth and farm workspaces. A user can own multiple farms and join multiple farms. Every member has full read/write access to the complete farm snapshot, including ledger, bank, partner, harvest/yield, inventory, livestock, and attached records. Farm owners can invite partners; members can edit farm records but cannot invite others. Row-level security checks membership for every farm and snapshot read, and snapshot writes go through a revision-checked SQL function.

## Enable a project

1. Create a Supabase project and enable email/password sign-in in Authentication.
2. Run the migrations in order in the project's SQL editor:
   - `migrations/202611210001_farm_snapshots.sql`
   - `migrations/202612040001_shared_farms.sql`
3. Confirm the migration completed successfully before updating client devices. The second migration preserves the existing `farm_snapshots` table and copies each existing user's snapshot into that user's first owner farm; it does not delete the old snapshot.
4. This repository's app already has its project URL and publishable key in `cloud-sync.js`. For another Supabase project, replace those two values with that project's URL and publishable key before building. Never use a secret or service-role key in the client.
5. Sign in. Choose an existing farm, create a farm by explicitly uploading the records on this device, or join using a one-time invitation code.

The publishable client key is public by design; row-level security and authenticated SQL functions protect farm records. Invitation codes are random, one-use, expire after seven days, and are stored as SHA-256 hashes. Email invitations are restricted to the specified confirmed account email and open the device's email app with the code; the user must send that message. General share codes can be sent by any channel. Anyone who accepts an invitation receives full read/write access to every record in that farm.

The auth session is stored only on the device and excluded from farm backups and snapshots. Farm profile settings that affect display and regional advice are synced with the snapshot. Legacy AI-key fields are not used or synced.

The project URL and publishable key are configured in the app, but the client cannot change database schemas. For an existing cloud-sync installation, apply the shared-farms migration in the Supabase SQL Editor before updating clients. No database-admin credential is stored in this repository.
