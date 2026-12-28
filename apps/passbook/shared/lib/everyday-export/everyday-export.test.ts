import { describe, expect, it } from "vitest";

import type { PassbookData } from "~/lib/everyday-export";
import type {
  PositionInput,
  TotalInput,
} from "~/modules/investment-statements/domain/snapshot-dto";
import { buildEverydayExport, toCsv } from "~/lib/everyday-export";
import { readAmount, readRate } from "~/lib/everyday-export/terms";

const stamps = {
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-04-01T00:00:00.000Z",
};
const noTerms = {
  interestRate: null,
  promotionalInterestRate: null,
  promotionalInterestRateExpires: null,
  creditLimit: null,
  annualFee: null,
  renewalDate: null,
  insurance: null,
};
const account = (
  id: string,
  values: Partial<PassbookData["accounts"][number]>,
): PassbookData["accounts"][number] => ({
  id,
  institutionId: "bank",
  displayName: id,
  accountType: "chequing",
  identifierSuffix: null,
  status: "active",
  openedDate: "2026-01-01",
  closedDate: null,
  notes: null,
  ...noTerms,
  ...stamps,
  ...values,
});
const document = (
  id: string,
  values: Partial<PassbookData["documents"][number]>,
): PassbookData["documents"][number] => ({
  id,
  accountId: "a",
  type: "statement",
  periodKey: null,
  title: id,
  documentDate: null,
  notes: null,
  eventId: null,
  termsSnapshotId: null,
  fileId: `file-${id}`,
  originalFilename: "scan.pdf",
  mimeType: "application/pdf",
  sizeBytes: 10,
  ...stamps,
  ...values,
});
const terms = (
  id: string,
  values: Partial<PassbookData["accountTermsSnapshots"][number]>,
): PassbookData["accountTermsSnapshots"][number] => ({
  id,
  accountId: "a",
  effectiveDate: "2026-02-01",
  notes: null,
  ...noTerms,
  ...stamps,
  ...values,
});
const event = (
  id: string,
  values: Partial<PassbookData["accountEvents"][number]>,
): PassbookData["accountEvents"][number] => ({
  id,
  accountId: "a",
  type: "phone_call",
  title: id,
  notes: null,
  startDate: "2026-02-01",
  resolvedDate: null,
  termsSnapshotId: null,
  ...stamps,
  ...values,
});

const empty: PassbookData = {
  households: [{ name: "Home" }],
  people: [
    {
      id: "p2",
      householdId: "h",
      displayName: "Person B",
      sortOrder: 1,
      ...stamps,
    },
    {
      id: "p1",
      householdId: "h",
      displayName: "Person A",
      sortOrder: 0,
      ...stamps,
    },
  ],
  institutions: [
    {
      id: "bank",
      name: "Example Bank",
      website: "bank.example",
      notes: "Main Street",
      iconFileId: null,
      ...stamps,
    },
  ],
  accounts: [],
  accountOwnership: [],
  statementExpectations: [],
  statementPeriodExceptions: [],
  accountTermsSnapshots: [],
  accountEvents: [],
  documents: [],
  documentEnrichments: [],
  investmentStatementSnapshots: [],
  investmentStatementTotals: [],
  investmentStatementPositions: [],
  investmentInstruments: [],
  investmentInstrumentIdentifiers: [],
  investmentEntryDrafts: [],
  investmentEntryPreferences: [],
};
const owned = (...accounts: PassbookData["accounts"]) => ({
  accounts,
  accountOwnership: accounts.map(({ id }) => ({
    accountId: id,
    personId: "p1",
  })),
});
const build = (data: Partial<PassbookData>, missing: string[] = []) =>
  buildEverydayExport(
    { ...empty, ...data },
    { today: "2026-05-15", missingFiles: new Set(missing) },
  );

