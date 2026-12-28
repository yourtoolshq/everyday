import { createWriteStream } from "node:fs";
import { access, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { parseArgs } from "node:util";
import yazl from "yazl";

import { defineDataPlatform } from "@yourtoolshq/data";

import { buildEverydayExport, toCsv } from "~/lib/everyday-export";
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

const localToday = () => {
  const now = new Date();
  const two = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
};

// The backup is restored into an empty folder of its own, which checks it and brings an older one
// up to date. The app and its data are never opened.
async function exportBackup(backup: string, destination: string) {
  const folder = await mkdtemp(join(tmpdir(), "taxbook-export-"));
  const platform = defineDataPlatform({
    app: "taxbook",
    dataDir: folder,
    db: { schema, migrationsFolder: join(__dirname, "..", "drizzle") },
  });
  try {
    await platform.settled();
    await platform.backups.restore(backup);
    const { db } = platform;
    const stored = new Map<string, string>();
    const missingFiles = new Set<string>();
    for (const file of await db.select().from(schema.filesTable)) {
      const path = join(folder, "documents", file.storageKey);
      if (await exists(path)) stored.set(file.id, path);
      else missingFiles.add(file.id);
    }
    const { tables, files, typedPaychecks, report } = buildEverydayExport(
      {
        households: await db.select().from(schema.households),
        people: await db.select().from(schema.people),
        taxYears: await db.select().from(schema.taxYears),
        taxItems: await db.select().from(schema.taxItems),
        records: await db.select().from(schema.records),
        recordAttachments: await db.select().from(schema.recordAttachments),
        taxDocuments: await db.select().from(schema.taxDocuments),
        taxDocumentAttachments: await db
          .select()
          .from(schema.taxDocumentAttachments),
        businessActivities: await db.select().from(schema.businessActivities),
        businessRecords: await db.select().from(schema.businessRecords),
        businessRecordAttachments: await db
          .select()
          .from(schema.businessRecordAttachments),
        craReferenceDocuments: await db
          .select()
          .from(schema.craReferenceDocuments),
        craReferenceDocumentAttachments: await db
          .select()
          .from(schema.craReferenceDocumentAttachments),
        filings: await db.select().from(schema.filings),
        filingAttachments: await db.select().from(schema.filingAttachments),
        filingItemValues: await db.select().from(schema.filingItemValues),
        filingAffectedTaxItems: await db
          .select()
          .from(schema.filingAffectedTaxItems),
        assessments: await db.select().from(schema.assessments),
        assessmentAttachments: await db
          .select()
          .from(schema.assessmentAttachments),
        employments: await db.select().from(schema.employments),
        paycheques: await db.select().from(schema.paycheques),
      },
      { today: localToday(), missingFiles },
    );

    const zip = new yazl.ZipFile();
    for (const [name, rows] of Object.entries(tables)) {
      if (rows.length > 0) {
        zip.addBuffer(Buffer.from(toCsv(rows)), `${name}.csv`);
      }
    }
    for (const { fileId, path } of files) {
      const source = stored.get(fileId);
      if (!source) throw new Error(`${path} is not among the stored files`);
      zip.addFile(source, path);
    }
    // The import leaves out a file whose name starts with "_".
    for (const { file, rows } of typedPaychecks) {
      zip.addBuffer(Buffer.from(toCsv(rows)), file);
    }
    zip.addBuffer(Buffer.from(report), "_report.txt");
    zip.end();
    await pipeline(
      zip.outputStream,
      createWriteStream(destination, { flags: "wx", mode: 0o600 }),
    );
    return report;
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
