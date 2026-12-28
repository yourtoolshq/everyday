import type { TaxTreatment } from "~/domain/tax-item";
import type * as schema from "~/server/db/schema";
import { craReferenceCategoryLabels } from "~/domain/cra-reference";
import { payFrequencyLabels } from "~/domain/employment";
import { businessExpenseCategoryDetails } from "~/domain/self-employment";
import { taxDocumentDisplayType } from "~/domain/tax-document";
import { itemTypeLabels, taxTreatmentLineSuggestions } from "~/domain/tax-item";

// What Everyday OS imports: one CSV for each kind of record, with ids to refer to each other, and
// the original files. Everything there was is counted, and what is not taken over is listed with
// the reason, so that nothing is lost silently.

type Rows<
  Table extends { $inferSelect: object },
  Without extends PropertyKey = never,
> = Omit<Table["$inferSelect"], "createdAt" | "updatedAt" | Without>[];

export type TaxbookData = {
  households: Pick<
    (typeof schema.households)["$inferSelect"],
    "name" | "tenureLastSyncAt"
  >[];
  people: Rows<typeof schema.people>;
  taxYears: Rows<typeof schema.taxYears>;
  taxItems: Rows<typeof schema.taxItems>;
  records: Rows<typeof schema.records>;
  recordAttachments: Rows<typeof schema.recordAttachments>;
  taxDocuments: Rows<typeof schema.taxDocuments>;
  taxDocumentAttachments: Rows<typeof schema.taxDocumentAttachments>;
  businessActivities: Rows<typeof schema.businessActivities>;
  businessRecords: Rows<typeof schema.businessRecords>;
  businessRecordAttachments: Rows<typeof schema.businessRecordAttachments>;
  craReferenceDocuments: Rows<typeof schema.craReferenceDocuments>;
  craReferenceDocumentAttachments: Rows<
    typeof schema.craReferenceDocumentAttachments
  >;
  filings: Rows<typeof schema.filings>;
  filingAttachments: Rows<typeof schema.filingAttachments>;
  filingItemValues: Rows<typeof schema.filingItemValues>;
  filingAffectedTaxItems: (typeof schema.filingAffectedTaxItems.$inferSelect)[];
  assessments: Rows<typeof schema.assessments>;
  assessmentAttachments: Rows<typeof schema.assessmentAttachments>;
  employments: Rows<typeof schema.employments>;
  paycheques: Rows<typeof schema.paycheques>;
};

type Item = TaxbookData["taxItems"][number];
type Filing = TaxbookData["filings"][number];
type Attachment = { fileName: string; sizeBytes: number; fileId: string };
type Cell = string | number | null | undefined;
type Row = Record<string, Cell>;

/** How many of a kind there were, and what happened to them. */
export type Tally = {
  what: string;
  there: number;
  taken: number;
  /** How many were not taken over, by reason. */
  not: Map<string, number>;
};

export type EverydayExport = {
  tables: Record<string, Row[]>;
  /** Where each stored file goes in the ZIP. */
  files: { fileId: string; path: string }[];
  /**
   * Paycheques that were typed in here, so Tenure may not have them. Each job has its own, because
   * they are imported into one job.
   */
  typedPaychecks: { file: string; rows: Row[] }[];
  tallies: Tally[];
  report: string;
};

const maxFileBytes = 20 * 1024 * 1024;
const maxNotes = 4_000;
const maxTitle = 200;
/** What one import can have. */
const maxRows = 5_000;
const maxFiles = 2_000;
const maxBytes = 2 * 1024 ** 3;

// The lines of a return that Everyday OS keeps something for.
const personLines = new Set(
  (
    "10100 10400 11300 11400 11500 11600 11700 11900 11905 12000 12100 12200 12500 12600 12700 " +
    "12800 12900 12905 12906 13000 13010 13500 13700 13900 14100 14300 14400 14500 14600 20600 " +
    "20700 20800 20805 20810 21000 21200 21300 21500 21700 21900 22000 22100 22400 22900 23100 " +
    "23200 24400 24900 24901 25100 25200 25300 25395 25400 25500 25600 31220 31240 31900 32300 " +
    "32400 40500 41200 41400 43700 45350 45600 45700 46800 47600 61260 61495"
  ).split(" "),
);
const sharedLines = new Set(
  "21400 31270 31285 31300 33099 33199 34900 40900 45355 58325 58326 61165 61170 61268".split(
    " ",
  ),
);
/** Papers that are kept with the year and are on nobody's return. */
const kept = "other";
const employmentLine = "10100";
const businessLine = "13500";
const canBeLoss = new Set([
  "12200",
  "12600",
  businessLine,
  "13700",
  "13900",
  "14100",
  "14300",
]);

const treatmentLines: Record<TaxTreatment, string> = {
  employment_income: employmentLine,
  self_employment_income: businessLine,
  interest_income: "12100",
  rrsp_deduction: "20800",
  fhsa_deduction: "20805",
  professional_dues: "21200",
  current_tuition: "32300",
  medical_expense: "33099",
  manitoba_eligible_rent: "61165",
  manitoba_eligible_school_tax: "61170",
  // A balance or an advance is not an amount on a line.
  federal_tuition_carryforward: kept,
  manitoba_tuition_carryforward: kept,
  manitoba_homeowner_advance: kept,
};

/** The slips it knows by name. Any other one keeps its own. */
const slipKinds = [
  "T4",
  "T4A",
  "T4A(OAS)",
  "T4A(P)",
  "T4E",
  "T4FHSA",
  "T4RIF",
  "T4RSP",
  "T5",
  "T3",
  "T5007",
  "T5008",
  "T2202",
];
const slipKey = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]/g, "");

