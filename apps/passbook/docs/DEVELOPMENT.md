# Development

Passbook is a **desktop product**: Electron loads a Vite client that talks to a loopback **host**. Shared domain code, UI, and server logic live under `shared/`. Platform libraries live in the monorepo root `packages/` (`@yourtoolshq/*`).

## Layout

```text
apps/passbook/
  host/       # HTTP server (tRPC, data routes, auth, static client in production)
  client/     # Vite SPA (routes, tRPC client, gates)
  desktop/    # Electron shell, packaging, updates
  shared/     # lib/, server/, components/, styles/ — Passbook-only
  drizzle/    # SQL migrations
  e2e/        # Playwright (host + client stack)
  scripts/    # CI gates, release helpers
```

## Prerequisites

Node.js 22 and pnpm 10 (from the repository root).

## Local development

From the monorepo root:

```sh
pnpm install
pnpm dev:passbook
```

That runs the **host** and **client** dev servers. Open the client URL printed by Vite (default `http://127.0.0.1:5173`). Data defaults to `apps/passbook/.data/`.

For the full desktop shell:

```sh
cd apps/passbook/desktop
pnpm dev
```

Optional environment variables:

```sh
DATA_DIR=./.data
PORT=3847          # host listen port
PASSBOOK_HOST_URL=http://127.0.0.1:3847
```

## Verification

From the repository root:

```sh
pnpm check:passbook
pnpm check:passbook-host
pnpm check:passbook-client
pnpm check:passbook-desktop
```

Passbook-specific gates (disposable data only):

```sh
pnpm foundation:gate
pnpm remote-access:gate
pnpm release:gate
pnpm migration-rehearsal:gate
```

Playwright E2E (host + client):

```sh
pnpm --filter passbook exec playwright install chromium
pnpm --filter passbook test:e2e
```

## Data and migrations

SQLite and documents live under `DATA_DIR` (default `.data/`). Managed documents are under `DATA_DIR/documents`.

```sh
cd apps/passbook
pnpm db:generate   # after schema changes — see ENGINEERING.md
pnpm db:migrate
pnpm data backup
pnpm data list
pnpm data restore <backup id>
```

## Moving to Everyday OS

Everyday OS imports a ZIP with a CSV for each kind of record and the original files. `export:everyday` makes one from a backup. The backup is restored into a temporary folder, which checks it and brings an older one up to date, so the app's own data is never opened and the app can keep running.

1. In the app, open **Settings → Data & backups**, choose **Back up now**, and then **Download** next to the new backup. The desktop app also keeps them in `~/Library/Application Support/Passbook/backups`.
2. From the repository root:

   ```sh
   pnpm install
   pnpm --silent --filter passbook export:everyday ~/Downloads/passbook.zip --backup ~/Downloads/passbook-<time>.ytbackup
   ```

3. Import `passbook.zip` in Everyday OS.

Without `--backup` it takes the newest one in `BACKUP_DIR`, which is `.data/backups` during development.

What it prints is also in the ZIP as `_report.txt`:

- how many of each kind there were, how many are in the export, and why the others are not
- for each account, what to compare after the import: missing periods, contributions and withdrawals by year, and how many files it has
- what to check or enter by hand, with the full text of whatever could not be taken over
- what a stock or fund had that has no field there, such as its ISIN

How it maps what has no equal there:

- An account has one currency there. It comes from the investment statements, and is CAD when they say none.
- A rate is a number, or one beside the bank's prime rate. A limit or a fee is an amount in CAD. Any other text goes into the notes of the terms.
- There is one entry of terms a day. The last one counts, and the report has the others.
- An activity becomes a discussion. It is marked as resolved when it has a resolved date. Without one it is not marked as unresolved, because Passbook never said so.
- A statement keeps its period, amounts, holdings and cash. A holding is called by its name with its series, and has its ticker or fund code. One that had a line in two currencies on one statement becomes two. A book value of the whole account, income, a printed value change and notes go into the notes of the statement's file.
- A holding with a quantity and a value of zero is no longer held.
- Drafts of investment details are not taken over. Save them and make a new backup, or enter them there.
- A file over 20 MB is in the ZIP, but Everyday OS refuses it.
- Icons of banks are in the ZIP under `icons`, to add by hand.

## macOS package (unsigned)

```sh
pnpm package:passbook:mac
```

Artifacts land in `apps/passbook/desktop/release/`. See `desktop/README.md` for Gatekeeper notes.

## Documents

Account documents are managed copies under `DATA_DIR/documents`. Uploads accept one PDF, image (JPEG, PNG, WebP, HEIC), EML, or audio (MP3, M4A, WAV, OGG) file at a time, up to 25 MB.

Recovery procedures are documented in the platform [data platform recovery runbook](../../../docs/phase-4/data-platform.md#recovery-runbook).
