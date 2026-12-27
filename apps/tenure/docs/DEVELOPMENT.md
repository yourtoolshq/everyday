# Development and self-hosting

Tenure uses Node.js 22 and pnpm 10.

## Local development

```sh
pnpm install
pnpm dev
```

Open http://localhost:3003. Local SQLite data and managed documents are stored under `.data/` and ignored by Git.

Optional environment variables:

```sh
DATA_DIR=./.data
BACKUP_DIR=./.data/backups
PORT=3003
```

`DATA_DIR` holds `tenure.db` and `documents/`. Leave `BACKUP_DIR` unset in development and backups are written under `.data/backups`, with a warning that they share the data directory. Set `BACKUP_DIR` to a separate directory when you want that warning gone.

Run the verification suite with:

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm exec playwright install chromium
pnpm test:e2e
```

## Self-hosting with Docker

```sh
docker compose up --build -d
```

Production Compose mounts the named `tenure-data` volume at `/data` and a separate `tenure-backups` volume at `/backups`. It does not publish a host port. Traefik serves https://tenure.tools.local. Development stays on port 3003 with `pnpm dev` and `DATA_DIR=./.data`. Never mount `tenure-data` or `tenure-backups` into a development or test process.

Set `TENURE_BACKUP_DIR` to a host directory when backups should live outside the `tenure-backups` volume:

```sh
TENURE_BACKUP_DIR=/path/to/backups/tenure docker compose up --build -d
```

The host manager builds the candidate image, then asks the running app for a verified backup. If the build or the backup fails, it leaves the running container in place. Machine-specific service files and secrets stay outside this repository. See the platform [Phase 7 deployment contract](../../../docs/phase-7/deployment.md).

## Traefik

Tenure joins the external `web` Docker network and registers with Traefik at `tenure.tools.local`. The same network exposes the `tenure.internal` alias so other production containers (for example Taxbook) can call Tenure's integration API over plain HTTP on port 3000.

Add hosts entries if needed (`/etc/hosts` does not support wildcards):

```sh
echo "127.0.0.1 taxbook.tools.local tenure.tools.local passbook.tools.local firstaid.tools.local tools.local" | sudo tee -a /etc/hosts
```

Then open https://tenure.tools.local. Traefik serves a locally-trusted mkcert
wildcard certificate for `*.tools.local` (configured in dotfiles).

## Documents and backups

Employment documents are stored under `DATA_DIR/documents` (default `.data/documents`, or `/data/documents` in Docker). Uploads are limited to one PDF, JPEG, PNG, WebP, HEIC, or EML file at a time and 25 MB per file.

Backups are verified archives of the database and the files it references. From the app directory:

```sh
pnpm data backup
pnpm data list
pnpm data restore <backup>
```

Inside the running container the same commands are `yt-data backup`, `yt-data list`, and `yt-data restore <backup>`. The CLI talks to the running app when it is listening, and opens the data directory directly when the app is stopped.

## Moving to Everyday OS

Everyday OS imports a ZIP with a CSV for each kind of record and the original files. `export-everyday` makes one from a backup. It never opens the app's own data, so the app can keep running.

```sh
docker exec tenure-app-1 yt-data backup
docker exec tenure-app-1 export-everyday /tmp/everyday.zip
docker cp tenure-app-1:/tmp/everyday.zip .
docker exec tenure-app-1 rm /tmp/everyday.zip
```

It takes the newest backup, or the one given with `--backup <backup>`. During development, run `pnpm export:everyday everyday.zip` from the app directory.

It prints what Everyday OS has no place for, which is also in the ZIP as `_left-out.txt`.

## Schema changes

After changing the schema, generate and commit a migration with `pnpm db:generate`, then run `pnpm migrations:check`.
