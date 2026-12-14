# OpenPwd

Shared password vault for a non-profit running on Google Workspace. Members sign in with their
Workspace account, see the passwords of the organizations they belong to, and every reveal or
copy is recorded.

SvelteKit + TypeScript, Supabase (Postgres, Auth), Google Cloud KMS.

## Security model

- **Sign-in**: Google only, restricted to one Workspace domain. No password, no second secret.
- **Encryption**: every secret is encrypted by Google Cloud KMS. The server holds no key. It
  asks KMS to decrypt **as the signed-in member**, with that member's own Google access token,
  so Google decides who may decrypt (IAM on the key, normally granted to a Google group).
- **Audit**: a ciphertext leaves the database only through `reveal_entry()`, which writes the
  audit row in the same transaction. The `audit_log` table is append-only.
- **Database**: the browser never talks to Supabase. The server acts as the member, so
  row-level security applies to every query, and API roles can only read: all writes go
  through audited SQL functions.
- **Sessions**: the database only honours a token whose session still exists, was opened
  through Google, and is younger than `max_session_minutes` (2 hours by default). Signing out
  ends every session of the member at once, on every device, and an account removed from the
  Workspace loses everything within that window, because it can no longer pass the hourly
  Google sign-in that creates a fresh session.

What this does **not** protect against:

- A compromised application server can capture the secrets members open while the attacker is
  present, and can use a member's Google token until it expires (one hour). It cannot decrypt
  the database on its own.
- A hijacked Google account sees what that member could see. Enforce 2-step verification in
  the Workspace admin console.
- The audit log proves that an entry's secrets were released to a member, not which field
  they looked at: the field named in a log line is what the app asked for, and a member
  calling the API directly could ask for the whole entry under any label.
- Anyone with direct database ownership can disable the audit trigger. Cloud KMS Data Access
  logs are the independent record of decryptions.

## Local development

Needs Bun, Docker and the Supabase CLI.

```bash
bun install
supabase start
cp .env.example .env
bun run dev
```

Fill `.env` from `supabase status` (publishable key), `openssl rand -base64 32` (local key) and
any 12+ character dev password. `KMS_MODE=local` replaces KMS with a key from the environment
and enables a dev sign-in form; both are refused unless Supabase runs on localhost.

| Command             | What it runs                                      |
| ------------------- | ------------------------------------------------- |
| `bun run test`      | Unit tests (crypto, formatting, audit wording)    |
| `bun run test:db`   | pgTAP tests of access rules and the audit log     |
| `bun run check`     | Type checks                                       |
| `pre-commit run -a` | Every linter: SQL, workflows, code                |
| `bun run db:types`  | Regenerates `database.types.ts` after a migration |

## Production setup

### 1. Google Cloud

1. OAuth consent screen: user type **Internal**. This is the control that keeps every account
   outside the Workspace out. Add the scope `https://www.googleapis.com/auth/cloudkms`.
2. OAuth client (web): authorised redirect URI `https://<project>.supabase.co/auth/v1/callback`.
3. A KMS key, with encrypt and decrypt granted to the Google group of the members:

```bash
gcloud kms keyrings create openpwd --location europe-west1
```

```bash
gcloud kms keys create vault --keyring openpwd --location europe-west1 --purpose encryption
```

```bash
gcloud kms keys add-iam-policy-binding vault --keyring openpwd --location europe-west1 --member group:passwords@<domain> --role roles/cloudkms.cryptoKeyEncrypterDecrypter
```

4. Enable Data Access audit logs for Cloud KMS (IAM & Admin → Audit Logs).
5. Keep the OAuth client and the key in the **same project**, with the Cloud KMS API enabled
   there. Google does not document which project is billed for a call made with a member's
   token; this is the arrangement to test first.
6. In the Workspace admin console, check two settings that can block the flow: the session
   length for Google Cloud services (forces re-authentication) and API controls (if Google
   Cloud is restricted, mark internal apps as trusted).

The application has no Google Cloud credentials of its own and must never be given any.

### 2. Supabase

1. Create the project (EU region) and apply `supabase/migrations`.
2. Auth → Providers: enable Google with the OAuth client, **disable Email**.
3. Auth → URL configuration: site URL `https://<app-domain>`, redirect
   `https://<app-domain>/auth/callback`.
4. Auth → Hooks: enable "Before user created" with `public.hook_before_user_created`.
5. Set the allowed domain once, in the SQL editor:

```sql
insert into private.instance_settings (key, value) values ('allowed_email_domain', '<domain>');
```

