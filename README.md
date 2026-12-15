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
  audit row in the same transaction, or in the backup an owner downloads, which is recorded the
  same way. The `audit_log` table is append-only.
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
  owners of each organization download its backup from the application: see "Backups" below.
  A backup holds ciphertext only; it is useless without KMS, and the KMS key is useless
  without the backup, so never delete the key.

The host is part of what you trust: decrypted secrets pass through the function's memory each
time a member opens one (see "A compromised application server" above).

### Continuous deployment

A push to `main` runs `quality` (linters, unit and database tests, build), and `deploy`
publishes that commit to Vercel once it has passed. Database migrations are applied by the
Supabase GitHub integration (Project settings → Integrations → GitHub, deploy to production on
`main`). The two are not ordered, so a migration must stay compatible with the previous
application version: add first, remove in a later release.

`security` scans dependencies and secrets on every push and weekly.

## Importing existing passwords

Each organization has an **Import** page with two ways in:

- **A table**: paste a table copied from a document or spreadsheet (or CSV text), check the
  preview, import. Columns in order are title, website, username, password, note; with a
  header row the order is free and any other column becomes a secret field.
- **Free text**: paste notes as they are, one password per paragraph or per line. Labelled
  lines (`login: …`, `mot de passe : …`) are read as such and the rest is guessed from what it
  looks like, then every entry is shown in an editable form to correct before importing. A
  password that had to be picked among unlabelled words must be confirmed one by one. The
  guessing runs in the browser: the pasted text itself is never sent, only the reviewed
  entries.

Nothing is written unless every entry is valid. An import sent twice (a timeout, a lost
connection) saves each entry once.

After importing, delete the source document including its version history, and change the
passwords it contained: everyone who could open the document still knows them.

## Backups

The application holds no database credential, so nothing can copy the database on a schedule.
A backup is a file that an owner downloads from the **Backup** page of an organization, and it
only exists if someone takes it: the page shows when the last one was taken, and a recurring
reminder in the owners' calendar does the rest.

The file holds every entry of the organization (title, website, username, and the secrets as
KMS ciphertext, with their earlier versions) and the list of its members and invites. The
audit log is not in it.

- The secrets in it can only be opened with the KMS key, by a member of the Google group that
  may use it. Titles, usernames, websites and member emails are readable: keep the file where
  only owners can reach it.
- Only an owner can download it, because it releases every ciphertext at once, past the limit
  on secrets opened per minute. Each download is a line in the audit log, listed with the
  passwords opened, and is announced in Slack when notifications are on, whichever setting is
  chosen.

### Restoring

On the same page, choose a backup file. The entries of the file that no longer exist are put
back as they were, each with a line in the audit log. An entry that still exists is never
changed: to return one to the state of a backup, delete it first.

A large backup is sent in several parts. If a restore stops halfway, start it again: what is
already back is left as it is.

The page asks for a confirmation before restoring the backup of another organization, since
its passwords become readable by the members of the one they are restored into.

When the database itself is lost:

1. Create a new project as in "2. Supabase" above and point the application at it. Keep the
   same KMS key: the backup cannot be opened with another one.
2. Each owner signs in and creates their organization again.
3. If the organization had its own KMS key, set `organizations.kms_key_name` again in SQL
   before anything else. The restored entries keep their key either way, but new ones would
   be encrypted with the default key. The Backup page says so when the file names a key that
   the organization does not use.
4. Each owner restores the file of their organization there. The page asks to confirm, since
   the new organization is not the one the backup was made from.
5. Add the members again. Choosing the file on the Backup page lists who they were.

## Access model

| Role   | Passwords   | Members                   | Audit log |
| ------ | ----------- | ------------------------- | --------- |
| member | read, write | see, leave                | no        |
| admin  | read, write | add, remove, change roles | read      |
| owner  | read, write | same, and manage owners   | read      |

An owner can open an organization to **everyone who signs in** (at creation, or later in
Settings): accounts that exist are added at once, new ones at their first sign-in, all as
members. Keep it for passwords the whole Workspace may see. Switching it off keeps the members
it brought in; someone removed from the organization is not brought back by switching it on
again, only by adding them on the Members page. Joining is recorded in the audit log, and
opening a password still requires being in the Google group of the key. Any member can create
such an organization, so the list shows who created each one.

Owners alone can download and restore a backup.

An organization can point at its own KMS key (`organizations.kms_key_name`, set in SQL); by
default all organizations share `KMS_KEY_NAME`, and separation between them is enforced by the
database. Each entry records the key that encrypted it and keeps it when edited, so changing
either setting only applies to entries created afterwards. The exception is an entry written
on the default key before this was recorded: it follows `KMS_KEY_NAME` until its next edit.
Never delete a key that still has entries.

### Slack notifications

In Settings, an owner can paste a Slack incoming webhook address and choose what is announced.
The message names the member, the entry and the field, never the secret.

- **Every time a secret is opened** (copied, revealed or edited): the database sends the
  message (`pg_net`) from a trigger on the audit row, so a member cannot read a secret without
  it, whatever they call.
- **Only when the Copy button is used**: quieter, and not a control. A reveal returns the same
  secret, so a member who wants no message reveals and copies by hand.

With either setting, a backup downloaded by an owner is announced too: it releases every
ciphertext of the organization at once.

The message is queued when the reveal commits and posted a moment later; if Slack is
unreachable the reveal still succeeds and the audit log remains the record. Settings shows
what Slack answered to the last message, and the test button waits for that answer: an
address that is mistyped, revoked or whose channel was archived shows up there, not in Slack.

The webhook address is stored where no API role can read it and is never shown again. One
limit: `pg_net` holds it in its own queue table for the instant between commit and sending,
and Supabase grants that table to every database role. It stays out of reach only because
the `net` schema is not exposed by the API: never add it to the exposed schemas.

### Removing someone

Remove the person from each organization on its Members page first. Deleting an account in
Supabase Auth is refused while it is still a member, so that no organization loses its last
owner, or a member, without a line in the audit log. A sole owner cannot be removed: promote
another member to owner first.