const total: TotalInput = {
  currency: "CAD",
  scope: "account_total",
  closingValue: null,
  openingValue: null,
  cash: null,
  bookCost: null,
  contributions: null,
  withdrawals: null,
  transfersIn: null,
  transfersOut: null,
  income: null,
  fees: null,
  reportedValueChange: null,
  sourcePage: null,
  sourceNote: null,
};
const position: PositionInput = {
  instrumentId: "fund",
  lineKind: "investment",
  sourceLabel: "EXAMPLE FD",
  sourceIdentifier: null,
  sourceSeries: null,
  valueCurrency: "CAD",
  marketValue: null,
  quantity: null,
  unitPrice: null,
  unitPriceCurrency: null,
  bookCost: null,
  bookCostCurrency: null,
  sourcePage: null,
  sourceNote: null,
};
/** One TFSA with a statement for the first quarter that says this. */
const invested = (
  {
    totals = [],
    positions = [],
    reviewStatus = "reviewed" as const,
  }: {
    totals?: Partial<TotalInput>[];
    positions?: Partial<PositionInput>[];
    reviewStatus?: "reviewed" | "draft";
  },
  more: Partial<PassbookData> = {},
) =>
  build({
    ...owned(account("a", { accountType: "tfsa" })),
    statementExpectations: [
      { accountId: "a", frequency: "quarterly", ...stamps },
    ],
    documents: [document("s", { periodKey: "2026-Q1" })],
    documentEnrichments: [
      {
        id: "e",
        documentId: "s",
        kind: "investment_statement",
        schemaVersion: 1,
        entryMethod: "manual",
        reviewStatus,
        revision: 1,
        reviewedAt: null,
        ...stamps,
      },
    ],
    investmentStatementSnapshots: [
      {
        id: "snapshot",
        enrichmentId: "e",
        valuationDate: "2026-03-31",
        coverageStart: null,
        coverageEnd: null,
        summaryCoverage: "partial",
        holdingsCoverage: "partial",
        notes: null,
        ...stamps,
      },
    ],
    investmentStatementTotals: totals.map((values, index) => ({
      id: `t${index}`,
      snapshotId: "snapshot",
      ...total,
      ...stamps,
      ...values,
    })),
    investmentStatementPositions: positions.map((values, sortOrder) => ({
      id: `l${sortOrder}`,
      snapshotId: "snapshot",
      sortOrder,
      ...position,
      ...stamps,
      ...values,
    })),
    investmentInstruments: [
      {
        id: "fund",
        kind: "mutual_fund",
        displayName: "Example Fund",
        series: "F",
        notes: null,
        ...stamps,
      },
    ],
    investmentInstrumentIdentifiers: [
      {
        id: "i1",
        instrumentId: "fund",
        kind: "isin",
        value: "CA0000000017",
        namespace: null,
        ...stamps,
      },
      {
        id: "i2",
        instrumentId: "fund",
        kind: "fund_code",
        value: "EXF1",
        namespace: null,
        ...stamps,
      },
    ],
    ...more,
  });

describe("terms", () => {
  it("reads only what is clearly a rate or an amount", () => {
    expect(readRate("19.990%")).toEqual({ basis: "fixed", percent: "19.99" });
    expect(readRate("Prime + 0.50 %")).toEqual({
      basis: "prime",
      percent: "0.5",
    });
    expect(readRate("prime − 0.8%")).toEqual({
      basis: "prime",
      percent: "-0.8",
    });
    expect(readRate("Prime")).toEqual({ basis: "prime", percent: "0" });
    for (const text of [
      "5,25",
      "0,99",
      "525",
      "about 7%",
      "5.45% for a year",
      "-1",
    ]) {
      expect(readRate(text)).toBeNull();
    }
    expect(readAmount("$1,500.50")).toBe("1500.50");
    for (const text of ["waived", "120.999", "1,50"]) {
      expect(readAmount(text)).toBeNull();
    }
  });

  it("keeps the last entry of a day, with the files and activities of the others", () => {
    const { tables, report } = build({
      ...owned(account("a", { creditLimit: "9000" })),
      accountTermsSnapshots: [
        terms("t1", { creditLimit: "5000" }),
        terms("t2", {
          createdAt: "2026-01-02T00:00:00.000Z",
          creditLimit: "7000",
          annualFee: "waived",
          interestRate: "5,25",
          renewalDate: "2025-01-01",
        }),
        terms("t3", { effectiveDate: "2026-03-01" }),
      ],
      accountEvents: [event("call", { termsSnapshotId: "t1" })],
      documents: [
        document("letter", { type: "notice", termsSnapshotId: "t1" }),
      ],
    });
    expect(tables.account_terms).toMatchObject([
      {
        id: "t2",
        credit_limit: "7000",
        yearly_fee: null,
        term_ends_on: null,
        discussed_in: "call",
        // As it was typed, and not as the 525 that Passbook shows.
        notes:
          "Interest rate: 5,25\nAnnual fee: waived\nRenewal date: 2025-01-01",
      },
      { id: "t3", notes: "No terms from this day on." },
    ]);
    expect(tables.documents).toMatchObject([
      { record: "t2", purpose: "notice" },
    ]);
    expect(report).toContain("Credit limit: 5000");
    // What the account itself said, which no entry has.
    expect(report).toContain("Credit limit: 9000");
  });

  it("starts terms without a history on the last day they were known", () => {
    const { tables } = build(owned(account("a", { interestRate: "2.5" })));
    expect(tables.account_terms).toMatchObject([
      { starts_on: "2026-04-01", interest_rate: "2.5", rate_basis: "fixed" },
    ]);
  });
});