const deductionColumns = [
  ["income_tax", "incomeTaxCents", "incomeTaxEnabled"],
  ["federal_income_tax", "federalIncomeTaxCents", "federalIncomeTaxEnabled"],
  [
    "provincial_income_tax",
    "manitobaIncomeTaxCents",
    "manitobaIncomeTaxEnabled",
  ],
  ["cpp", "cppCents", "cppEnabled"],
  ["cpp2", "cpp2Cents", "cpp2Enabled"],
  ["ei", "eiCents", "eiEnabled"],
  ["wage_loss", "wiCents", "wiEnabled"],
  ["long_term_disability", "ltdCents", "ltdEnabled"],
  ["extended_health", "extendedHealthCents", "extendedHealthEnabled"],
  ["travel_medical", "travelMedicalCents", "travelMedicalEnabled"],
  ["union_dues", "unionDuesCents", "unionDuesEnabled"],
  ["other", "otherDeductionsCents", "otherDeductionsEnabled"],
] as const;

const decimal = (cents: number) => (cents / 100).toFixed(2);
const optional = (cents: number | null) =>
  cents === null ? null : decimal(cents);
const sum = (values: number[]) => values.reduce((all, one) => all + one, 0);
const quoted = (text: string) => `“${text}”`;
const joined = (parts: (string | null | undefined | false)[]) =>
  parts.filter(Boolean).join("\n\n");
const refund = (cents: number) =>
  cents < 0 ? `${decimal(-cents)} owing` : `${decimal(cents)} refund`;

const isDay = (text: string) => {
  const date = new Date(`${text}T00:00:00Z`);
  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text
  );
};

const fileNamePart = (text: string) =>
  text
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[._ ]+|[. ]+$/g, "")
    .slice(0, 100) || "File";

const groupBy = <T, K>(rows: readonly T[], key: (row: T) => K) => {
  const groups = new Map<K, T[]>();
  for (const row of rows)
    groups.set(key(row), [...(groups.get(key(row)) ?? []), row]);
  return groups;
};

/** The one line that a free text names. Null when it names none, or several. */
function lineIn(text: string | null) {
  const known = (text?.match(/(?<!\d)\d{5}(?!\d)/g) ?? []).filter(
    (line) => personLines.has(line) || sharedLines.has(line),
  );
  const [line, ...others] = new Set(known);
  return line && others.length === 0 ? line : null;
}

