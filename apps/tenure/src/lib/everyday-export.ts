import type { DeductionAmountField } from "~/lib/paycheck-deductions";
import type * as schema from "~/server/db/schema";
import {
  deductionFields,
  isIncomeTaxSplit,
  orderedDeductionFields,
  parseDeductionSettings,
} from "~/lib/paycheck-deductions";

// What Everyday OS imports: one CSV for each kind of record, with ids to refer to each other, and
// the original files. What it has no place for is listed, so that nothing is lost silently.

export type TenureData = {
  people: (typeof schema.people.$inferSelect)[];
  employers: (typeof schema.employers.$inferSelect)[];
  employments: (typeof schema.employments.$inferSelect)[];
  discussions: (typeof schema.discussions.$inferSelect)[];
  documents: (typeof schema.documents.$inferSelect)[];
  paychecks: (typeof schema.paychecks.$inferSelect)[];
  compensationChanges: (typeof schema.compensationChanges.$inferSelect)[];
  payPeriodExceptions: (typeof schema.payPeriodExceptions.$inferSelect)[];
  employmentRecordExceptions: (typeof schema.employmentRecordExceptions.$inferSelect)[];
};

type Cell = string | number | null | undefined;
type Row = Record<string, Cell>;

/** Something to enter by hand after the import. `of` is the job or employer it belongs to. */
export type LeftOut = { of: string; what: string; text: string };

export type EverydayExport = {
  tables: Record<string, Row[]>;
  /** Where each stored file goes in the ZIP. */
  files: { fileId: string; path: string }[];
  leftOut: LeftOut[];
};

const maxNotes = 10_000;
const maxPayChangeNotes = 2_000;
const maxEmployerNotes = 2_000;
const maxFileBytes = 20 * 1024 * 1024;

const deductionColumns: Record<DeductionAmountField, string> = {
  incomeTaxCents: "income_tax",
  federalIncomeTaxCents: "federal_income_tax",
  manitobaIncomeTaxCents: "provincial_income_tax",
  cppCents: "cpp",
  cpp2Cents: "cpp2",
  eiCents: "ei",
  wiCents: "wage_loss",
  ltdCents: "long_term_disability",
  extendedHealthCents: "extended_health",
  travelMedicalCents: "travel_medical",
  unionDuesCents: "union_dues",
  otherDeductionsCents: "other",
  deductionCorrectionCents: "correction",
};

const decimal = (hundredths: number) => (hundredths / 100).toFixed(2);

const entities: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  "#39": "'",
  nbsp: " ",
};