describe("accounts and what happened", () => {
  it("tells accounts apart and says what can't be right", () => {
    const { tables, report } = build({
      ...owned(
        account("a", { displayName: "Savings", identifierSuffix: "12-3456" }),
        account("b", { displayName: "Savings" }),
        account("c", { displayName: "Savings", status: "closed" }),
      ),
      statementPeriodExceptions: [
        { accountId: "a", periodKey: "2026-02", ...stamps },
      ],
    });
    expect(tables.accounts).toMatchObject([
      {
        name: "Savings",
        bank: "bank",
        owners: "Person A",
        currency: "CAD",
        last_digits: "3456",
        statement_frequency: "monthly",
        skipped_periods: "2026-02",
      },
      { name: "Savings", last_digits: null },
      { name: "Savings (2)", closed_on: null },
    ]);
    expect(tables.household).toEqual([
      { person: "Person A" },
      { person: "Person B" },
    ]);
    expect(report).toContain("It is closed, but has no closing day");
    expect(report).toContain("Missing in Passbook on 2026-05-15: 3 (2026-04");
  });

  it("gives people and accounts names that the import can't take for one", () => {
    const person = empty.people[0]!;
    const { tables, report } = build({
      people: [
        { ...person, id: "p1", displayName: "Person  A" },
        { ...person, id: "p2", displayName: "person A" },
        { ...person, id: "p3", displayName: "None" },
        { ...person, id: "p4", displayName: "A; B" },
      ],
      institutions: [
        ...empty.institutions,
        { ...empty.institutions[0]!, id: "again", name: "EXAMPLE  bank" },
      ],
      ...owned(
        account("a", { displayName: "Growth", identifierSuffix: "12ab" }),
        account("b", { displayName: "growth", identifierSuffix: "12AB" }),
        account("c", {
          displayName: "Growth",
          identifierSuffix: "12Ab",
          institutionId: "again",
        }),
      ),
    });
    expect(tables.household.map(({ person: name }) => name)).toEqual([
      "Person  A",
      "person A (2)",
      "None.",
      "A, B",
    ]);
    const names = tables.accounts.map(({ name }) => String(name).toLowerCase());
    expect(new Set(names).size).toBe(3);
    expect(report).toContain("“A; B” is called “A, B”");
  });

  it("puts a file where it belongs", () => {
    const { tables, report, tallies } = build(
      {
        ...owned(account("a", {})),
        accountEvents: [
          event("call", { resolvedDate: "2026-02-03" }),
          event("odd", { startDate: "in spring", notes: "Said in full" }),
          event("early", {
            resolvedDate: "2026-01-01",
            type: "account_change",
          }),
        ],
        documents: [
          document("s1", {
            periodKey: "2026-01",
            title: "2026-01 a Statement",
          }),
          document("s2", {
            periodKey: "2026-02",
            sizeBytes: 21 * 1024 * 1024,
          }),
          document("s3", { periodKey: "2026-03" }),
          document("recording", {
            type: "financial_correspondence",
            eventId: "call",
            mimeType: "audio/mp4",
          }),
          document("scan", { type: "other", eventId: "odd" }),
          document("cheque", { type: "void_cheque", documentDate: "2026" }),
        ],
      },
      ["file-s3"],
    );
    expect(tables.statements.map(({ id, period }) => [id, period])).toEqual([
      ["s1", "2026-01"],
      ["s2", "2026-02"],
    ]);
    expect(
      tables.documents.map(({ record, purpose, title, notes }) => [
        record,
        purpose,
        title,
        notes,
      ]),
    ).toEqual([
      ["a", "other", "cheque", "Void cheque.\nDate: 2026"],
      ["call", "recording", "recording", "Financial correspondence."],
      ["a", "other", "scan", null],
      ["s1", "statement", null, null],
      ["s2", "statement", "s2", null],
    ]);
    expect(tables.account_discussions).toMatchObject([
      { id: "call", type: "call", resolved_on: "2026-02-03" },
      {
        id: "early",
        type: "other",
        resolved_on: null,
        notes: "Account change.\nResolved: 2026-01-01",
      },
    ]);
    expect(report).toContain("Said in full");
    expect(report).toContain("“s2” is over 20 MB");
    expect(report).toContain("“s3” (scan.pdf) is missing in the backup");
    const files = tallies.find(({ what }) => what === "Files")!;
    expect([files.there, files.taken, [...files.not]]).toEqual([
      6,
      4,
      [
        ["Over 20 MB", 1],
        ["Missing in the backup", 1],
      ],
    ]);
  });
});

