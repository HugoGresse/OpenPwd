<p align="center">
  <img src="docs/banner.png" alt="OpenPwd, the shared password vault of Sunny Tech" width="100%" />
</p>

<p align="center">
  <a href="LICENSE"><img alt="MIT licence" src="https://img.shields.io/badge/licence-MIT-d63f49?style=flat-square" /></a>
  <img alt="SvelteKit 3" src="https://img.shields.io/badge/SvelteKit-3-ff3e00?style=flat-square&logo=svelte&logoColor=white" />
  <img alt="Supabase" src="https://img.shields.io/badge/Supabase-Postgres%20%2B%20Auth-3ecf8e?style=flat-square&logo=supabase&logoColor=white" />
  <img alt="Google Cloud KMS" src="https://img.shields.io/badge/Google%20Cloud-KMS-4285f4?style=flat-square&logo=googlecloud&logoColor=white" />
  <img alt="Vercel" src="https://img.shields.io/badge/runs%20on-Vercel-1b1016?style=flat-square&logo=vercel&logoColor=white" />
</p>

<h1 align="center">OpenPwd</h1>

<p align="center">
  <b>The shared password vault of <a href="https://sunny-tech.io">Sunny Tech</a>.</b><br />
  Members sign in with their Google Workspace account, see the passwords of the organizations
  they belong to, and every reveal or copy is written to an append-only audit log.
</p>

<p align="center">
  <a href="#features">Features</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#security-model">Security model</a> ·
  <a href="#local-development">Local development</a> ·
  <a href="#production-setup">Production setup</a>
</p>

<p align="center">
  <img src="docs/screenshots/vault-copied.png" alt="The password list of an organization, with a password just copied" width="100%" />
</p>

## Features

- **Organizations as vaults.** A team, a committee, an edition: each organization has its own
  members, roles and passwords. Create one from the **New organization** dialog; optionally,
  everyone in the Workspace joins it automatically.
- **Copy from the list.** Every row has a copy button for the username and one for the
  password, so the common case never needs a click into the entry. A copied password is wiped
  from the clipboard after 30 seconds.
