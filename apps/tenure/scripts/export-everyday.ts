import { createWriteStream } from "node:fs";
import { access, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { parseArgs } from "node:util";
import yazl from "yazl";

import { defineDataPlatform } from "@yourtoolshq/data";

import { buildEverydayExport, leftOutText, toCsv } from "~/lib/everyday-export";
import * as schema from "~/server/db/schema";

const usage = `Usage: export-everyday <everyday.zip> [--backup <backup>]

<backup> is a backup id or the path of a .ytbackup file. Without it, the newest one in
$BACKUP_DIR is exported.`;

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

async function findBackup(backup: string | undefined) {
  if (backup && (backup.includes("/") || backup.endsWith(".ytbackup"))) {
    return resolve(backup);
  }
  const folder = resolve(
    process.env.BACKUP_DIR ??
      join(process.env.DATA_DIR ?? "./.data", "backups"),
  );
  if (backup) return join(folder, `${backup}.ytbackup`);
  // The names hold the time they were made.
  const newest = (await readdir(folder))
    .filter((name) => name.endsWith(".ytbackup") && !name.startsWith("."))
    .sort()
    .at(-1);
  if (!newest) throw new Error(`There are no backups in ${folder}`);
  return join(folder, newest);
}

// The backup is restored into an empty folder of its own, which checks it and brings an older one
// up to date. The app and its data are never opened.
async function exportBackup(backup: string, destination: string) {
  const folder = await mkdtemp(join(tmpdir(), "tenure-export-"));
  const platform = defineDataPlatform({
    app: "tenure",
    dataDir: folder,
    db: { schema, migrationsFolder: join(__dirname, "..", "drizzle") },
  });
  try {
    await platform.settled();
    await platform.backups.restore(backup);
    const { db } = platform;
    const { tables, files, leftOut } = buildEverydayExport({
      people: await db.select().from(schema.people),
      employers: await db.select().from(schema.employers),
      employments: await db.select().from(schema.employments),
      discussions: await db.select().from(schema.discussions),
      documents: await db.select().from(schema.documents),
      paychecks: await db.select().from(schema.paychecks),
      compensationChanges: await db.select().from(schema.compensationChanges),
      payPeriodExceptions: await db.select().from(schema.payPeriodExceptions),
      employmentRecordExceptions: await db
        .select()
        .from(schema.employmentRecordExceptions),
    });
    const stored = new Map(
      (await db.select().from(schema.filesTable)).map((file) => [
        file.id,
        join(folder, "documents", file.storageKey),
      ]),
    );

    const zip = new yazl.ZipFile();
    const missing: string[] = [];
    for (const [name, rows] of Object.entries(tables)) {
      if (rows.length > 0) {
        zip.addBuffer(Buffer.from(toCsv(rows)), `${name}.csv`);
      }
    }
    for (const { fileId, path } of files) {
      const source = stored.get(fileId);
      if (source && (await exists(source))) zip.addFile(source, path);
      else missing.push(path);
    }
    const report = [
      leftOutText(leftOut),
      ...(missing.length > 0
        ? [`These files are missing in the backup:\n${missing.join("\n")}\n`]
        : []),
    ].join("\n");
    zip.addBuffer(Buffer.from(report), "_left-out.txt");
    zip.end();
    await pipeline(
      zip.outputStream,
      createWriteStream(destination, { flags: "wx", mode: 0o600 }),
    );

    const counts = Object.entries(tables).map(
      ([name, rows]) => `${name}: ${rows.length}`,
    );
    return [...counts, "", report].join("\n");
  } finally {
    platform.close();
    await rm(folder, { recursive: true, force: true });
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2).filter((argument) => argument !== "--"),
    options: { backup: { type: "string" } },
    allowPositionals: true,
  });
  const [destination] = positionals;
  if (!destination || positionals.length !== 1) throw new Error(usage);
  if (await exists(destination)) {
    throw new Error(`${resolve(destination)} exists already`);
  }
  const backup = await findBackup(values.backup);
  console.log(`Reading ${backup}\n`);
  console.log(await exportBackup(backup, destination));
  console.log(`Written to ${resolve(destination)}`);
}

// What the data platform logs is about the restored copy.
console.info = () => undefined;

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
