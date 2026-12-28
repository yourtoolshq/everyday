import type { AccountTerms } from "~/lib/account-terms";
import type {
  Instrument,
  NamedHolding,
  Snapshot,
} from "~/lib/everyday-export/investments";
import type { Remark, Row, Tally } from "~/lib/everyday-export/shared";
import type { SaveSnapshotCommand } from "~/modules/investment-statements/domain/snapshot-dto";
import type * as schema from "~/server/db/schema";
import { accountEventTypeLabels } from "~/lib/account-events";
import {
  accountTermsChanged,
  hasAccountTerms,
  normalizeAccountTerms,
} from "~/lib/account-terms";
import { accountTypeLabels } from "~/lib/account-types";
import { documentTypeLabels, suggestDocumentTitle } from "~/lib/documents";
import {
  accountCurrency,
  currencies,
  describeDetails,
  nameHoldings,
  statementDetails,
} from "~/lib/everyday-export/investments";
import { reportText } from "~/lib/everyday-export/report";
import {
  count,
  dayOf,
  fileNamePart,
  fitted,
  groupBy,
  joined,
  nameKey,
  periodDays,
  quoted,
  uniqueNames,
  words,
} from "~/lib/everyday-export/shared";
import {
  describeTerms,
  termsNotes,
  termsRow,
} from "~/lib/everyday-export/terms";
import {
  buildExceptionsByAccount,
  buildMissingStatements,
} from "~/lib/statement-completeness";
import { defaultStatementFrequency } from "~/lib/statement-frequency";
import {
  identifierKinds,
  instrumentKinds,
} from "~/modules/investments/domain/enums";

export { toCsv } from "~/lib/everyday-export/shared";

// What Everyday OS imports: one CSV for each kind of record, with ids to refer to each other, and
// the original files. Everything there was is counted, and what is not taken over is listed with
// the reason, so that nothing is lost silently.

type Rows<Table extends { $inferSelect: object }> = Table["$inferSelect"][];

export type PassbookData = {
  households: Pick<(typeof schema.households)["$inferSelect"], "name">[];
  people: Rows<typeof schema.people>;
  institutions: Rows<typeof schema.institutions>;
  accounts: Rows<typeof schema.accounts>;
  accountOwnership: Rows<typeof schema.accountOwnership>;
  statementExpectations: Rows<typeof schema.statementExpectations>;
  statementPeriodExceptions: Rows<typeof schema.statementPeriodExceptions>;
  accountTermsSnapshots: Rows<typeof schema.accountTermsSnapshots>;
  accountEvents: Rows<typeof schema.accountEvents>;
  documents: Rows<typeof schema.documents>;
  documentEnrichments: Rows<typeof schema.documentEnrichments>;
  investmentStatementSnapshots: Rows<
    typeof schema.investmentStatementSnapshots
  >;
  investmentStatementTotals: Rows<typeof schema.investmentStatementTotals>;
  investmentStatementPositions: Rows<
    typeof schema.investmentStatementPositions
  >;
  investmentInstruments: Rows<typeof schema.investmentInstruments>;
  investmentInstrumentIdentifiers: Rows<
    typeof schema.investmentInstrumentIdentifiers
  >;
  investmentEntryDrafts: Rows<typeof schema.investmentEntryDrafts>;
  investmentEntryPreferences: Rows<typeof schema.investmentEntryPreferences>;
};

type Account = PassbookData["accounts"][number];
type Document = PassbookData["documents"][number];

/** What to compare with the account's page there. */
export type AccountSummary = {
  name: string;
  facts: string[];
  missing: string[];
  years: { year: string; contributions: string; withdrawals: string }[];
};

type Table =
  | "organizations"
  | "household"
  | "accounts"
  | "account_discussions"
  | "account_terms"
  | "statements"
  | "statement_holdings"
  | "documents";

export type EverydayExport = {
  tables: Record<Table, Row[]>;
  /** Where each stored file goes in the ZIP. */
  files: { fileId: string; path: string }[];
  tallies: Tally[];
  report: string;
};

const maxFileBytes = 20 * 1024 * 1024;
const maxImportBytes = 2 * 1024 ** 3;
/** What one import can have. */
const maxRows = 10_000;
const maxFiles = 5_000;

const statementFrequencies = {
  monthly: "monthly",
  quarterly: "quarterly",
  annually: "yearly",
  none: "none expected",
} as const;

const accountPurposes: Partial<Record<Document["type"], string>> = {
  agreement: "agreement",
  opening_document: "opening",
  closure_document: "closing",
  notice: "notice",
};

const byCreation = (
  one: { createdAt: string; id: string },
  other: { createdAt: string; id: string },
) =>
  one.createdAt.localeCompare(other.createdAt) ||
  one.id.localeCompare(other.id);

type Stated = {
  key: string;
  start: string;
  end: string;
  contributions: string | null;
  withdrawals: string | null;
};