export function buildEverydayExport(
  data: TaxbookData,
  { today, missingFiles }: { today: string; missingFiles: ReadonlySet<string> },
): EverydayExport {
  const files: EverydayExport["files"] = [];
  const paths = new Set<string>();
  let bytes = 0;
  const entries: Row[] = [];
  const claims: Row[] = [];
  const returns: Row[] = [];
  const events: Row[] = [];
  const documents: Row[] = [];
  const typedPaychecks: EverydayExport["typedPaychecks"] = [];

  // Counted from the tables themselves, so that a row that nothing below looks at shows.
  const adjustments = data.filings.filter(({ kind }) => kind === "adjustment");
  const tallies = new Map<string, Tally>(
    Object.entries({
      "Tax years": data.taxYears,
      "Tax items": data.taxItems,
      Records: data.records,
      "Tax documents": data.taxDocuments,
      "Self-employment businesses": data.businessActivities,
      "Self-employment records": data.businessRecords,
      "CRA reference documents": data.craReferenceDocuments,
      Returns: data.filings.filter(({ kind }) => kind !== "adjustment"),
      "Amounts on filed returns": data.filingItemValues,
      Adjustments: adjustments,
      Assessments: data.assessments,
      Files: [
        ...data.recordAttachments,
        ...data.taxDocumentAttachments,
        ...data.businessRecordAttachments,
        ...data.craReferenceDocumentAttachments,
        ...data.filingAttachments,
        ...data.assessmentAttachments,
      ],
      Jobs: data.employments,
      Paycheques: data.paycheques,
    }).map(([what, rows]) => [
      what,
      { what, there: rows.length, taken: 0, not: new Map<string, number>() },
    ]),
  );
  const tally = (what: string, reason: string | null = null) => {
    const one = tallies.get(what)!;
    if (reason === null) one.taken += 1;
    else one.not.set(reason, (one.not.get(reason) ?? 0) + 1);
  };
  /** What someone still has to look at, by year. */
  const remarks: { year: number; text: string; full?: string }[] = [];

  const yearOf = new Map(data.taxYears.map(({ id, year }) => [id, year]));
  const inOrder = [...data.people].sort(
    (one, other) => one.sortOrder - other.sortOrder || one.id - other.id,
  );
  // The import knows people by name, so two of one name need two.
  const people = new Map(
    inOrder.map(({ id, name }, index) => {
      const before = inOrder
        .slice(0, index)
        .filter((other) => other.name.toLowerCase() === name.toLowerCase());
      return [id, before.length > 0 ? `${name} (${before.length + 1})` : name];
    }),
  );
  const nameOf = (id: number | null) => (id ? (people.get(id) ?? null) : null);
  const attachments = <T extends Attachment>(
    rows: T[],
    owner: (row: T) => number,
  ) => new Map(rows.map((row) => [owner(row), row]));
  const recordFiles = attachments(
    data.recordAttachments,
    ({ recordId }) => recordId,
  );
  const documentFiles = attachments(
    data.taxDocumentAttachments,
    ({ taxDocumentId }) => taxDocumentId,
  );
  const businessFiles = attachments(
    data.businessRecordAttachments,
    ({ businessRecordId }) => businessRecordId,
  );
  const referenceFiles = attachments(
    data.craReferenceDocumentAttachments,
    ({ craReferenceDocumentId }) => craReferenceDocumentId,
  );
  const filingFiles = attachments(
    data.filingAttachments,
    ({ filingId }) => filingId,
  );
  const assessmentFiles = attachments(
    data.assessmentAttachments,
    ({ assessmentId }) => assessmentId,
  );

  const attach = (
    year: number,
    record: string,
    file: Attachment | undefined,
    purpose: string | null = null,
  ) => {
    if (!file) return;
    if (missingFiles.has(file.fileId)) {
      tally("Files", "Missing in the backup");
      remarks.push({
        year,
        text: `The file ${quoted(file.fileName)} is missing in the backup.`,
      });
      return;
    }
    if (file.sizeBytes > maxFileBytes) {
      tally("Files", "Over 20 MB");
      remarks.push({
        year,
        text: `The file ${quoted(file.fileName)} is over 20 MB. Save it from Taxbook.`,
      });
      return;
    }
    tally("Files");
    const extension = /\.[a-z0-9]{1,8}$/i.exec(file.fileName)?.[0] ?? "";
    const name = fileNamePart(
      file.fileName.slice(0, file.fileName.length - extension.length),
    );
    let path = `files/${year}/${name}${extension}`;
    for (let copy = 2; paths.has(path.toLowerCase()); copy += 1) {
      path = `files/${year}/${name} (${copy})${extension}`;
    }
    paths.add(path.toLowerCase());
    bytes += file.sizeBytes;
    files.push({ fileId: file.fileId, path });
    documents.push({ record, file: path, purpose });
  };

  const fitting = (year: number, of: string, notes: string) => {
    if (notes.length <= maxNotes) return notes || null;
    remarks.push({
      year,
      text: `The notes of ${quoted(of)} are too long. In full:`,
      full: notes,
    });
    const ending = "\n\n[The rest did not fit.]";
    return notes.slice(0, maxNotes - ending.length) + ending;
  };

  /** One document or amount on a line, with everything that has no field of its own in its notes. */
  const addEntry = (row: {
    id: string;
    year: number;
    person: number | null;
    line: string | null;
    title: string | null;
    from?: string | null;
    slip?: string | null;
    date?: string | null;
    cents?: number | null;
    notes: string;
  }) => {
    const { id, year, slip = null, cents = null } = row;
    const label = row.title ?? slip ?? "";
    let { line, notes } = row;
    if (line && personLines.has(line) && row.person === null) {
      remarks.push({
        year,
        text: `${quoted(label)} belongs on one person's return (line ${line}), but was the household's here. It is kept with the year under Other. Move it to the line of the right person.`,
      });
      notes = joined([`Line in the old Taxbook: ${line}`, notes]);
      line = kept;
    }
    if (label.length > maxTitle) notes = joined([label, notes]);
    const day = row.date && isDay(row.date) ? row.date : null;
    if (row.date && !day) notes = joined([`Date: ${row.date}`, notes]);
    entries.push({
      id,
      year,
      person: nameOf(row.person),
      from: row.from ?? null,
      slip,
      line,
      title: row.title?.slice(0, maxTitle) ?? null,
      date: day,
      amount: optional(cents),
      notes: fitting(year, label, notes),
    });
  };

  // Where each item goes

  const employmentOf = new Map(
    data.employments.map((employment) => [employment.taxItemId, employment]),
  );
  const duesOf = new Map(
    data.employments.flatMap((employment) =>
      employment.unionDuesTaxItemId === null
        ? []
        : [[employment.unionDuesTaxItemId, employment] as const],
    ),
  );
  const premiumsOf = new Map(
    data.employments.flatMap((employment) =>
      employment.phspTaxItemId === null
        ? []
        : [[employment.phspTaxItemId, employment] as const],
    ),
  );
  const businessOf = new Map(
    data.businessActivities.map((activity) => [activity.taxItemId, activity]),
  );

  /** Its line, or null when nothing here says for certain which one it is. */
  const lineOf = (item: Item): string | null => {
    if (item.taxTreatment) return treatmentLines[item.taxTreatment];
    const named = lineIn(item.taxLineReference);
    if (named) return named;
    return item.type === "other" && !item.taxLineReference ? kept : null;
  };
  /** What the import then asks about. No line is called like this. */
  const questionOf = (item: Item) =>
    `${item.name} (${[itemTypeLabels[item.type], item.taxLineReference]
      .filter(Boolean)
      .join(", ")})`.slice(0, maxTitle);

  const recordsOf = groupBy(data.records, ({ taxItemId }) => taxItemId);
  const documentsOf = groupBy(data.taxDocuments, ({ taxItemId }) => taxItemId);
  const itemsById = new Map(data.taxItems.map((item) => [item.id, item]));

  for (const item of data.taxItems) {
    const year = yearOf.get(item.taxYearId)!;
    const employment = employmentOf.get(item.id);
    const dues = duesOf.get(item.id);
    const premiums = premiumsOf.get(item.id);
    const business = businessOf.get(item.id);
    const certain = lineOf(item);
    const line = certain ?? questionOf(item);
    const own = recordsOf.get(item.id) ?? [];
    const slips = documentsOf.get(item.id) ?? [];
    const amount = item.actualAmountCents;

    // What the form filled in by itself says nothing.
    const isSuggested =
      item.taxTreatment !== null &&
      item.taxLineReference === taxTreatmentLineSuggestions[item.taxTreatment];
    const mapped = certain && item.taxLineReference && !isSuggested;
    const other = lineIn(item.taxLineReference);
    if (mapped && other && other !== certain) {
      remarks.push({
        year,
        text: `${quoted(item.name)} is on line ${certain} because of its treatment here, but its reference says ${other}. Move it if the reference is right.`,
      });
    }
    const context = joined([
      mapped && other !== certain
        ? `Line in the old Taxbook: ${item.taxLineReference}`
        : null,
      item.notes?.trim(),
    ]);
    const expected =
      item.expectedAmountCents !== null && item.expectedAmountCents !== amount
        ? `Expected: ${decimal(item.expectedAmountCents)}`
        : null;

    const addDocument = (
      document: (typeof slips)[number],
      more: { cents: number | null; notes: string },
    ) => {
      const id = `document-${document.id}`;
      const person = document.personId ?? item.personId;
      const type = taxDocumentDisplayType(document);
      const kind =
        document.type === "rrsp_contribution_receipt"
          ? "RRSP receipt"
          : document.type === "fhsa_tax_document"
            ? "T4FHSA"
            : (slipKinds.find((one) => slipKey(one) === slipKey(type)) ??
              "other");
      const file = documentFiles.get(document.id);
      // The employer is called here as in Tenure, so that the T4 stands beside that job's pay.
      const from = employment?.employerName ?? document.issuer;
      const isSlip = person !== null;
      // Only a T4 goes with pay. Without a line, the import takes the one that a slip has.
      const place = employment
        ? kind === "other" || !isSlip
          ? kept
          : null
        : line;
      addEntry({
        id,
        year,
        person,
        from,
        slip: isSlip ? kind : null,
        line: place,
        title: isSlip && kind !== "other" ? null : type,
        cents: more.cents,
        notes: joined([
          from === document.issuer ? null : `Issuer: ${document.issuer}`,
          document.notes?.trim(),
          more.notes,
        ]),
      });
      attach(year, id, file);
      tally("Tax documents");
      if (!isSlip) {
        remarks.push({
          year,
          text: `The ${type} from ${document.issuer} names no person, so it is a document and not a slip.`,
        });
      }
      if (!file && document.status !== "expected") {
        remarks.push({
          year,
          text: `The ${type} from ${document.issuer} was marked ${quoted(document.status)}, but has no file. Everyday OS shows it as still to come until it has one.`,
        });
      }
    };
    const addDocuments = () => {
      for (const document of slips)
        addDocument(document, { cents: null, notes: "" });
    };

    if (employment || dues) {
      tally(
        "Tax items",
        employment
          ? "Pay, which comes from Tenure"
          : "Union dues on paycheques, which come from Tenure",
      );
      if (item.notes?.trim()) {
        remarks.push({
          year,
          text: `Notes of ${quoted(item.name)}:`,
          full: item.notes.trim(),
        });
      }
      addDocuments();
      continue;
    }

    if (business) {
      const mine = data.businessRecords.filter(
        ({ businessActivityId }) => businessActivityId === business.id,
      );
      for (const record of mine) {
        const id = `business-record-${record.id}`;
        const category =
          record.expenseCategory &&
          businessExpenseCategoryDetails[record.expenseCategory];
        addEntry({
          id,
          year,
          person: business.personId,
          from: business.name,
          line: businessLine,
          title: record.description,
          date: record.date,
          cents:
            record.kind === "revenue"
              ? record.amountCents
              : -record.amountCents,
          notes: joined([
            category
              ? `Expense: ${category.label} (T2125 line ${category.line})`
              : "Revenue",
            record.notes?.trim(),
          ]),
        });
        attach(year, id, businessFiles.get(record.id));
        tally("Self-employment records");
      }
      if (mine.length === 0) {
        tally("Self-employment businesses", "Nothing was entered for them");
        tally("Tax items", "Of a business without records");
        remarks.push({
          year,
          text: `The business ${quoted(business.name)} of ${nameOf(business.personId)} has no records.`,
        });
      } else {
        tally("Self-employment businesses");
        tally("Tax items");
      }
      if (item.notes?.trim()) {
        remarks.push({
          year,
          text: `Notes of ${quoted(item.name)}:`,
          full: item.notes.trim(),
        });
      }
      addDocuments();
      continue;
    }

    if (
      premiums &&
      !amount &&
      own.length === 0 &&
      slips.length === 0 &&
      !context
    ) {
      tally("Tax items", "Health premiums on paycheques, without an amount");
      continue;
    }

    tally("Tax items");
    if (certain === null) {
      remarks.push({
        year,
        text: `${quoted(item.name)} has no line that is certain. The import asks which one it is.`,
      });
    } else if (certain === employmentLine) {
      const isT4 =
        own.length === 0 && slips.length === 1 && slips[0]?.type === "t4";
      remarks.push({
        year,
        text: isT4
          ? `The amount of ${quoted(item.name)} (${optional(amount) ?? "none"}) was typed in and is now box 14 of its T4. Compare it with the T4.`
          : `${quoted(item.name)} is pay that was typed in as a tax item. Everyday OS takes pay from Tenure or from a T4 only, so the import refuses it. Add the job in Tenure, or enter its T4.`,
      });
    }
    if (premiums) {
      remarks.push({
        year,
        text: `${quoted(item.name)} (${optional(amount) ?? "no amount"}) was added up from paycheques, and is one entry on line ${certain}. Delete it when you enter box 85 of the T4, or it counts twice.`,
      });
    }

    if (own.length > 0) {
      for (const [index, record] of own.entries()) {
        const id = `record-${record.id}`;
        addEntry({
          id,
          year,
          person: record.personId ?? item.personId,
          line,
          title: record.description,
          date: record.date,
          cents: record.amountCents,
          notes: joined([
            record.notes?.trim(),
            `Tax item: ${item.name}`,
            index === 0 ? context : null,
          ]),
        });
        attach(year, id, recordFiles.get(record.id));
        tally("Records");
      }
      if (expected) {
        remarks.push({
          year,
          text: `${quoted(item.name)} comes to ${optional(amount)} from ${count(own.length, "record")}. ${expected}.`,
        });
      }
      if (slips.length > 0) {
        remarks.push({
          year,
          text: `The amount of ${quoted(item.name)} is on its ${count(own.length, "record")}, so ${count(slips.length, "tax document")} of it came without one. Everyday OS points that out.`,
        });
      }
      addDocuments();
      continue;
    }

    // With one document, the amount is what that document says.
    const [only, ...others] = slips;
    if (only && others.length === 0) {
      addDocument(only, {
        cents: amount,
        notes: joined([`Tax item: ${item.name}`, expected, context]),
      });
      continue;
    }
    addEntry({
      id: `item-${item.id}`,
      year,
      person: item.personId,
      from: premiums?.employerName ?? null,
      line,
      title: item.name,
      cents: amount,
      notes: joined([expected, context]),
    });
    if (slips.length > 0) {
      remarks.push({
        year,
        text: `${quoted(item.name)} has one amount (${optional(amount) ?? "none"}) and ${slips.length} tax documents. The amount is an entry of its own. Enter what each document says and then delete that entry.`,
      });
      addDocuments();
    }
  }

  for (const reference of data.craReferenceDocuments) {
    const year = yearOf.get(reference.taxYearId)!;
    const id = `reference-${reference.id}`;
    addEntry({
      id,
      year,
      person: reference.personId,
      from: "Canada Revenue Agency",
      line: kept,
      title: reference.title,
      date: reference.documentDate,
      notes: joined([
        craReferenceCategoryLabels[reference.category],
        reference.reportingPeriodLabel &&
          `Period: ${reference.reportingPeriodLabel}`,
        reference.notes?.trim(),
      ]),
    });
    attach(year, id, referenceFiles.get(reference.id));
    tally("CRA reference documents");
  }

  // Returns and what came of them

  const canFile = (year: number) => year < Number(today.slice(0, 4));
  const assessmentOf = new Map(
    data.assessments.map((assessment) => [assessment.filingId, assessment]),
  );
  const isEventDay = (day: string | null, year: number): day is string =>
    day !== null && isDay(day) && day >= `${year}-01-01` && day <= today;

  /** Each amount a return was filed with, and the ones that have no line for certain. */
  const filedValues = (filing: Filing, year: number) => {
    const values = data.filingItemValues.filter(
      ({ filingId }) => filingId === filing.id,
    );
    const amounts = new Map<string, number>();
    const texts: string[] = [];
    let absent = "";
    for (const value of values) {
      const item = value.taxItemId ? itemsById.get(value.taxItemId) : undefined;
      // The item can have moved to another line since.
      const line =
        item && item.taxLineReference === value.taxLineReference
          ? lineOf(item)
          : lineIn(value.taxLineReference);
      const counts =
        line !== null &&
        line !== kept &&
        (value.amountCents >= 0 || canBeLoss.has(line));
      if (counts)
        amounts.set(line, (amounts.get(line) ?? 0) + value.amountCents);
      if (!counts || value.differenceNote) {
        const reference = value.taxLineReference
          ? ` (${value.taxLineReference})`
          : "";
        texts.push(
          `${value.itemName}${reference}: ${decimal(value.amountCents)}${value.differenceNote ? `. ${value.differenceNote}` : ""}`,
        );
      }
      if (!counts) {
        remarks.push({
          year,
          text: `${quoted(value.itemName)} was on ${nameOf(filing.personId)}'s return with ${decimal(value.amountCents)}, but not on a line that is certain. The amount is in the notes of the return. After the import, check its line under “What was filed”.`,
        });
      }
      tally("Amounts on filed returns");
    }
    if (filing.kind === "original_return" && filing.status !== "preparing") {
      const person = nameOf(filing.personId);
      const unsaid = data.taxItems.filter((item) => {
        const line = lineOf(item);
        return (
          item.taxYearId === filing.taxYearId &&
          item.personId === filing.personId &&
          (item.actualAmountCents ?? 0) !== 0 &&
          line !== kept &&
          !values.some(({ taxItemId }) => taxItemId === item.id)
        );
      });
      if (values.length === 0) {
        remarks.push({
          year,
          text: `Taxbook doesn't know what ${person}'s return was filed with. Everyday OS copies what is there for the year, so compare it with the return itself.`,
        });
      } else if (unsaid.length > 0) {
        const list = unsaid
          .map(
            (item) => `${item.name}: ${decimal(item.actualAmountCents ?? 0)}`,
          )
          .join("\n");
        absent = `Not among the filed amounts in the old Taxbook:\n${list}`;
        remarks.push({
          year,
          text: `These were not among the amounts that ${person}'s return was filed with. Everyday OS copies what is there now, so compare them with the return itself:`,
          full: list,
        });
      }
    }
    return {
      amounts,
      text: joined([
        texts.length > 0 &&
          `Filed amounts in the old Taxbook:\n${texts.join("\n")}`,
        absent,
      ]),
    };
  };

  const keepPaper = (
    filing: Filing,
    year: number,
    {
      title,
      date,
      notes,
    }: { title: string; date?: string | null; notes: string },
  ) => {
    const id = `filing-${filing.id}`;
    addEntry({
      id,
      year,
      person: filing.personId,
      line: kept,
      title,
      date: date ?? null,
      notes,
    });
    attach(year, id, filingFiles.get(filing.id));
  };

  // What came later is only imported with the return it is about.
  const returnOf = (filing: Filing) => {
    const original = data.filings.find(
      (one) =>
        one.kind === "original_return" &&
        one.taxYearId === filing.taxYearId &&
        one.personId === filing.personId,
    );
    return original &&
      original.status !== "preparing" &&
      canFile(yearOf.get(original.taxYearId)!)
      ? `filing-${original.id}`
      : null;
  };

  for (const filing of data.filings) {
    const year = yearOf.get(filing.taxYearId)!;
    const person = nameOf(filing.personId);
    const file = filingFiles.get(filing.id);
    const isOriginal = filing.kind === "original_return";
    const what = isOriginal ? "Returns" : "Adjustments";
    const isSent = filing.status !== "preparing" && canFile(year);
    const values = filedValues(filing, year);
    const copy =
      filing.status !== "preparing" && filing.returnCopyStatus === "unavailable"
        ? "There is no copy of what was sent."
        : null;

    if (isOriginal && isSent) {
      const day =
        isEventDay(filing.submissionDate, year) &&
        filing.submissionDate > `${year}-12-31`
          ? filing.submissionDate
          : null;
      returns.push({
        id: `filing-${filing.id}`,
        year,
        person,
        filed_on: day,
        result: optional(filing.expectedResultCents),
        notes: fitting(
          year,
          `${person}'s return`,
          joined([
            filing.notes?.trim(),
            filing.submissionDate && !day
              ? `Submission date in the old Taxbook: ${filing.submissionDate}`
              : null,
            copy,
            values.text,
          ]),
        ),
        ...Object.fromEntries(
          [...values.amounts].map(([line, cents]) => [line, decimal(cents)]),
        ),
      });
      attach(year, `filing-${filing.id}`, file, "tax-return");
      tally(what);
      for (const [line, cents] of values.amounts) {
        if (!sharedLines.has(line) || cents === 0) continue;
        claims.push({ year, line, person, amount: decimal(cents) });
      }
    } else if (isOriginal) {
      const notes = joined([
        filing.expectedResultCents === null
          ? null
          : `Expected result: ${refund(filing.expectedResultCents)}`,
        filing.submissionDate && `Submission date: ${filing.submissionDate}`,
        filing.notes?.trim(),
        values.text,
        values.amounts.size > 0 &&
          `Prepared amounts:\n${[...values.amounts].map(([line, cents]) => `${line}: ${decimal(cents)}`).join("\n")}`,
      ]);
      if (!notes && !file) {
        tally(what, "Still being prepared, with nothing in them");
      } else {
        keepPaper(filing, year, {
          title: "Return that was being prepared",
          notes,
        });
        tally(what);
        remarks.push({
          year,
          text: `${person}'s return was not filed yet. What was said about it is kept with the year under Other. Mark it as filed in Everyday OS once it is.`,
        });
      }
    } else {
      const reason = filing.reason?.trim() ?? "";
      const affected = data.filingAffectedTaxItems
        .filter(({ filingId }) => filingId === filing.id)
        .flatMap(({ taxItemId }) => itemsById.get(taxItemId)?.name ?? []);
      const notes = joined([
        reason,
        affected.length > 0 && `About: ${affected.join(", ")}`,
        filing.expectedChangeCents === null
          ? null
          : `Expected change: ${refund(filing.expectedChangeCents)}`,
        filing.notes?.trim(),
        copy,
      ]);
      if (isSent && isEventDay(filing.submissionDate, year)) {
        events.push({
          id: `filing-${filing.id}`,
          year,
          person,
          return: returnOf(filing),
          // Taxbook doesn't say which of CRA's two ways it was, so the import asks.
          type: `Adjustment: ${reason}`.slice(0, maxTitle),
          date: filing.submissionDate,
          amount: null,
          notes: fitting(year, `${person}'s adjustment`, notes),
        });
        attach(year, `filing-${filing.id}`, file);
        remarks.push({
          year,
          text: `The import asks whether ${person}'s adjustment ${quoted(reason)} was sent by ReFILE or as a T1 adjustment.`,
        });
      } else {
        keepPaper(filing, year, {
          title: "Adjustment",
          date: filing.submissionDate,
          notes,
        });
        remarks.push({
          year,
          text: `${person}'s adjustment ${quoted(reason)} ${isSent ? "has no day it was sent" : "was not sent yet"}, so it is kept with the year under Other.`,
        });
      }
      tally(what);
    }
    if (filing.returnCopyStatus === "attached" && !file) {
      remarks.push({
        year,
        text: `The file of ${person}'s ${isOriginal ? "return" : "adjustment"} is missing in the backup.`,
      });
    }

    const assessment = assessmentOf.get(filing.id);
    if (!assessment) continue;
    const { assessmentDate: date, refundOrPaymentDate: paidOn } = assessment;
    const id = `assessment-${assessment.id}`;
    const notes = joined([
      assessment.notes?.trim(),
      paidOn && `Refund or payment date: ${paidOn}`,
    ]);
    const isNotice = assessment.kind === "notice_of_assessment";
    if (isEventDay(date, year)) {
      events.push({
        id,
        year,
        person,
        return: returnOf(filing),
        type: assessment.kind,
        date,
        amount: isNotice ? optional(assessment.assessedResultCents) : null,
        notes: fitting(
          year,
          `${person}'s assessment`,
          joined([
            !isNotice && assessment.assessedResultCents !== null
              ? `Result in the old Taxbook: ${refund(assessment.assessedResultCents)}`
              : null,
            notes,
          ]),
        ),
      });
      if (!isNotice && assessment.assessedResultCents !== null) {
        remarks.push({
          year,
          text: `${person}'s reassessment of ${date} says ${refund(assessment.assessedResultCents)}, but not whether that is the whole year or only the change. It is in the notes. Enter what the whole year comes to in Everyday OS.`,
        });
      }
    } else {
      addEntry({
        id,
        year,
        person: filing.personId,
        line: kept,
        title: isNotice ? "Notice of assessment" : "Notice of reassessment",
        date,
        notes: joined([
          assessment.assessedResultCents === null
            ? null
            : `Result: ${refund(assessment.assessedResultCents)}`,
          notes,
        ]),
      });
      remarks.push({
        year,
        text: `The date of ${person}'s assessment (${date}) can't be right, so it is kept with the year under Other.`,
      });
    }
    attach(year, id, assessmentFiles.get(assessment.id));
    tally("Assessments");
    if (paidOn) {
      remarks.push({
        year,
        text: `${person}'s money for the assessment of ${date} moved on ${paidOn}. Taxbook has no amount for it, so add it as a payment in Everyday OS.`,
      });
    }
  }

  // Pay

  const pay = data.employments.map((employment) => {
    const year = yearOf.get(employment.taxYearId)!;
    const person = nameOf(employment.personId);
    const paycheques = data.paycheques
      .filter(({ employmentId }) => employmentId === employment.id)
      .sort((one, other) => one.payDate.localeCompare(other.payDate));
    const typedRows: Row[] = [];
    for (const paycheque of paycheques) {
      if (paycheque.syncedFromTenure) {
        tally("Paycheques", "Copied from Tenure");
        continue;
      }
      tally("Paycheques", "Typed in here, so listed to check in Tenure");
      const inParts =
        paycheque.federalIncomeTaxCents + paycheque.manitobaIncomeTaxCents > 0;
      typedRows.push({
        pay_date: paycheque.payDate,
        gross: decimal(paycheque.grossPayCents),
        ...Object.fromEntries(
          // A zero that the job has a field for was entered. The others are only empty columns.
          deductionColumns.map(([column, field, enabled]) => [
            column,
            (paycheque[field] === 0 && !employment[enabled]) ||
            (inParts && column === "income_tax")
              ? null
              : decimal(paycheque[field]),
          ]),
        ),
        net: decimal(paycheque.netPayCents),
      });
    }
    if (typedRows.length > 0) {
      typedPaychecks.push({
        file: `_paycheques ${year} ${fileNamePart(employment.employerName)}, ${fileNamePart(person ?? "")} (${employment.id}).csv`,
        rows: typedRows,
      });
    }
    tally("Jobs", "They come from Tenure");
    const total = (field: (typeof deductionColumns)[number][1]) =>
      decimal(sum(paycheques.map((one) => one[field])));
    return {
      year,
      isLinked: employment.tenureEmploymentId !== null,
      text: [
        `${person}, ${employment.employerName}, paid ${payFrequencyLabels[employment.payFrequency].toLowerCase()}${employment.endDate ? ` until ${employment.endDate}` : ""}: ${paycheques.length} paycheques, ${typedRows.length} typed in here`,
        `gross ${decimal(sum(paycheques.map((one) => one.grossPayCents)))}`,
        `income tax ${total("incomeTaxCents")}`,
        `CPP ${total("cppCents")}`,
        `CPP2 ${total("cpp2Cents")}`,
        `EI ${total("eiCents")}`,
        `union dues ${total("unionDuesCents")}`,
      ].join(", "),
    };
  });

  for (const { year, status } of data.taxYears) {
    tally("Tax years");
    if (status !== "tracking") {
      remarks.push({
        year,
        text: `The year was marked ${quoted(status)}. Everyday OS works that out from the returns.`,
      });
    }
    const open = data.taxItems.filter(
      (item) =>
        yearOf.get(item.taxYearId) === year &&
        item.status !== "complete" &&
        !employmentOf.has(item.id) &&
        !duesOf.has(item.id),
    );
    if (open.length > 0) {
      remarks.push({
        year,
        text: `Not marked complete, which has no field there: ${open.map(({ name }) => quoted(name)).join(", ")}.`,
      });
    }
    const unclaimed = [
      ...new Set(
        entries.flatMap(({ year: of, line }) =>
          of === year && line && sharedLines.has(String(line))
            ? [String(line)]
            : [],
        ),
      ),
    ].filter(
      (line) =>
        !claims.some((claim) => claim.year === year && claim.line === line),
    );
    // On a line that someone claims, an item can still be on no return.
    const beside = data.taxItems.filter((item) => {
      const line = lineOf(item);
      return (
        yearOf.get(item.taxYearId) === year &&
        item.personId === null &&
        (item.actualAmountCents ?? 0) !== 0 &&
        line !== null &&
        claims.some((claim) => claim.year === year && claim.line === line) &&
        !data.filingItemValues.some(({ taxItemId }) => taxItemId === item.id)
      );
    });
    if (beside.length > 0) {
      remarks.push({
        year,
        text: `On a line that someone claimed, but on no filed return: ${beside.map((item) => `${quoted(item.name)} (${optional(item.actualAmountCents)})`).join(", ")}. The claim says less than the line because of it.`,
      });
    }
    if (unclaimed.length > 0) {
      remarks.push({
        year,
        text: `No filed return says who claimed line ${unclaimed.join(", ")}. The amounts are there for the household and count for nobody. Choose who claims them in Everyday OS.`,
      });
    }
  }

  const tables = {
    // The newest first, because the import shows the first one.
    tax_years: data.taxYears
      .map(({ year }) => ({ year }))
      .sort((one, other) => other.year - one.year),
    tax_entries: entries,
    tax_claims: claims,
    tax_returns: returns,
    tax_return_events: events,
    documents,
  };
  for (const one of tallies.values()) {
    const unseen = one.there - one.taken - sum([...one.not.values()]);
    if (unseen !== 0) {
      one.not.set("NOT LOOKED AT. Don't rely on this export", unseen);
    }
  }
  const rows = sum(Object.values(tables).map(({ length }) => length));
  // The tables and the report count as files too.
  const inZip =
    files.length + Object.keys(tables).length + typedPaychecks.length + 1;

  // What was there against what is in the files, without what comes from Tenure.
  const before = sum(
    data.taxItems.flatMap((item) =>
      employmentOf.has(item.id) || duesOf.has(item.id)
        ? []
        : [item.actualAmountCents ?? 0],
    ),
  );
  const after = sum(
    entries.map(({ amount }) => Math.round(Number(amount ?? 0) * 100)),
  );

  return {
    tables,
    files,
    typedPaychecks,
    tallies: [...tallies.values()],
    report: reportText({
      tables,
      tallies: [...tallies.values()],
      remarks,
      typedPaychecks,
      tooLarge:
        rows > maxRows || inZip > maxFiles || bytes > maxBytes
          ? `The export has ${rows} rows, ${inZip} files and ${Math.ceil(bytes / 1024 ** 2)} MB. One import takes ${maxRows} rows, ${maxFiles} files and 2048 MB, so it has to be split before it can be imported.`
          : null,
      dropped: notCarried(data),
      people: inOrder.map(({ id }) => people.get(id) ?? ""),
      pay: pay.sort((one, other) => one.year - other.year),
      before,
      after,
    }),
  };
}