- **Two-factor codes.** An entry can hold the 2FA key of a shared account: paste the key or
  the `otpauth://` link, or scan the setup QR code (pick an image, paste a screenshot, or use
  the phone's camera). OpenPwd then shows and copies the 6-digit code; the key itself is never
  sent back to a browser.
- **Site icons.** Each entry shows the icon of its website, fetched and cached by the server,
  or its initial when the site has none.
- **Nothing secret on the server.** Secrets are encrypted by Google Cloud KMS, and the server
  decrypts **as the signed-in member**, with that member's own Google token.
- **Audited by construction.** A ciphertext leaves the database only through a function that
  writes the audit row in the same transaction. Owners and admins read the log in the app.
- **Slack alerts.** Optional message to a channel whenever a password is opened or copied,
  sent by the database itself, with the entry name first, in bold.
- **Import.** Paste a spreadsheet, a CSV, or free-form notes; review every entry before
  anything is written.
- **Strict by default.** Google-only sign-in on one domain, sessions capped at two hours, a
  CSP with no inline script or style, no third-party request from the browser.

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/organizations.png" alt="Organizations" /><br /><sub><b>Organizations.</b> Every vault you can open.</sub></td>
    <td width="50%"><img src="docs/screenshots/new-organization.png" alt="New organization dialog" /><br /><sub><b>New organization.</b> Opened in a dialog, created in one step.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/vault.png" alt="Password list" /><br /><sub><b>Passwords.</b> Site icon, username and password, each one click from the clipboard.</sub></td>
    <td width="50%"><img src="docs/screenshots/entry.png" alt="One entry" /><br /><sub><b>An entry.</b> Reveal or copy each secret; the reveal hides itself after 30 seconds.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/audit.png" alt="Audit log" /><br /><sub><b>Audit log.</b> Who opened what, when, from where.</sub></td>
    <td width="50%"><img src="docs/screenshots/login.png" alt="Sign-in page" /><br /><sub><b>Sign-in.</b> Google Workspace only.</sub></td>
  </tr>
</table>

<p align="center">
  <img src="docs/screenshots/mobile-orgs.png" alt="Organizations on a phone" width="260" />
  &nbsp;&nbsp;
  <img src="docs/screenshots/mobile.png" alt="Password list on a phone" width="260" />
</p>

## How a password is opened

```mermaid
sequenceDiagram
    actor M as Member
    participant B as Browser
    participant S as OpenPwd server
    participant D as Supabase (Postgres)
    participant K as Google Cloud KMS
    participant SL as Slack
    M->>B: Clicks Copy on a row
    B->>S: POST /api/entries/{id}/reveals (field, purpose)
    S->>D: reveal_entry() as the member (row-level security)
    D->>D: Writes the audit row in the same transaction
    D-->>SL: Queues the notification (pg_net, after commit)
    D-->>S: Ciphertext
    S->>K: Decrypt with the member's own Google token
    K-->>S: Plaintext, if Google lets this member decrypt
    S-->>B: The one value asked for
    B->>B: Writes the clipboard, empties it 30 s later
```

The stack: SvelteKit and TypeScript on Vercel, Supabase for Postgres and Auth, Google Cloud KMS
for encryption.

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
- **2FA keys**: a 2FA (TOTP) key is encrypted with the password, in the same blob. The server
  decrypts it only to compute the current code and returns that code alone, so a member can
  use the codes without ever holding the key; each code shown or copied is audited as
  `2FA code`, like a password. Anyone who can open the entry gets both factors: keep 2FA keys
  in organizations as small as the accounts they protect. QR codes are read in the browser and
  the image is never uploaded.
- **Site icons**: the icon next to each entry is fetched by the server, never by the browser
  (the page's CSP only loads images from its own origin). The server asks DuckDuckGo's icon
  service for the site's host name and keeps the answer for a day: DuckDuckGo learns which
  sites the vault holds logins for, from the server's address, and nothing about who or what.
  SVG icons are refused, so a hostile icon cannot run script on the vault's origin.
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

6. Name the Google Cloud project of the KMS key the same way. The database then refuses an entry
   under a key of any other project, except the project of the organization's own key: whoever
   controls the key of an entry can read what members type into it later.

```sql
insert into private.instance_settings (key, value) values ('kms_project', '<p>');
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
| `KMS_TRUSTED_PROJECTS`     | Optional. Projects of earlier keys, comma separated: see "Access model" |

- **Health**: `/healthz` answers 200 only when the database does. Point an uptime monitor at
  it.
- **Rate limiting**: add a Vercel Firewall rate-limit rule on the whole site. A request with a
  forged but well-formed session cookie costs one call to Supabase Auth before it is refused.
- **Backups**: the database is the only state, and the Free plan keeps no copy of it. The
  owners of each organization download its backup from the application: see "Backups" below.
  The secrets in a backup are ciphertext, useless without KMS, and the KMS key is useless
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
  header row the order is free, a `2FA` (or `TOTP`, `otpauth`) column sets up two-factor
  codes from a key or `otpauth://` link, and any other column becomes a secret field.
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
KMS ciphertext, with their earlier versions), the list of its members and invites, its settings,
and who was removed from it. The audit log and the Slack address are not in it.

- The secrets in it can only be opened with the KMS key, by a member of the Google group that
  may use it. Such a person can also open them outside OpenPwd, 2FA keys included, and only the
  Cloud KMS logs record it. Titles, usernames, websites and member emails are readable: keep the file where
  only owners can reach it.
- Only an owner can download it, because it releases every ciphertext at once, past the limit
  on secrets opened per minute. Each download is a line in the audit log, listed with the
  passwords opened, and is announced in Slack when notifications are on, whichever setting is
  chosen.
- The page reads the file back before saving it, and names any password it could not restore.
  "Last backup requested" is the time of the request: check that the file arrived.

### Restoring

On the same page, choose a backup file. The entries of the file that no longer exist are put
back as they were, each with a line in the audit log. An entry that still exists is never
changed: to return one to the state of a backup, delete it first. A restored entry shows the
date of the restore instead of who edited or opened it before.

A large backup is sent in several parts. A part that is refused does not stop the others, and
the page names what was not restored. If a restore stops halfway, start it again: what is
already back is left as it is.

The page asks for a confirmation before restoring the backup of another organization, since
its passwords become readable by the members of the one they are restored into. An entry lives
in one organization only: one that another organization has, or had when you do not own it, is
counted apart and not restored. Entries restored into the wrong organization must be deleted
there before they can be restored into the right one.

An entry under a KMS key of another Google Cloud project than `KMS_KEY_NAME`, or than the
organization's own key, is refused.

When the database itself is lost:

1. Create a new project as in "2. Supabase" above. Keep the same KMS key: the backup cannot be
   opened with another one.
2. Add the new project's `https://<project>.supabase.co/auth/v1/callback` to the redirect URIs
   of the OAuth client (see "1. Google Cloud"), or Google refuses every sign-in.
3. Change `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in Vercel, then run the `deploy` workflow
   by hand: new variables only apply to a new deployment.
4. **One** owner per organization signs in and creates it again. A second copy would take
   entries away from the first.
5. If the organization had its own KMS key, set `organizations.kms_key_name` again in SQL
   before anything else. The restored entries keep their key either way, but new ones would
   be encrypted with the default key. The Backup page says so when the file names a key that
   the organization does not use.
6. The same owner restores the file there. The page asks to confirm, since the new organization
   is not the one the backup was made from.
7. Choosing the file on the Backup page lists the members, the settings and the people who had
   been removed. Add the members again, and paste the Slack address again in Settings: alerts are
   off until then.
8. Open the organization to everyone only if it was, and remove again those who had been
   removed: the new database does not know them, and brings them back in.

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
either setting only applies to entries created afterwards. If `kms_project` is set in
`private.instance_settings`, a key of another project is only accepted when it is in the project
of the organization's own key. The exception is an entry written
on the default key before this was recorded: it follows `KMS_KEY_NAME` until its next edit.
Never delete a key that still has entries.

One more exception to an edit keeping the key: it never encrypts under a key of a Google Cloud
project that is not trusted, since whoever runs that project could read what is typed. The entry
moves to the key in force instead, and the function's log has a line for it. The trusted projects
are the one of `KMS_KEY_NAME`, the one of the organization's own key, and those named in
`KMS_TRUSTED_PROJECTS`.

**Before moving `KMS_KEY_NAME` or an organization to a key of another project, add the previous
project to `KMS_TRUSTED_PROJECTS`.** Otherwise the existing entries move to the new key one edit
at a time, and a member who may not use that key cannot save them.

Trust goes by project, not by key. The database still stores any key name a member sends it
directly, so a member can put an entry of their organization under another key of a trusted
project: the shared default key, in an organization that has its own. Opening the entry still
requires being a member of the organization.

### Slack notifications

In Settings, an owner can paste a Slack incoming webhook address and choose what is announced.
The message leads with the entry in bold and its username, then says who opened which field,
in which organization. It never contains the secret:

> 🔑 **Mailchimp** &nbsp;contact@sunny-tech.io
> _alice@sunny-tech.io copied password · Treasury_

The bold is a Slack `rich_text` style, not markdown: titles and usernames are written by
members, and in a rich text element they are shown as written, so a title such as
`<!channel>` or `*urgent*` can neither mention a channel nor format the message. The plain
`text` of the message, used by notifications, carries the same words without formatting.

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

Remove them from the Google group of the KMS key too. An owner may have kept a backup: while
they are in the group, they can still open every secret in it. Change the passwords that matter.

## Design

The interface takes the colours of the Sunny Tech conference, its sunset from gold to flamingo
pink and the red of its footer, and prints them in one ink on warm paper: fine ink outlines,
small offset shadows instead of blurred ones, condensed poster capitals (Bricolage Grotesque)
for titles, and JetBrains Mono for usernames. Nothing tilts or bounces. The logo is the setting
sun cut by the horizon, with a keyhole in it. Fonts are bundled with the app
(`@fontsource-variable`), so the browser loads nothing from another site. The tokens live at
the top of [`src/app.css`](src/app.css).

## Licence

[MIT](LICENSE)