/** Discussion notes are kept as HTML by the editor here, and as plain text there. */
export function htmlToText(html: string) {
  if (!/<[a-z][^>]*>/i.test(html)) return html.trim();
  const lists: { ordered: boolean; count: number }[] = [];
  return html
    .replace(/<(\/?)([a-z0-9]+)[^>]*>/gi, (_, close: string, name: string) => {
      const tag = name.toLowerCase();
      if (tag === "ul" || tag === "ol") {
        if (close) lists.pop();
        else lists.push({ ordered: tag === "ol", count: 0 });
        return "\n";
      }
      if (tag === "li" && !close) {
        const list = lists.at(-1);
        if (list) list.count += 1;
        const indent = "  ".repeat(Math.max(0, lists.length - 1));
        return `\n${indent}${list?.ordered ? `${list.count}.` : "-"} `;
      }
      if (tag === "br" || tag === "li") return "\n";
      if (/^(p|h[1-6]|blockquote|pre)$/.test(tag)) return close ? "\n" : "";
      if (tag === "hr") return "\n---\n";
      return "";
    })
    .replace(
      /&(amp|lt|gt|quot|#39|nbsp);/g,
      (_, name: string) => entities[name] ?? "",
    )
    .replace(/[ \t]+\n/g, "\n")
    .replace(/(^|\n)( *(?:-|\d+\.) )\n+/g, "$1$2")
    .replace(/\n{2,}(?= *(?:-|\d+\.) )/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const periodStart = (key: string) => {
  const semimonthly = /^(\d{4}-\d{2})-([12])$/.exec(key);
  if (semimonthly)
    return `${semimonthly[1]}-${semimonthly[2] === "1" ? "01" : "16"}`;
  return /^\d{4}-\d{2}$/.test(key) ? `${key}-01` : key;
};

const fileNamePart = (text: string) =>
  text
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[._ ]+|[. ]+$/g, "")
    .slice(0, 100) || "File";

const countryNames = new Intl.DisplayNames("en", { type: "region" });

function addressText(employer: TenureData["employers"][number]) {
  const { addressLine1, addressLine2, city, region, postalCode, countryCode } =
    employer;
  const place = [city, region, postalCode].filter(Boolean).join(", ");
  const country = countryCode ? countryNames.of(countryCode) : null;
  return [addressLine1, addressLine2, place, country]
    .filter(Boolean)
    .join("\n");
}

const groupBy = <T>(rows: readonly T[], key: (row: T) => string) => {
  const groups = new Map<string, T[]>();
  for (const row of rows)
    groups.set(key(row), [...(groups.get(key(row)) ?? []), row]);
  return groups;
};

export function buildEverydayExport(data: TenureData): EverydayExport {
  const leftOut: LeftOut[] = [];
  const files: EverydayExport["files"] = [];
  const paths = new Set<string>();
  const personNames = new Map(
    data.people.map(({ id, displayName }) => [id, displayName]),
  );
  const employerNames = new Map(
    data.employers.map(({ id, name }) => [id, name]),
  );
  const organizations: Row[] = [];
  const jobs: Row[] = [];
  const discussions: Row[] = [];
  const payChanges: Row[] = [];
  const paychecks: Row[] = [];
  const documents: Row[] = [];

  const pathFor = (folder: string, filename: string) => {
    const extension = /\.[a-z0-9]{1,8}$/i.exec(filename)?.[0] ?? "";
    const name = fileNamePart(
      filename.slice(0, filename.length - extension.length),
    );
    let path = `files/${folder}/${name}${extension}`;
    for (let copy = 2; paths.has(path.toLowerCase()); copy += 1) {
      path = `files/${folder}/${name} (${copy})${extension}`;
    }
    paths.add(path.toLowerCase());
    return path;
  };

  for (const employer of data.employers) {
    const { id, name, website, email, phone, iconFileId } = employer;
    const address = addressText(employer);
    // It has no address field, so the address goes first in the notes.
    const notes = [address && `Address:\n${address}`, employer.notes?.trim()]
      .filter(Boolean)
      .join("\n\n");
    if (notes.length > maxEmployerNotes) {
      leftOut.push({
        of: name,
        what: "Notes of the employer, which are too long. In full:",
        text: notes,
      });
    }
    if (iconFileId) {
      leftOut.push({ of: name, what: "The icon of the employer.", text: "" });
    }
    organizations.push({
      id,
      name,
      website,
      email,
      phone,
      notes: notes.slice(0, maxEmployerNotes),
    });
  }

  for (const job of data.employments) {
    const ofJob = <T extends { employmentId: string }>(rows: T[]) =>
      rows.filter(({ employmentId }) => employmentId === job.id);
    const employer = employerNames.get(job.employerId) ?? "";
    const name = [personNames.get(job.personId), employer, job.jobTitle]
      .filter(Boolean)
      .join(", ");
    const leave = (what: string, text = "") =>
      leftOut.push({ of: name, what, text });
    const folder = fileNamePart(employer);

    const settings = parseDeductionSettings(job.deductionSettings);
    const split = isIncomeTaxSplit(settings);
    const enabled = orderedDeductionFields(settings.deductionFieldOrder).filter(
      ({ amountField, enabledField }) =>
        settings[enabledField] && !(split && amountField === "incomeTaxCents"),
    );
    const changes = ofJob(data.compensationChanges).sort((a, b) =>
      `${a.effectiveDate} ${a.createdAt}`.localeCompare(
        `${b.effectiveDate} ${b.createdAt}`,
      ),
    );
    const currency = changes.at(-1)?.currency ?? "CAD";
    const exceptions = ofJob(data.employmentRecordExceptions).map(
      (row) => row.requirementKey,
    );

    if (job.notes?.trim()) leave("Notes of the job", job.notes.trim());
    if (job.status === "former" && !job.endDate) {
      leave(
        "The job ended, but Tenure has no last day for it. Until it has one it shows as current.",
      );
    }
    jobs.push({
      id: job.id,
      person: job.personId,
      employer: job.employerId,
      title: job.jobTitle,
      start_date: job.startDate,
      end_date: job.endDate,
      currency,
      frequency: job.payFrequency,
      anchor:
        job.payFrequency === "weekly" || job.payFrequency === "biweekly"
          ? (job.biweeklyAnchorDate ?? job.startDate)
          : null,
      deductions: enabled
        .map(({ amountField }) => deductionColumns[amountField])
        .join("; "),
      skipped_periods: ofJob(data.payPeriodExceptions)
        .map(({ periodKey }) => periodStart(periodKey))
        .sort()
        .join("; "),
      waived_documents: exceptions.includes("offer_letter")
        ? "offer-letter"
        : null,
    });

    const exportedDiscussions = new Set<string>();
    for (const discussion of ofJob(data.discussions)) {
      const { id, title, discussionDate } = discussion;
      const participants = discussion.participants?.trim();
      const notes = [
        participants ? `Participants: ${participants}` : "",
        htmlToText(discussion.body ?? ""),
      ]
        .filter(Boolean)
        .join("\n\n");
      if (!discussionDate) {
        leave(`Discussion “${title}”, which has no date`, notes);
        continue;
      }
      const ending = "\n\n[The rest did not fit.]";
      if (notes.length > maxNotes) {
        leave(
          `Discussion “${title}” of ${discussionDate}, which is too long. In full:`,
          notes,
        );
      }
      exportedDiscussions.add(id);
      discussions.push({
        id,
        job: job.id,
        date: discussionDate,
        type: "other",
        title,
        notes:
          notes.length > maxNotes
            ? notes.slice(0, maxNotes - ending.length) + ending
            : notes,
      });
    }

    // There, a pay change is everything the job pays from that day.
    let base: { per: "year" | "hour"; cents: number } | null = null;
    let commission: number | null = null;
    for (const [effectiveDate, sameDay] of groupBy(
      changes,
      (change) => change.effectiveDate,
    )) {
      for (const change of sameDay) {
        if (change.type === "commission") {
          commission = change.commissionBasisPoints || null;
        } else if (change.amountCents !== null) {
          base = {
            per: change.type === "annual_salary" ? "year" : "hour",
            cents: change.amountCents,
          };
        }
        if (change.currency !== currency) {
          leave(
            `The pay change of ${effectiveDate} is in ${change.currency}, but is imported as ${currency}.`,
          );
        }
        const document = data.documents.find(
          ({ id }) => id === change.documentId,
        );
        if (document) {
          leave(
            `“${document.title}” supports the pay change of ${effectiveDate}. The file is imported to the job.`,
          );
        } else if (exceptions.includes(`compensation_change:${change.id}`)) {
          leave(
            `The pay change of ${effectiveDate} was marked as needing no document.`,
          );
        }
      }
      const notes = sameDay
        .map((change) => change.notes?.trim())
        .filter(Boolean)
        .join("\n\n");
      if (notes.length > maxPayChangeNotes) {
        leave(
          `Notes of the pay change of ${effectiveDate}, which are too long. In full:`,
          notes,
        );
      }
      const agreedIn = [
        ...new Set(sameDay.flatMap(({ discussionId }) => discussionId ?? [])),
      ].filter((id) => exportedDiscussions.has(id));
      if (!base && !commission) {
        leave(`The pay change of ${effectiveDate} has no amount.`, notes);
        continue;
      }
      if (agreedIn.length > 1) {
        leave(
          `The pay change of ${effectiveDate} came from more than one discussion. The first is linked.`,
        );
      }
      payChanges.push({
        id: sameDay[0]!.id,
        job: job.id,
        starts_on: effectiveDate,
        per: base?.per,
        amount: base ? decimal(base.cents) : null,
        commission: commission === null ? null : `${commission / 100}%`,
        agreed_in: agreedIn[0],
        notes: notes.slice(0, maxPayChangeNotes),
      });
    }

    const stubs = new Map<string, string>();
    for (const paycheck of ofJob(data.paychecks)) {
      if (paycheck.documentId && !stubs.has(paycheck.documentId)) {
        stubs.set(paycheck.documentId, paycheck.id);
      } else if (paycheck.documentId) {
        leave(
          `The pay stub of the paycheck paid ${paycheck.payDate} is also another paycheck's. It is imported to that one.`,
        );
      }
      const inParts = Boolean(
        paycheck.federalIncomeTaxCents || paycheck.manitobaIncomeTaxCents,
      );
      const amounts = deductionFields.map(({ amountField }) => {
        const listed = enabled.some(
          (field) => field.amountField === amountField,
        );
        const cents = paycheck[amountField];
        // The whole is the total of its parts, and would count twice.
        const total =
          amountField === "incomeTaxCents" &&
          (inParts || (split && cents === 0));
        return [
          deductionColumns[amountField],
          total || (cents === 0 && !listed) ? null : decimal(cents),
        ];
      });
      paychecks.push({
        id: paycheck.id,
        job: job.id,
        pay_date: paycheck.payDate,
        period_start: paycheck.periodStartDate,
        period_end: paycheck.periodEndDate,
        gross: decimal(paycheck.grossPayCents),
        ...Object.fromEntries(amounts),
        net: decimal(paycheck.netPayCents),
      });
    }

    for (const document of ofJob(data.documents)) {
      const {
        id,
        title,
        type,
        documentDate,
        originalFilename,
        fileId,
        sizeBytes,
      } = document;
      if (sizeBytes > maxFileBytes) {
        leave(
          `The file “${title}” (${originalFilename}) is over 20 MB. Save it from Tenure.`,
        );
        continue;
      }
      const paycheck = stubs.get(id);
      const discussion = data.discussions.find(
        (one) => one.id === document.discussionId,
      );
      if (discussion) {
        leave(
          `The file “${title}” belongs to the discussion “${discussion.title}”. It is imported to the job.`,
        );
      }
      const path = pathFor(folder, originalFilename);
      files.push({ fileId, path });
      documents.push({
        record: paycheck ?? job.id,
        file: path,
        purpose: paycheck
          ? "pay-stub"
          : type === "pay_stub"
            ? "other"
            : type.replaceAll("_", "-"),
        title,
        date: documentDate,
        notes: document.notes,
      });
    }
  }

  return {
    tables: {
      people: data.people.map(({ id, displayName }) => ({
        id,
        name: displayName,
      })),
      organizations,
      jobs,
      discussions,
      pay_changes: payChanges,
      paychecks,
      documents,
    },
    files,
    leftOut,
  };
}

export function toCsv(rows: Row[]) {
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const cell = (value: Cell) => {
    const text = value === null || value === undefined ? "" : String(value);
    return /[",\r\n]|^\s|\s$/.test(text)
      ? `"${text.replaceAll('"', '""')}"`
      : text;
  };
  return [columns, ...rows.map((row) => columns.map((column) => row[column]))]
    .map((cells) => cells.map(cell).join(","))
    .join("\r\n");
}

export function leftOutText(leftOut: LeftOut[]) {
  if (leftOut.length === 0) return "Everything is in the export.\n";
  const jobs = groupBy(leftOut, ({ of }) => of);
  return (
    [
      "Not in the import. Enter what you still need by hand.",
      ...[...jobs].map(([job, items]) =>
        [
          job,
          "=".repeat(job.length),
          ...items.map(({ what, text }) =>
            text
              ? `- ${what}\n\n${text.replace(/^/gm, "    ")}\n`
              : `- ${what}`,
          ),
        ].join("\n"),
      ),
    ].join("\n\n") + "\n"
  );
}