describe("investment statements", () => {
  it("takes amounts, holdings and cash, and notes the rest", () => {
    const { tables, report } = invested({
      totals: [
        {
          closingValue: "1100",
          contributions: "1000",
          transfersIn: "50",
          transfersOut: "20",
          income: "3.21",
        },
      ],
      positions: [
        {
          quantity: "48.39170",
          marketValue: "1000",
          unitPrice: "20.6647",
          unitPriceCurrency: "CAD",
          bookCost: "980.005",
          bookCostCurrency: "CAD",
        },
        { lineKind: "cash", instrumentId: null, marketValue: "99.5" },
        { lineKind: "cash", instrumentId: null, marketValue: "0.5" },
      ],
    });
    expect(tables.statements).toMatchObject([
      {
        id: "s",
        period: "2026-Q1",
        start_value: null,
        end_value: "1100.00",
        contributions: "1000.00",
        transfers: "30.00",
        fees: null,
        cash_cad: "100.00",
      },
    ]);
    expect(tables.statement_holdings).toEqual([
      {
        statement: "s",
        name: "Example Fund, Series F",
        symbol: "EXF1",
        currency: "CAD",
        units: "48.3917",
        value: "1000.00",
        value_currency: "CAD",
        book_value: "980.01",
        book_value_currency: "CAD",
        gone: null,
      },
    ]);
    // The price follows from the units and the value, so it is not noted.
    expect(tables.documents[0]?.notes).toBe(
      [
        "Transfers in: 50.00, out: 20.00",
        "Investment income: 3.21 CAD",
        "Example Fund, Series F, book value: 980.005",
      ].join("\n"),
    );
    expect(report).toContain("ISIN CA0000000017");
    expect(report).toContain("2026: contributions 1000.00");
  });

  it("adds up two lines of one holding, and tells sold from not listed", () => {
    const { tables } = invested({
      positions: [
        { quantity: "1.5", marketValue: "10" },
        { quantity: "2", marketValue: "20.5" },
      ],
    });
    expect(tables.statement_holdings).toMatchObject([
      { units: "3.5", value: "30.50", gone: null },
    ]);
    const sold = invested({ positions: [{ quantity: "0", marketValue: "0" }] });
    expect(sold.tables.statement_holdings).toMatchObject([
      { units: null, value: null, value_currency: null, gone: "yes" },
    ]);
  });

  it("calls one holding the same on every statement, and two never", () => {
    const statements = ["2026-Q1", "2026-Q2", "2026-Q3"];
    let sortOrder = 0;
    const on = (index: number, values: Partial<PositionInput>) => ({
      id: `line-${sortOrder}`,
      snapshotId: `snapshot-${index}`,
      sortOrder: sortOrder++,
      ...position,
      ...stamps,
      ...values,
    });
    const { tables, report } = invested(
      {},
      {
        documents: statements.map((periodKey) =>
          document(periodKey, { periodKey }),
        ),
        documentEnrichments: statements.map((documentId, index) => ({
          id: `e${index}`,
          documentId,
          kind: "investment_statement" as const,
          schemaVersion: 1,
          entryMethod: "manual",
          reviewStatus: "reviewed" as const,
          revision: 1,
          reviewedAt: null,
          ...stamps,
        })),
        investmentStatementSnapshots: statements.map((_, index) => ({
          id: `snapshot-${index}`,
          enrichmentId: `e${index}`,
          valuationDate: "2026-03-31",
          coverageStart: null,
          coverageEnd: null,
          summaryCoverage: "partial" as const,
          holdingsCoverage: "partial" as const,
          notes: null,
          ...stamps,
        })),
        investmentStatementPositions: [
          on(0, { marketValue: "10" }),
          on(0, { marketValue: "7", valueCurrency: "USD" }),
          on(1, { marketValue: "8", valueCurrency: "USD" }),
          on(2, { marketValue: "11" }),
          ...["ABC", "DEF"].map((sourceIdentifier) =>
            on(0, {
              lineKind: "other",
              instrumentId: null,
              sourceLabel: "Position",
              sourceIdentifier,
              marketValue: "1",
            }),
          ),
        ],
      },
    );
    expect(
      tables.statement_holdings.map(({ statement, name, currency, value }) => [
        statement,
        name,
        currency,
        value,
      ]),
    ).toEqual([
      ["2026-Q1", "Example Fund, Series F", "CAD", "10.00"],
      ["2026-Q1", "Example Fund, Series F (USD)", "USD", "7.00"],
      ["2026-Q1", "Position", "CAD", "1.00"],
      ["2026-Q1", "Position (DEF)", "CAD", "1.00"],
      ["2026-Q2", "Example Fund, Series F (USD)", "USD", "8.00"],
      ["2026-Q3", "Example Fund, Series F", "CAD", "11.00"],
    ]);
    expect(report).toContain("because a statement had it in two currencies");
  });

  it("takes the same cash in whichever order the amounts are", () => {
    const totals = [
      { cash: "12" },
      { scope: "currency_component" as const, currency: "CAD", cash: "5" },
    ];
    for (const inOrder of [totals, [...totals].reverse()]) {
      const { tables, report } = invested({ totals: inOrder });
      expect(tables.statements[0]?.cash_cad).toBe("5.00");
      expect(report).toContain("cash in CAD is 5 and 12");
    }
  });

  it("takes the account's currency from its statements", () => {
    const { tables, report } = invested({
      totals: [
        { currency: "USD", closingValue: "10" },
        { scope: "currency_component", closingValue: "5", cash: "5" },
      ],
      positions: [{ valueCurrency: "EUR", marketValue: "7" }],
    });
    expect(tables.accounts[0]?.currency).toBe("USD");
    expect(tables.statements[0]).toMatchObject({
      end_value: "10.00",
      cash_cad: "5.00",
    });
    expect(tables.statement_holdings[0]).toMatchObject({ value: null });
    expect(tables.documents[0]?.notes).toContain("value 7 EUR");
    expect(report).toContain("is only in the notes");
  });

  it("lists a draft in full instead of taking it over", () => {
    const { tables, tallies, report } = invested({
      reviewStatus: "draft",
      totals: [{ closingValue: "1100" }],
    });
    expect(tables.statements).toEqual([
      { id: "s", account: "a", period: "2026-Q1" },
    ]);
    expect(report).toContain("CAD: Closing market value 1100");
    expect(
      tallies.find(({ what }) => what === "Investment details of statements"),
    ).toMatchObject({ there: 1, taken: 0 });
  });
});

describe("the report", () => {
  it("shows a row that nothing looked at", () => {
    // It belongs to an account that is not there.
    const { report } = build({
      documents: [
        document("lost", { accountId: "gone", periodKey: "2026-01" }),
      ],
    });
    expect(report).toContain("1 not: NOT LOOKED AT");
  });

  it("writes cells that a spreadsheet and the import read back", () => {
    expect(
      toCsv([
        { a: 'Say "hi"', b: null },
        { a: "x\ny", c: 1 },
      ]),
    ).toBe('a,b,c\r\n"Say ""hi""",,\r\n"x\ny",,1');
  });
});