Notes on the Free plan: a project with low activity for 7 days is paused, and there are no
backups. Session time-boxing in the dashboard is a paid feature; OpenPwd enforces its own
limit in the database, adjustable with the `max_session_minutes` setting (same table as the
allowed domain).

### 3. Deploy on Vercel

The application runs as one Node.js function with no state: all data lives in Supabase. It
is built and uploaded by the `deploy` workflow, so Vercel needs no access to the repository
and creates no preview deployment for pull requests.

- **GitHub** (repository settings → Secrets and variables → Actions): a secret `VERCEL_TOKEN`
  (a Vercel access token scoped to the team, with an expiry date) and two variables,
  `VERCEL_SCOPE` (the team slug) and `VERCEL_PROJECT` (the project name). The first run
  creates the project.
- **Function region** (Settings → Functions): the one closest to the Supabase project. Every
  request makes several database calls, and the default region is in the United States.
- **Domain** (Settings → Domains): `<app-domain>`, the one declared in Supabase.
- **Environment variables**, for the Production environment. None of them is a secret:

| Variable                   | Value                                                                   |
| -------------------------- | ----------------------------------------------------------------------- |
| `SUPABASE_URL`             | `https://<project>.supabase.co`                                         |
| `SUPABASE_PUBLISHABLE_KEY` | The publishable key. Never the secret key.                              |
| `ALLOWED_GOOGLE_DOMAIN`    | The Workspace domain                                                    |
| `KMS_MODE`                 | `google`                                                                |
| `KMS_KEY_NAME`             | `projects/<p>/locations/europe-west1/keyRings/openpwd/cryptoKeys/vault` |

- **Health**: `/healthz` answers 200 only when the database does. Point an uptime monitor at
  it.
- **Rate limiting**: add a Vercel Firewall rate-limit rule on the whole site. A request with a
  forged but well-formed session cookie costs one call to Supabase Auth before it is refused.
- **Backups**: the database is the only state, and the Free plan keeps no copy of it. The
  `backup` workflow stores an encrypted dump every night: set it up as described in "Backups"
  below, or use Supabase backups (paid plans). A dump holds ciphertext only; it is useless
  without KMS, and the KMS key is useless without the dump, so never delete the key.

The host is part of what you trust: decrypted secrets pass through the function's memory each
time a member opens one (see "A compromised application server" above).

### Continuous deployment

A push to `main` runs `quality` (linters, unit and database tests, build), and `deploy`
publishes that commit to Vercel once it has passed. Database migrations are applied by the
Supabase GitHub integration (Project settings → Integrations → GitHub, deploy to production on
`main`). The two are not ordered, so a migration must stay compatible with the previous
application version: add first, remove in a later release.

`security` scans dependencies and secrets on every push and weekly.

### Backups