/** As Everyday OS adds up a year: no month twice, and of two for one month the longer counts. */
function yearly(rows: Stated[], what: "contributions" | "withdrawals") {
  const kept: Stated[] = [];
  const months = ({ start, end }: Stated) =>
    Number(end.slice(5, 7)) - Number(start.slice(5, 7));
  for (const row of [...rows].sort(
    (one, other) => months(other) - months(one),
  )) {
    const isCounted = kept.some(
      (one) => one.start <= row.end && row.start <= one.end,
    );
    if (row[what] !== null && !isCounted) kept.push(row);
  }
  if (kept.length === 0) return "none entered";
  const cents = kept.reduce(
    (sum, row) => sum + Math.round(Number(row[what]) * 100),
    0,
  );
  return (cents / 100).toFixed(2);
}

export function buildEverydayExport(
  data: PassbookData,
  { today, missingFiles }: { today: string; missingFiles: ReadonlySet<string> },
): EverydayExport {
  const files: EverydayExport["files"] = [];
  const paths = new Set<string>();
  // In the order the import reads them, as each can name the ones before it.
  const tables: EverydayExport["tables"] = {
    organizations: [],
    household: [],
    accounts: [],
    account_discussions: [],
    account_terms: [],
    statements: [],
    statement_holdings: [],
    documents: [],
  };
  const remarks: Remark[] = [];
  const summaries: AccountSummary[] = [];

  // Counted from the tables themselves, so that a row that nothing below looks at shows.
  const isCash = ({ lineKind }: { lineKind: string }) => lineKind === "cash";
  const tallies = new Map<string, Tally>(
    Object.entries({
      People: data.people,
      Banks: data.institutions,
      "Bank icons": data.institutions.filter(({ iconFileId }) => iconFileId),
      Accounts: data.accounts,
      "Account owners": data.accountOwnership,
      "Periods marked not applicable": data.statementPeriodExceptions,
      "Entries of terms": data.accountTermsSnapshots,
      Activities: data.accountEvents,
      Statements: data.documents.filter(({ periodKey }) => periodKey),
      "Other documents": data.documents.filter(({ periodKey }) => !periodKey),
      Files: data.documents,
      "Investment details of statements": data.documentEnrichments,
      "Amounts at the top of a statement, by currency":
        data.investmentStatementTotals,
      "Holdings on statements": data.investmentStatementPositions.filter(
        (one) => !isCash(one),
      ),
      "Cash on statements": data.investmentStatementPositions.filter(isCash),
      "Stocks and funds": data.investmentInstruments,
      "Unfinished entries": data.investmentEntryDrafts,
    }).map(([what, rows]) => [
      what,
      { what, there: rows.length, taken: 0, not: new Map<string, number>() },
    ]),
  );
  const tally = (what: string, reason: string | null = null, many = 1) => {
    const one = tallies.get(what)!;
    if (reason === null) one.taken += many;
    else if (many > 0) one.not.set(reason, (one.not.get(reason) ?? 0) + many);
  };

  // People and banks

  const uniquePerson = uniqueNames();
  const people = new Map(
    [...data.people]
      .sort(
        (one, other) =>
          one.sortOrder - other.sortOrder || byCreation(one, other),
      )
      .map(({ id, displayName }) => {
        // Several owners are separated by a semicolon or a new line there.
        const name = displayName.trim().replace(/\s*[;\n\r]+\s*/g, ", ");
        const unique = uniquePerson(words(name) ?? "Person");
        if (unique !== displayName.trim()) {
          remarks.push({
            of: "People",
            text: `${quoted(displayName)} is called ${quoted(unique)} in the export. Choose who it is when the import asks.`,
          });
        }
        return [id, unique];
      }),
  );
  for (const person of people.values()) {
    tables.household.push({ person });
    tally("People");
  }

  const banks = new Map(
    data.institutions.map((bank) => [bank.id, bank.name.trim()]),
  );
  const icons: { fileId: string; bank: string }[] = [];
  for (const { id, name, website, notes, iconFileId } of data.institutions) {
    const address = website?.trim() ?? "";
    const link = /^https?:\/\//i.test(address) ? address : `https://${address}`;
    const isLink = /^https?:\/\/[^\s/?#]+\.[^\s]+$/i.test(link);
    const said = joined([
      address && !isLink && `Website: ${address}`,
      notes?.trim(),
    ]);
    const fittedNotes = fitted(said || null, 2_000);
    if (fittedNotes.cut) {
      remarks.push({
        of: "Banks",
        text: `The notes of ${quoted(name)} are too long. In full:`,
        full: said,
      });
    }
    tables.organizations.push({
      id,
      name: words(name),
      website: address && isLink ? link : null,
      notes: words(fittedNotes.text),
    });
    tally("Banks");
    if (iconFileId && missingFiles.has(iconFileId)) {
      tally("Bank icons", "Missing in the backup");
    } else if (iconFileId) {
      tally("Bank icons", "Add it on the bank’s page. It is in the ZIP");
      icons.push({ fileId: iconFileId, bank: name });
    }
  }
  const sameBanks = [
    ...groupBy(data.institutions, ({ name }) => nameKey(name)).values(),
  ].filter((same) => same.length > 1);
  for (const same of sameBanks) {
    remarks.push({
      of: "Banks",
      text: `${same.length} banks are called ${quoted(same[0]!.name)}. They become one organization, with the website and notes of the first.`,
      full: joined(
        same.slice(1).map((one) => joined([one.website, one.notes]) || null),
      ),
    });
  }

  // Files

  const addFile = (folder: string, document: Document) => {
    const { originalFilename: file, fileId } = document;
    const extension = /\.[a-z0-9]{1,8}$/i.exec(file)?.[0] ?? "";
    const name = fileNamePart(file.slice(0, file.length - extension.length));
    let path = `files/${folder}/${name}${extension}`;
    for (let copy = 2; paths.has(path.toLowerCase()); copy += 1) {
      path = `files/${folder}/${name} (${copy})${extension}`;
    }
    paths.add(path.toLowerCase());
    files.push({ fileId, path });
    return path;
  };
  for (const { fileId, bank } of icons) {
    // The import leaves out a file whose name starts with "_".
    let path = `icons/_${fileNamePart(bank)}`;
    for (let copy = 2; paths.has(path.toLowerCase()); copy += 1) {
      path = `icons/_${fileNamePart(bank)} (${copy})`;
    }
    paths.add(path.toLowerCase());
    files.push({ fileId, path });
  }

  // Investments

  const identifiersOf = groupBy(
    data.investmentInstrumentIdentifiers,
    ({ instrumentId }) => instrumentId,
  );
  const holdings = nameHoldings(
    [...data.investmentInstruments].sort(byCreation).map((instrument) => ({
      ...instrument,
      identifiers: [...(identifiersOf.get(instrument.id) ?? [])].sort(
        (one, other) =>
          identifierKinds.indexOf(one.kind) -
            identifierKinds.indexOf(other.kind) || byCreation(one, other),
      ),
    })),
    data.investmentStatementPositions,
  );
  const totalsOf = groupBy(
    data.investmentStatementTotals,
    ({ snapshotId }) => snapshotId,
  );
  const positionsOf = groupBy(
    data.investmentStatementPositions,
    ({ snapshotId }) => snapshotId,
  );
  const snapshotOf = new Map(
    data.investmentStatementSnapshots.map((snapshot) => [
      snapshot.enrichmentId,
      snapshot,
    ]),
  );
  /** What was entered for a document, and whether it was saved and not only started. */
  const detailsOf = new Map(
    data.documentEnrichments.map((enrichment) => {
      const stored = snapshotOf.get(enrichment.id);
      const snapshot: Snapshot | null = stored
        ? {
            ...stored,
            totals: totalsOf.get(stored.id) ?? [],
            positions: [...(positionsOf.get(stored.id) ?? [])].sort(
              (one, other) =>
                one.sortOrder - other.sortOrder || byCreation(one, other),
            ),
          }
        : null;
      const isSaved = enrichment.reviewStatus === "reviewed";
      return [enrichment.documentId, { snapshot, isSaved }];
    }),
  );
  const draftOf = new Map(
    data.investmentEntryDrafts.map((draft) => [
      draft.documentId,
      draft.command,
    ]),
  );
  const listedInstruments = new Set<string>();

  const documentsOf = groupBy(data.documents, ({ accountId }) => accountId);
  const termsOf = groupBy(
    data.accountTermsSnapshots,
    ({ accountId }) => accountId,
  );
  const eventsOf = groupBy(data.accountEvents, ({ accountId }) => accountId);
  const exceptionsOf = groupBy(
    data.statementPeriodExceptions,
    ({ accountId }) => accountId,
  );
  const frequencyOf = new Map(
    data.statementExpectations.map(({ accountId, frequency }) => [
      accountId,
      frequency,
    ]),
  );
  const uniqueAccount = uniqueNames();
  const inBankOrder = [...data.accounts].sort(
    (one, other) =>
      (banks.get(one.institutionId) ?? "").localeCompare(
        banks.get(other.institutionId) ?? "",
      ) ||
      one.displayName.localeCompare(other.displayName) ||
      byCreation(one, other),
  );

  for (const account of inBankOrder) addAccount(account);

  function addAccount(account: Account) {
    const bank = banks.get(account.institutionId) ?? "";
    const suffix = account.identifierSuffix?.trim() ?? "";
    const digits = suffix.replace(/[^0-9a-z]/gi, "").slice(-4);
    const name = words(
      uniqueAccount(account.displayName.trim(), `${bank} ${digits}`),
    )!;
    const title = `${bank}, ${name}`;
    const folder = fileNamePart(title);
    const remark = (text: string, full?: string) =>
      remarks.push({ of: title, text, ...(full ? { full } : {}) });
    const ownDocuments = [...(documentsOf.get(account.id) ?? [])].sort(
      (one, other) =>
        (one.periodKey ?? "").localeCompare(other.periodKey ?? "") ||
        byCreation(one, other),
    );
    const frequency = frequencyOf.get(account.id) ?? defaultStatementFrequency;

    // The account itself

    const saved = ownDocuments.flatMap(({ id }) => {
      const details = detailsOf.get(id);
      return details?.isSaved && details.snapshot ? [details.snapshot] : [];
    });
    const { currency: said, others } = accountCurrency(saved);
    const currency = said ?? "CAD";
    if (others.length > 0) {
      remark(
        `Its statements have amounts in ${[currency, ...others].join(" and ")}. An account has one currency there, and this one gets ${currency}.`,
      );
    }
    const openedOn = dayOf(account.openedDate);
    let closedOn =
      account.status === "closed" ? dayOf(account.closedDate) : null;
    if (closedOn && openedOn && closedOn < openedOn) {
      remark(
        `It was opened on ${openedOn} and closed on ${closedOn}, which can’t be. It has no closing day until you enter the right one.`,
      );
      closedOn = null;
    } else if (account.status === "closed" && !closedOn) {
      remark(
        `It is closed, but has no closing day${account.closedDate ? ` that can be read (${account.closedDate})` : ""}. It shows as open there until you enter one.`,
      );
    } else if (account.status !== "closed" && account.closedDate) {
      remark(
        `It is active, but has the closing day ${account.closedDate}. It is taken over as open.`,
      );
    }
    if (account.openedDate && !openedOn) {
      remark(`Its opening day ${quoted(account.openedDate)} can’t be read.`);
    }
    if (suffix.length > digits.length) {
      remark("Only the last 4 characters of its number are kept.");
    }
    if (nameKey(name) !== nameKey(account.displayName)) {
      remark(
        `It is called ${quoted(name)}, because another account of the bank has the same name and number.`,
      );
    }
    const owned = data.accountOwnership.filter(
      ({ accountId }) => accountId === account.id,
    );
    const owners = [...people].flatMap(([id, person]) =>
      owned.some(({ personId }) => personId === id) ? [person] : [],
    );
    tally("Account owners", null, owned.length);
    if (owners.length === 0) {
      owners.push(...people.values());
      remark(
        "It has no owner, and needs one there. It gets everyone in the household. Correct that.",
      );
    }
    const skipped = (exceptionsOf.get(account.id) ?? [])
      .map(({ periodKey }) => periodKey)
      .sort();
    for (const key of skipped) {
      if (periodDays(key)) tally("Periods marked not applicable");
      else {
        tally("Periods marked not applicable", "Not a month, quarter or year");
        remark(`${quoted(key)} was marked not applicable, but is no period.`);
      }
    }
    tables.accounts.push({
      id: account.id,
      bank: account.institutionId,
      name,
      owners: owners.join("; "),
      type: account.accountType,
      currency,
      last_digits: digits || null,
      opened_on: openedOn,
      closed_on: closedOn,
      statement_frequency: statementFrequencies[frequency],
      skipped_periods: skipped.filter(periodDays).join("; ") || null,
      notes: words(account.notes),
    });
    tally("Accounts");

    // What happened

    const uniqueEvent = uniqueNames();
    const events = [...(eventsOf.get(account.id) ?? [])].sort(
      (one, other) =>
        one.startDate.localeCompare(other.startDate) || byCreation(one, other),
    );
    const exportedEvents = new Set<string>();
    const unsettled: string[] = [];
    for (const event of events) {
      const { id, type, startDate, resolvedDate, notes } = event;
      const date = dayOf(startDate);
      if (!date) {
        tally("Activities", "Its day can’t be read");
        remark(
          `The activity ${quoted(event.title)} has the day ${quoted(startDate)}, which can’t be read. Its files go to the account. In full:`,
          joined([
            accountEventTypeLabels[type],
            resolvedDate && `Resolved: ${resolvedDate}`,
            notes?.trim(),
          ]),
        );
        continue;
      }
      const resolvedOn = dayOf(resolvedDate);
      const isResolved = resolvedOn !== null && resolvedOn >= date;
      if (resolvedDate?.trim() && !isResolved) {
        remark(
          `The activity ${quoted(event.title)} of ${date} was resolved on ${resolvedDate}, which can’t be. That is in its notes.`,
        );
      } else if (!isResolved && type !== "opening") {
        unsettled.push(`${quoted(event.title)} of ${date}`);
      }
      const kind = { phone_call: "call", correspondence: "message" }[
        type as string
      ];
      const label = accountEventTypeLabels[type];
      // The day and the title are how the import tells two of them apart.
      const unique = uniqueEvent(words(event.title)!, date);
      tables.account_discussions.push({
        id,
        account: account.id,
        date,
        type: kind ?? "other",
        title: unique,
        notes: words(
          joined([
            // Only what the type there doesn't say.
            !kind && type !== "other" && !event.title.includes(label)
              ? `${label}.`
              : null,
            resolvedDate?.trim() && !isResolved
              ? `Resolved: ${resolvedDate}`
              : null,
            notes?.trim(),
          ]) || null,
        ),
        resolved_on: isResolved ? resolvedOn : null,
      });
      exportedEvents.add(id);
      tally("Activities");
    }
    if (unsettled.length > 0) {
      remark(
        `Passbook has no resolved day for ${unsettled.join(", ")}. They are not marked as unresolved. Edit one there if something is left to settle.`,
      );
    }

    // Terms

    const history = [...(termsOf.get(account.id) ?? [])].sort(
      (one, other) =>
        one.effectiveDate.localeCompare(other.effectiveDate) ||
        byCreation(one, other),
    );
    /** Which entry there stands for one that was replaced on the same day. */
    const keptTerms = new Map<string, string>();
    const currentTerms = normalizeAccountTerms(account);
    const addTerms = (
      id: string,
      startsOn: string,
      entry: AccountTerms,
      own: string | null,
      discussedIn: string | null,
    ) => {
      // As it was typed: Passbook's own reading makes 525 of "5,25".
      const read = termsRow(entry, startsOn, currency);
      if (read.unclear.length > 0) {
        remark(
          `In the terms from ${startsOn}, this is only in the notes, because it is not clearly a rate, an amount or a day after they start. Enter it there if you can.`,
          joined(read.unclear),
        );
      }
      const notes = fitted(termsNotes(read, own), 2_000);
      if (notes.cut) {
        remark(
          `The notes of the terms from ${startsOn} are too long. In full:`,
          own ?? "",
        );
      }
      tables.account_terms.push({
        id,
        account: account.id,
        currency,
        ...read.row,
        discussed_in: discussedIn,
        notes: words(notes.text),
      });
    };
    for (const [effectiveDate, sameDay] of groupBy(history, (one) =>
      one.effectiveDate.trim(),
    )) {
      const last = sameDay.at(-1)!;
      const startsOn = dayOf(effectiveDate);
      const linked = events.filter(({ termsSnapshotId }) =>
        sameDay.some(({ id }) => id === termsSnapshotId),
      );
      if (!startsOn) {
        for (const one of sameDay) {
          tally("Entries of terms", "Its day can’t be read");
          remark(
            `Terms have the day ${quoted(effectiveDate)}, which can’t be read. In full:`,
            joined([...describeTerms(one), one.notes?.trim()]),
          );
        }
        continue;
      }
      for (const one of sameDay) {
        keptTerms.set(one.id, last.id);
        if (one === last) continue;
        tally("Entries of terms", "A later entry of the same day replaces it");
        remark(
          `There were several entries of terms for ${startsOn}. The last one counts. An earlier one said:`,
          joined([
            ...describeTerms(one),
            one.notes?.trim(),
            ...ownDocuments
              .filter(({ termsSnapshotId }) => termsSnapshotId === one.id)
              .map(
                ({ title: file }) =>
                  `Its file, now with the last entry: ${file}`,
              ),
          ]) || "Nothing",
        );
      }
      const [first, ...more] = linked.filter(({ id }) =>
        exportedEvents.has(id),
      );
      if (more.length > 0) {
        remark(
          `The terms from ${startsOn} belong to more than one activity. ${quoted(first!.title)} is linked.`,
        );
      }
      addTerms(last.id, startsOn, last, last.notes, first?.id ?? null);
      tally("Entries of terms");
    }
    const newest = history.at(-1);
    if (hasAccountTerms(currentTerms) && !newest) {
      const lastSaved = dayOf(account.updatedAt.slice(0, 10)) ?? today;
      const startsOn = [lastSaved, closedOn ?? lastSaved].sort()[0]!;
      addTerms(
        `terms-${account.id}`,
        startsOn,
        account,
        "Passbook did not say since when these apply.",
        null,
      );
      remark(
        `Its terms had no history. They start on ${startsOn}, the last day Passbook had them for sure. Change that day if you know the right one.`,
      );
    } else if (
      newest &&
      accountTermsChanged(currentTerms, normalizeAccountTerms(newest))
    ) {
      remark(
        "Passbook shows other terms as current than its history ends with. The history is taken over. The current ones were:",
        joined(describeTerms(currentTerms)) || "None",
      );
    }
    // Statements and other documents

    const stated: Stated[] = [];
    const listings: {
      period: string;
      end: string;
      listed: { name: string; gone: boolean }[];
    }[] = [];
    const undatedContributions: string[] = [];
    let taken = 0;
    for (const document of ownDocuments) {
      const { id, periodKey, type, eventId, termsSnapshotId, fileId } =
        document;
      const days = periodKey ? periodDays(periodKey) : null;
      const period = days ? periodKey : null;
      const what = periodKey ? "Statements" : "Other documents";
      const label = documentTypeLabels[type];
      const fileNotes: string[] = [];
      const isThere = !missingFiles.has(fileId);
      const refusal =
        document.sizeBytes > maxFileBytes
          ? "over 20 MB"
          : document.sizeBytes === 0
            ? "empty"
            : null;

      const details = detailsOf.get(id);
      const draft = draftOf.get(id);
      const called = period
        ? `the statement for ${period}`
        : quoted(document.title);
      if (details) {
        const { snapshot, isSaved } = details;
        const lines = snapshot?.positions ?? [];
        const holdingLines = lines.filter((one) => !isCash(one)).length;
        const reason = !isSaved
          ? "Still a draft"
          : !period
            ? "Its document has no period"
            : null;
        tally("Investment details of statements", reason);
        const each = (kind: string, many: number) => tally(kind, reason, many);
        each(
          "Amounts at the top of a statement, by currency",
          snapshot?.totals.length ?? 0,
        );
        each("Holdings on statements", holdingLines);
        each("Cash on statements", lines.length - holdingLines);
        if (snapshot && reason) {
          remark(
            isSaved
              ? `The investment details of ${called} are not taken over, because it has no period. In full:`
              : `The investment details of ${called} are still a draft, so they are not taken over. Save them in Passbook and make a new backup, or enter them there:`,
            describeDetails(snapshot, holdings),
          );
        }
        if (snapshot && !reason) {
          for (const { instrumentId } of lines) {
            if (instrumentId) listedInstruments.add(instrumentId);
          }
          const read = statementDetails(snapshot, {
            periodKey: period!,
            currency,
            holdings,
          });
          tables.statements.push({
            id,
            account: account.id,
            period,
            currency,
            ...read.amounts,
          });
          tables.statement_holdings.push(
            ...read.holdings.map((row) => ({ statement: id, ...row })),
          );
          fileNotes.push(...read.notes);
          if (read.changed.length > 0) {
            remark(`In ${called}: ${read.changed.join("; ")}.`);
          }
          const { contributions, withdrawals } = read.amounts;
          stated.push({
            key: period!,
            ...days!,
            contributions: contributions == null ? null : String(contributions),
            withdrawals: withdrawals == null ? null : String(withdrawals),
          });
          const listed = [
            ...read.holdings.map(({ name, gone }) => ({ name, gone: !!gone })),
            ...currencies.flatMap((code) => {
              const cash = read.amounts[`cash_${code.toLowerCase()}`];
              return cash == null
                ? []
                : [{ name: `Cash in ${code}`, gone: Number(cash) === 0 }];
            }),
          ];
          if (listed.length > 0) {
            listings.push({ period: period!, end: days!.end, listed });
          }
          const march = `${period!.slice(0, 4)}-03-01`;
          if (
            account.accountType === "rrsp" &&
            Number(contributions ?? 0) > 0 &&
            days!.start <= march &&
            march <= days!.end
          ) {
            undatedContributions.push(period!);
          }
        }
      }
      if (draft) {
        tally("Unfinished entries", "Unfinished");
        remark(
          `Someone started to enter investment details for ${called} and did not save them. Save them in Passbook and make a new backup, or enter them there:`,
          describeDetails(draftSnapshot(draft), holdings),
        );
      }
      if (period && (!details?.isSaved || !details.snapshot)) {
        // A file that is missing leaves nothing to say about the period.
        if (isThere) {
          tables.statements.push({ id, account: account.id, period });
        }
      }

      // Where it goes
      let record = account.id;
      let purpose = accountPurposes[type] ?? "other";
      const event = events.find((one) => one.id === eventId);
      const terms = termsSnapshotId
        ? keptTerms.get(termsSnapshotId)
        : undefined;
      if (period) {
        record = id;
        purpose =
          type === "statement"
            ? "statement"
            : type === "notice"
              ? "notice"
              : "other";
        if (event ?? terms) {
          remark(
            `The file ${quoted(document.title)} is on its statement, and no longer linked to ${event ? `the activity ${quoted(event.title)}` : "terms"}.`,
          );
        }
      } else if (event && exportedEvents.has(event.id)) {
        record = event.id;
        purpose = activityPurpose(document);
      } else if (terms) {
        record = terms;
        purpose =
          type === "agreement"
            ? "agreement"
            : type === "notice" || type === "financial_correspondence"
              ? "notice"
              : "other";
      } else if (type === "statement") {
        remark(
          `The statement ${quoted(document.title)} has no period, so it is with the account’s documents. Add it to its period there.`,
        );
      }
      const ownTerms =
        event?.termsSnapshotId && keptTerms.get(event.termsSnapshotId);
      if (terms && record === event?.id && terms !== ownTerms) {
        const startsOn = history.find((one) => one.id === terms)?.effectiveDate;
        remark(
          `The file ${quoted(document.title)} is with the activity ${quoted(event.title)}, and no longer linked to the terms from ${startsOn}.`,
        );
      }
      if (periodKey && !period) {
        remark(
          `${quoted(document.title)} has the period ${quoted(periodKey)}, which is no month, quarter or year. It is with the account’s documents.`,
        );
      }
      const keepsType =
        type === "other" ||
        (type === "statement" && period !== null) ||
        purpose === accountPurposes[type] ||
        document.title.toLowerCase().includes(label.toLowerCase());
      const date = dayOf(document.documentDate);
      const notes = fitted(
        words(
          joined([
            !keepsType && `${label}.`,
            document.documentDate?.trim() &&
              !date &&
              `Date: ${document.documentDate}`,
            document.notes?.trim(),
            ...fileNotes,
          ]) || null,
        ),
        4_000,
      );

      if (!isThere) {
        tally("Files", "Missing in the backup");
        tally(what, "Its file is missing in the backup");
        remark(
          `The file ${quoted(document.title)} (${document.originalFilename}) is missing in the backup.${period ? ` ${period} shows as missing there.` : ""}${notes.text ? " Its notes:" : ""}`,
          notes.text ?? undefined,
        );
        continue;
      }
      if (notes.cut) {
        remark(
          `The notes of ${quoted(document.title)} are too long. In full:`,
          joined([document.notes?.trim(), ...fileNotes]),
        );
      }
      const path = addFile(folder, document);
      // Passbook's own suggestion says no more than the one Everyday OS makes.
      const isSuggested =
        type === "statement" &&
        document.title ===
          suggestDocumentTitle({
            type,
            accountDisplayName: account.displayName,
            periodKey,
          });
      tables.documents.push({
        record,
        file: path,
        purpose,
        title: isSuggested ? null : words(document.title),
        date,
        notes: notes.text,
      });
      if (refusal) {
        tally("Files", refusal === "empty" ? "Empty" : "Over 20 MB");
        tally(what, `Its file is ${refusal}`);
        remark(
          `The file ${quoted(document.title)} is ${refusal}, so the import refuses it. It is in the ZIP as ${path}.${refusal === "empty" ? "" : " A document there can have 20 MB. Make it smaller and add it by hand."}${period ? ` Until then ${period} shows as missing.` : ""}${notes.text ? " Its notes:" : ""}`,
          notes.text ?? undefined,
        );
      } else {
        tally("Files");
        tally(what);
        taken += 1;
      }
    }

    if (undatedContributions.length > 0) {
      remark(
        `Passbook has no day for the contributions in ${undatedContributions.join(", ")}. If one was made in the first 60 days of the year and counts for the year before, enter its day there.`,
      );
    }
    // There, only a line that says so means that something is no longer held.
    const inTime = listings.sort((one, other) =>
      one.end.localeCompare(other.end),
    );
    const lastListed = new Map<string, string>();
    for (const { period, listed } of inTime) {
      for (const { name, gone } of listed) {
        if (gone) lastListed.delete(name);
        else lastListed.set(name, period);
      }
    }
    const left = [...lastListed].filter(
      ([, period]) => period !== inTime.at(-1)?.period,
    );
    if (left.length > 0) {
      remark(
        `The newest statement with holdings (${inTime.at(-1)!.period}) doesn’t list ${left.map(([one, period]) => `${quoted(one)} (last on ${period})`).join(", ")}. Everyday OS shows them as still held. Mark what is sold as no longer held, and enter 0 for cash that is gone.`,
      );
    }
    const overlapping = stated.filter((one) =>
      stated.some(
        (other) =>
          other !== one && other.start <= one.start && one.end <= other.end,
      ),
    );
    if (overlapping.length > 0) {
      remark(
        `Its statements for ${overlapping.map(({ key }) => key).join(", ")} are within a longer one that has amounts too. No month is counted twice, there or in the totals above: the longer one counts.`,
      );
    }
    const lengths = new Set(
      [...ownDocuments.flatMap(({ periodKey }) => periodKey ?? []), ...skipped]
        .filter(periodDays)
        .map((key) =>
          key.includes("Q")
            ? "quarterly"
            : key.length === 4
              ? "annually"
              : "monthly",
        ),
    );
    if (frequency !== "none" && [...lengths].some((one) => one !== frequency)) {
      remark(
        "It has statements for periods of another length than it expects now. Passbook doesn’t count those. Everyday OS counts each month they cover, so it shows fewer missing.",
      );
    }

    // To compare

    const statementDocuments = ownDocuments.filter(
      ({ type, periodKey }) => type === "statement" && periodKey,
    );
    const missing = buildMissingStatements(
      [
        {
          ...account,
          institutionName: bank,
          statementFrequency: frequency,
        },
      ],
      {
        [account.id]: Object.fromEntries(
          statementDocuments.map(({ periodKey, id }) => [periodKey!, id]),
        ),
      },
      buildExceptionsByAccount(exceptionsOf.get(account.id) ?? []),
      new Date(`${today}T12:00:00`),
    );
    const own = (rows: Row[]) =>
      rows.filter((row) => row.account === account.id).length;
    summaries.push({
      name: title,
      facts: [
        `${accountTypeLabels[account.accountType]}, ${currency}${said ? "" : " (assumed)"}, of ${owners.join(" and ")}${closedOn ? `, closed ${closedOn}` : ""}`,
        [
          count(own(tables.statements), "statement"),
          count(
            own(tables.account_terms),
            "change of terms",
            "changes of terms",
          ),
          count(own(tables.account_discussions), "discussion"),
          count(taken, "file"),
        ].join(", "),
      ],
      missing: missing.map(({ periodKey }) => periodKey),
      years: [...groupBy(stated, ({ key }) => key.slice(0, 4))]
        .sort(([one], [other]) => other.localeCompare(one))
        .map(([year, rows]) => ({
          year,
          contributions: yearly(rows, "contributions"),
          withdrawals: yearly(rows, "withdrawals"),
        })),
    });
  }

  for (const { id } of data.investmentInstruments) {
    const isListed = listedInstruments.has(id);
    tally("Stocks and funds", isListed ? null : "On no saved statement");
  }

  for (const one of tallies.values()) {
    const seen = [...one.not.values()].reduce(
      (all, many) => all + many,
      one.taken,
    );
    if (seen !== one.there) {
      one.not.set("NOT LOOKED AT. Don’t rely on this export", one.there - seen);
    }
  }
  const filled = Object.values(tables).filter((own) => own.length > 0);
  const rows = filled.reduce((sum, own) => sum + own.length, 0);
  // The import counts the CSVs too, and not the icons, whose names start with "_".
  const entries = filled.length + tables.documents.length;
  const bytes = data.documents.reduce(
    (sum, { sizeBytes }) => sum + sizeBytes,
    0,
  );
  return {
    tables,
    files,
    tallies: [...tallies.values()],
    report: reportText({
      tables,
      tallies: [...tallies.values()],
      remarks,
      summaries,
      today,
      tooLarge:
        rows > maxRows || entries > maxFiles || bytes > maxImportBytes
          ? `The export has ${rows} rows and ${entries} files of ${Math.ceil(bytes / 1024 ** 2)} MB, and one import takes ${maxRows} rows, ${maxFiles} files and 2 GB.`
          : null,
      dropped: [
        ...data.households.map(
          ({ name }) => `The name of the household: ${name}`,
        ),
        data.investmentEntryPreferences.length > 0 &&
          "Which fields the form for investment details showed",
        data.documentEnrichments.length > 0 &&
          "Page numbers of amounts, and whether a statement was entered completely",
        "When something was added or changed here",
      ].filter((line) => typeof line === "string"),
      people: [...people.values()],
      banks: data.institutions.map(({ name }) => name),
      instruments: [...holdings.values()].flatMap((holding) =>
        holding.instrument
          ? [
              instrumentText(
                holding,
                holding.instrument,
                data,
                listedInstruments.has(holding.instrument.id),
              ),
            ]
          : [],
      ),
    }),
  };
}

function activityPurpose({ mimeType, originalFilename, type }: Document) {
  if (mimeType.startsWith("audio/")) return "recording";
  if (mimeType === "message/rfc822" || /\.eml$/i.test(originalFilename)) {
    return "email";
  }
  if (mimeType.startsWith("image/")) return "photo";
  return type === "financial_correspondence" ||
    type === "notice" ||
    type === "card_letter"
    ? "letter"
    : "other";
}

const draftSnapshot = (command: SaveSnapshotCommand): Snapshot => ({
  ...command,
  totals: command.totals ?? [],
  positions: command.positions ?? [],
});

const kindLabels = {
  stock: "stock",
  etf: "ETF",
  mutual_fund: "mutual fund",
  other: "other",
} satisfies Record<(typeof instrumentKinds)[number], string>;

/** What of a stock or fund has no field there. */
function instrumentText(
  { name, symbol, currency, besides }: NamedHolding,
  instrument: Instrument,
  data: PassbookData,
  isListed: boolean,
) {
  const { id, displayName, kind, notes, identifiers } = instrument;
  const printed = [
    ...new Set(
      data.investmentStatementPositions
        .filter(({ instrumentId }) => instrumentId === id)
        .map(({ sourceLabel, sourceSeries, sourceIdentifier }) =>
          [sourceLabel, sourceSeries, sourceIdentifier]
            .filter(Boolean)
            .join(", "),
        ),
    ),
  ].filter((label) => label !== displayName);
  const facts = [
    kindLabels[kind],
    ...identifiers.map(
      ({ kind, value, namespace }) =>
        `${{ ticker: "ticker", fund_code: "fund code", isin: "ISIN", cusip: "CUSIP" }[kind] ?? kind} ${value}${namespace ? ` (${namespace})` : ""}`,
    ),
    besides.size > 0 &&
      `also ${[...besides.values()].map(quoted).join(" and ")}, because a statement had it in two currencies`,
    printed.length > 0 && `printed as ${printed.map(quoted).join(", ")}`,
    notes?.trim() && `notes: ${notes.trim()}`,
  ].filter(Boolean);
  return `${name}${symbol ? ` (${symbol})` : ""}, ${currency}${isListed ? "" : ", NOT TAKEN OVER"}: ${facts.join("; ")}`;
}