/** What is only how Taxbook itself was set up, or a state Everyday OS works out. */
function notCarried(data: TaxbookData) {
  const [home] = data.households;
  const active = data.taxYears.find(({ isActive }) => isActive);
  const statuses = [...groupBy(data.taxDocuments, ({ status }) => status)]
    .map(([status, own]) => `${own.length} ${status}`)
    .join(", ");
  return [
    home && `The name of the household: ${home.name}`,
    home?.tenureLastSyncAt &&
      `When paycheques were last copied from Tenure: ${home.tenureLastSyncAt}. Later ones are only there`,
    active && `The active year: ${active.year}. There is none in Everyday OS`,
    statuses &&
      `The status of tax documents: ${statuses}. There, one with a file is received`,
  ].filter((line): line is string => Boolean(line));
}

const heading = (text: string) => `${text}\n${"=".repeat(text.length)}`;
const count = (many: number, one: string) =>
  `${many} ${one}${many === 1 ? "" : "s"}`;

function reportText({
  tables,
  tallies,
  remarks,
  typedPaychecks,
  tooLarge,
  dropped,
  people,
  pay,
  before,
  after,
}: {
  tables: Record<string, Row[]>;
  tallies: Tally[];
  remarks: { year: number; text: string; full?: string }[];
  typedPaychecks: EverydayExport["typedPaychecks"];
  tooLarge: string | null;
  dropped: string[];
  people: string[];
  pay: { year: number; isLinked: boolean; text: string }[];
  before: number;
  after: number;
}) {
  const once = remarks.filter(
    (remark, index) =>
      remarks.findIndex(
        (other) =>
          other.year === remark.year &&
          other.text === remark.text &&
          other.full === remark.full,
      ) === index,
  );
  const totals = [
    ...groupBy(tables.tax_entries ?? [], ({ year }) => Number(year)),
  ]
    .sort(([one], [other]) => one - other)
    .flatMap(([year, ofYear]) => [
      `${year}: ${count(ofYear.length, "amount")} and slips, ${count((tables.documents ?? []).filter(({ file }) => String(file).startsWith(`files/${year}/`)).length, "file")}`,
      ...[...groupBy(ofYear, ({ line, slip }) => lineLabel(line, slip))]
        .sort(([one], [other]) => one.localeCompare(other))
        .map(([line, rows]) => {
          const amountOf = (own: Row[]) => {
            const known = own.flatMap(({ amount }) => amount ?? []);
            return known.length === 0
              ? "no amount"
              : decimal(
                  sum(known.map((amount) => Math.round(Number(amount) * 100))),
                );
          };
          const shared = sharedLines.has(line);
          const each = [...groupBy(rows, ({ person }) => person)].map(
            ([person, own]) => `${person ?? "household"} ${amountOf(own)}`,
          );
          const claimed = (tables.tax_claims ?? [])
            .filter((claim) => claim.year === year && claim.line === line)
            .map(({ person, amount }) => `${person} ${amount}`);
          const parts = shared
            ? [
                `all ${amountOf(rows)}`,
                claimed.length > 0
                  ? `claimed by ${claimed.join(", ")}`
                  : "claimed by nobody",
              ]
            : each;
          return `  ${line}: ${parts.join("; ")} (${count(rows.length, "document")})`;
        }),
    ]);

  return (
    [
      heading("How many there were, and how many are in the export"),
      ...tallies.map(({ what, there, taken, not }) =>
        [
          `${what}: ${there} there, ${taken} in the export`,
          ...[...not].map(([reason, many]) => `  ${many} not: ${reason}`),
        ].join("\n"),
      ),
      `Amounts: ${decimal(before)} there, ${decimal(after)} in the export${before === after ? "" : ". THEY DIFFER. Don't rely on this export"}. Pay and union dues on paycheques are not in either.`,
      heading("What the import has to show before you save it"),
      Object.entries(tables)
        .map(([name, rows]) => `${name}: ${count(rows.length, "row")}`)
        .join("\n"),
      ...(tooLarge ? [tooLarge] : []),
      `People: ${people.join(", ")}. The import asks who it is when it doesn't know a name. Add them to your household there, in this order.`,
      heading("Totals to compare after the import"),
      totals.length > 0 ? totals.join("\n") : "There are no amounts.",
      heading("Pay to compare with Tenure"),
      pay.length > 0
        ? pay
            .map(
              ({ year, isLinked, text }) =>
                `${year}: ${text}${isLinked ? "" : ". This job was not linked to Tenure"}`,
            )
            .join("\n")
        : "There are no jobs.",
      typedPaychecks.length > 0
        ? [
            "These paycheques were typed in here and may be missing in Tenure. Each file can be imported on the page of its job, once the underscore is taken off its name.",
            ...typedPaychecks.map(({ file, rows }) =>
              [
                file,
                ...rows.map(
                  ({ pay_date, gross, net }) =>
                    `  ${pay_date}: gross ${gross}, net ${net}`,
                ),
              ].join("\n"),
            ),
          ].join("\n")
        : "Every paycheque was copied from Tenure.",
      heading("Not taken over, because it works differently there"),
      dropped.length > 0
        ? dropped.map((line) => `- ${line}.`).join("\n")
        : "Nothing.",
      heading("To check or to enter by hand"),
      once.length > 0
        ? [...groupBy(once, ({ year }) => year)]
            .sort(([one], [other]) => one - other)
            .map(([year, own]) =>
              [
                String(year),
                ...own.map(({ text, full }) =>
                  full
                    ? `- ${text}\n\n${full.replace(/^/gm, "    ")}\n`
                    : `- ${text}`,
                ),
              ].join("\n"),
            )
            .join("\n\n")
        : "Nothing.",
    ].join("\n\n") + "\n"
  );
}

const lineLabel = (line: Cell, slip: Cell) => {
  if (line) return String(line);
  const usual: Record<string, string> = { T4: employmentLine };
  return usual[String(slip)] ?? `usual line of a ${slip}`;
};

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