Every night, and on demand with `gh workflow run backup`, the `backup` workflow dumps the
database with `pg_dump`, encrypts the dump with [age](https://age-encryption.org) and uploads
it to a Cloud Storage bucket, which deletes it after 90 days.

A dump holds the application's tables (`public`, `private`) and the members' accounts
(`auth.users`, `auth.identities`). The secrets in it are KMS ciphertext, but member emails,
entry titles, usernames, URLs and the audit log are readable. So it is encrypted on the runner,
for a key that only the operator holds, and it is never stored as a workflow artifact.

What the workflow is trusted with:

- **A database password**, the only one that exists outside Supabase. It belongs to a role
  that reads every table and can write nothing. Reading this way goes around row-level
  security and leaves no line in the audit log: whoever steals it can copy what a dump holds,
  but can neither decrypt a secret nor change a row. It is a secret of a GitHub environment
  that only `main` can use, and the dump is the only step that receives it.
- **No storage key**: the run signs in to Google Cloud with the short-lived token GitHub
  issues to it, and may only add objects. It cannot read, replace or delete a dump.
- **No decryption key**: the repository holds the public key only.

Set it up once:

1. Create the key pair with `age-keygen -o openpwd-backup.key`, and commit the public key it
   prints (`age1…`) as a line of `.github/backup-recipients.txt`. Keep the file somewhere
   that survives the loss of your computer, and not in OpenPwd: without it no backup can be
   read.
2. Create the read-only role, in the Supabase SQL editor:

```sql
create role backup login bypassrls password '<a long random password>';
grant pg_read_all_data to backup;
```

3. Create the bucket and let the workflow add objects to it, in the project of the KMS key or
   any other:

```bash
echo '{"rule": [{"action": {"type": "Delete"}, "condition": {"age": 90}}]}' > lifecycle.json
gcloud storage buckets create gs://<bucket> --location europe-west1 --lifecycle-file lifecycle.json --uniform-bucket-level-access --public-access-prevention
gcloud iam workload-identity-pools create github --location global
gcloud iam workload-identity-pools providers create-oidc openpwd --location global --workload-identity-pool github --issuer-uri https://token.actions.githubusercontent.com --attribute-mapping google.subject=assertion.sub --attribute-condition "assertion.repository == '<owner>/<repository>'"
gcloud storage buckets add-iam-policy-binding gs://<bucket> --role roles/storage.objectCreator --member principal://iam.googleapis.com/projects/<project-number>/locations/global/workloadIdentityPools/github/subject/repo:<owner>/<repository>:environment:backup
```

4. In the GitHub repository settings, create an environment named `backup` whose deployment
   branches are limited to `main`, then fill it. The database URL is the **session pooler**
   connection string of the Supabase project (GitHub runners have no IPv6), with the user
   `backup.<project>` and its password:

```bash
gh secret set BACKUP_DATABASE_URL --env backup
gh variable set BACKUP_BUCKET --env backup --body <bucket>
gh variable set BACKUP_WORKLOAD_IDENTITY_PROVIDER --env backup --body projects/<project-number>/locations/global/workloadIdentityPools/github/providers/openpwd
```

5. Start a run by hand and restore it locally, as below. A backup that was never restored is
   a hope, not a backup.

GitHub emails a failed scheduled run to whoever last edited the schedule, and stops the
schedules of a public repository after 60 days without a commit: `gcloud storage ls --long
gs://<bucket>` shows whether last night's dump is there.

#### Restoring

Download a dump and decrypt it:

```bash
gcloud storage cp gs://<bucket>/openpwd-<date>.tar.gz.age .
mkdir restore
age --decrypt --identity openpwd-backup.key openpwd-<date>.tar.gz.age | tar --extract --gzip --directory restore
```

`restore/data.sql` holds the rows, `restore/migrations.txt` the migrations that were applied
when it was taken, and `restore/schema.sql` the schema as it was, for reference: the schema is
always rebuilt from `supabase/migrations`.

**Into a local database**, to check a backup or to read old data. This erases the local
database:

```bash
supabase start
supabase db reset --no-seed --version "$(tail -n 1 restore/migrations.txt)"
docker exec --interactive supabase_db_OpenPwd psql --username postgres --dbname postgres --single-transaction --set ON_ERROR_STOP=1 < restore/data.sql
```

The rows are then visible in Studio. The local application cannot open the secrets: they are
still encrypted with the production KMS key.

**Into a new Supabase project**, when production is lost:

1. Create the project as in "2. Supabase" above, without step 5: the settings come back with
   the data. Apply the migrations up to the last one listed in `restore/migrations.txt`.
2. Load the data with the `postgres` connection string of the new project:

```bash
psql --single-transaction --set ON_ERROR_STOP=1 --file restore/data.sql '<connection string>'
```

3. Replace the redirect URI of the Google OAuth client with the new project's, set
   `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in Vercel and deploy again.
4. Create the `backup` role again and update `BACKUP_DATABASE_URL`.

Members keep their accounts, organizations and history, and sign in again: sessions are not
part of a dump.

## Importing existing passwords

Each organization has an **Import** page: paste a table copied from a document or spreadsheet
(or CSV text), check the preview, import. Columns in order are title, website, username,
password, note; with a header row the order is free and any other column becomes a secret
field. Nothing is written unless every row is valid.

After importing, delete the source document including its version history, and change the
passwords it contained: everyone who could open the document still knows them.

## Access model

| Role   | Passwords   | Members                   | Audit log |
| ------ | ----------- | ------------------------- | --------- |
| member | read, write | see, leave                | no        |
| admin  | read, write | add, remove, change roles | read      |
| owner  | read, write | same, and manage owners   | read      |

An organization can point at its own KMS key (`organizations.kms_key_name`, set in SQL); by
default all organizations share `KMS_KEY_NAME`, and separation between them is enforced by the
database. Each entry records the key that encrypted it and keeps it when edited, so changing
either setting only applies to entries created afterwards. The exception is an entry written
on the default key before this was recorded: it follows `KMS_KEY_NAME` until its next edit.
Never delete a key that still has entries.

### Removing someone

Remove the person from each organization on its Members page first. Deleting an account in
Supabase Auth is refused while it is still a member, so that no organization loses its last
owner, or a member, without a line in the audit log. A sole owner cannot be removed: promote
another member to owner first.
