import { describe, expect, it } from "vitest";

import type { TaxbookData } from "~/lib/everyday-export";
import { buildEverydayExport, toCsv } from "~/lib/everyday-export";

const item: TaxbookData["taxItems"][number] = {
  id: 0,
  taxYearId: 1,
  name: "",
  taxLineReference: null,
  type: "other",
  ownerKind: "household",
  personId: null,
  expectedAmountCents: null,
  actualAmountCents: null,
  status: "complete",
  valueSource: "manual",
  taxTreatment: null,
  notes: null,
};
const record = { notes: null, personId: null };
const slip = {
  customTypeName: null,
  notes: null,
  personId: 1,
  status: "used" as const,
};
const file = (fileId: string) => ({
  fileId,
  fileName: "scan.pdf",
  mimeType: "application/pdf",
  sizeBytes: 10,
});
const paycheque: TaxbookData["paycheques"][number] = {
  id: 1,
  employmentId: 1,
  payDate: "2024-01-31",
  grossPayCents: 200_000,
  incomeTaxCents: 30_000,
  federalIncomeTaxCents: 20_000,
  manitobaIncomeTaxCents: 10_000,
  cppCents: 5_000,
  cpp2Cents: 0,
  eiCents: 0,
  wiCents: 0,
  ltdCents: 0,
  extendedHealthCents: 0,
  travelMedicalCents: 0,
  unionDuesCents: 0,
  otherDeductionsCents: 0,
  netPayCents: 165_000,
  tenurePaycheckId: "p1",
  syncedFromTenure: true,
};

const data: TaxbookData = {
  households: [{ name: "Home", tenureLastSyncAt: null }],
  people: [
    { id: 1, householdId: 1, name: "Person A", sortOrder: 0 },
    { id: 2, householdId: 1, name: "Person B", sortOrder: 1 },
  ],
  taxYears: [
    { id: 1, householdId: 1, year: 2024, isActive: true, status: "tracking" },
  ],
  taxItems: [
    {
      ...item,
      id: 1,
      name: "Employment income — Employer",
      personId: 1,
      valueSource: "paycheques",
      taxTreatment: "employment_income",
      actualAmountCents: 400_000,
    },
    {
      ...item,
      id: 2,
      name: "Interest",
      personId: 1,
      taxTreatment: "interest_income",
      actualAmountCents: 12_345,
      notes: "Joint",
    },
    {
      ...item,
      id: 3,
      name: "Medical",
      taxTreatment: "medical_expense",
      valueSource: "records",
      actualAmountCents: 45_000,
    },
    {
      ...item,
      id: 4,
      name: "Moving",
      type: "deduction_contribution",
      personId: 2,
      taxLineReference: "Line 219",
      actualAmountCents: 5_000,
    },
    {
      ...item,
      id: 5,
      name: "Studio",
      personId: 2,
      valueSource: "self_employment",
      taxTreatment: "self_employment_income",
      actualAmountCents: -1_000,
    },
    {
      ...item,
      id: 6,
      name: "Donations",
      taxLineReference: "34900 / Schedule 9",
      expectedAmountCents: 9_000,
    },
    {
      ...item,
      id: 7,
      name: "Loan interest",
      taxLineReference: "31900",
      actualAmountCents: 700,
    },
  ],
  records: [
    {
      ...record,
      id: 1,
      taxItemId: 3,
      date: "2024-02-01",
      description: "Dentist",
      amountCents: 30_000,
      personId: 2,
    },
    {
      ...record,
      id: 2,
      taxItemId: 3,
      date: "2024-03-01",
      description: "Glasses",
      amountCents: 15_000,
    },
  ],
  recordAttachments: [{ recordId: 1, ...file("a") }],
  taxDocuments: [
    { ...slip, id: 1, taxItemId: 1, type: "t4", issuer: "EMPLOYER INC" },
    { ...slip, id: 2, taxItemId: 2, type: "t5", issuer: "Bank" },
  ],
  taxDocumentAttachments: [{ taxDocumentId: 2, ...file("b") }],
  businessActivities: [
    { id: 1, taxYearId: 1, personId: 2, taxItemId: 5, name: "Studio" },
  ],
  businessRecords: [
    {
      id: 1,
      businessActivityId: 1,
      kind: "revenue",
      expenseCategory: null,
      date: "2024-04-01",
      description: "Invoice",
      amountCents: 4_000,
      notes: null,
    },
    {
      id: 2,
      businessActivityId: 1,
      kind: "expense",
      expenseCategory: "supplies",
      date: "2024-04-02",
      description: "Paper",
      amountCents: 5_000,
      notes: null,
    },
  ],
  businessRecordAttachments: [{ businessRecordId: 2, ...file("c") }],
  craReferenceDocuments: [
    {
      id: 1,
      taxYearId: 1,
      category: "gst_hst_return",
      title: "Return",
      personId: null,
      documentDate: "2024-12-01",
      reportingPeriodLabel: "Q3",
      notes: null,
    },
  ],
  craReferenceDocumentAttachments: [],
  filings: [
    {
      id: 1,
      taxYearId: 1,
      personId: 1,
      kind: "original_return",
      status: "assessed",
      submissionDate: "2025-04-01",
      expectedResultCents: -2_000,
      returnCopyStatus: "attached",
      reason: null,
      expectedChangeCents: null,
      notes: null,
    },
    {
      id: 2,
      taxYearId: 1,
      personId: 1,
      kind: "adjustment",
      status: "submitted",
      submissionDate: "2025-06-01",
      expectedResultCents: null,
      returnCopyStatus: "unavailable",
      reason: "A late slip",
      expectedChangeCents: 500,
      notes: null,
    },
    {
      id: 3,
      taxYearId: 1,
      personId: 2,
      kind: "original_return",
      status: "preparing",
      submissionDate: null,
      expectedResultCents: 900,
      returnCopyStatus: "not_added_yet",
      reason: null,
      expectedChangeCents: null,
      notes: null,
    },
  ],
  filingAttachments: [{ filingId: 1, ...file("d") }],
  filingItemValues: [
    {
      id: 1,
      filingId: 1,
      taxItemId: 3,
      itemName: "Medical",
      ownerLabel: "Household",
      taxLineReference: null,
      amountCents: 40_000,
      differenceNote: "Without the glasses case",
    },
    {
      // Its item moved to line 12100 after the return was filed.
      id: 3,
      filingId: 1,
      taxItemId: 2,
      itemName: "Interest",
      ownerLabel: "Person A",
      taxLineReference: "13000",
      amountCents: 12_000,
      differenceNote: null,
    },
    {
      id: 2,
      filingId: 1,
      taxItemId: null,
      itemName: "Gone",
      ownerLabel: "Person A",
      taxLineReference: "Schedule 3",
      amountCents: 1_100,
      differenceNote: null,
    },
  ],
  filingAffectedTaxItems: [{ filingId: 2, taxItemId: 2 }],
  assessments: [
    {
      id: 1,
      filingId: 1,
      kind: "notice_of_assessment",
      assessmentDate: "2025-05-01",
      assessedResultCents: -2_100,
      refundOrPaymentDate: "2025-05-20",
      notes: null,
    },
  ],
  assessmentAttachments: [{ assessmentId: 1, ...file("gone") }],
  employments: [
    {
      id: 1,
      taxYearId: 1,
      personId: 1,
      taxItemId: 1,
      employerName: "Employer",
      payFrequency: "monthly",
      status: "active",
      endDate: null,
      typicalGrossOverrideCents: null,
      incomeTaxEnabled: true,
      federalIncomeTaxEnabled: true,
      manitobaIncomeTaxEnabled: true,
      deductionFieldOrder: null,
      cppEnabled: true,
      cpp2Enabled: true,
      eiEnabled: true,
      wiEnabled: false,
      ltdEnabled: false,
      extendedHealthEnabled: false,
      travelMedicalEnabled: false,
      unionDuesEnabled: false,
      phspReportedOnT4: false,
      unionDuesReportedOnT4: false,
      phspTaxItemId: null,
      unionDuesTaxItemId: null,
      tenureEmploymentId: "t1",
      otherDeductionsEnabled: true,
    },
  ],
  paycheques: [
    paycheque,
    {
      ...paycheque,
      id: 2,
      payDate: "2024-02-29",
      tenurePaycheckId: null,
      syncedFromTenure: false,
    },
  ],
};

describe("export for Everyday OS", () => {
  const { tables, files, typedPaychecks, tallies, report } =
    buildEverydayExport(data, {
      today: "2025-12-01",
      missingFiles: new Set(["gone"]),
    });
  const entry = (id: string) =>
    tables.tax_entries?.find((row) => row.id === id);

  it("gives the amount of an item to its records, or to its only document", () => {
    expect(entry("record-1")).toMatchObject({
      person: "Person B",
      line: "33099",
      title: "Dentist",
      amount: "300.00",
    });
    expect(entry("record-2")).toMatchObject({ person: null, amount: "150.00" });
    expect(entry("document-2")).toMatchObject({
      person: "Person A",
      from: "Bank",
      slip: "T5",
      line: "12100",
      amount: "123.45",
      notes: "Tax item: Interest\n\nJoint",
    });
    expect(entry("item-2")).toBeUndefined();
    // An expected amount is not one that is known.
    expect(entry("item-6")).toMatchObject({
      line: "34900",
      amount: null,
      notes: "Expected: 90.00",
    });
  });

  it("puts a T4 beside the pay of the employer as Tenure calls it", () => {
    expect(entry("document-1")).toMatchObject({
      from: "Employer",
      slip: "T4",
      line: null,
      amount: null,
      notes: "Issuer: EMPLOYER INC",
    });
  });

  it("leaves a line that isn't certain to the import, and guesses no person", () => {
    expect(entry("item-4")?.line).toBe(
      "Moving (Deduction / contribution, Line 219)",
    );
    expect(entry("item-7")).toMatchObject({ line: "other", person: null });
  });

  it("keeps the net income of a business on its line", () => {
    expect(entry("business-record-1")).toMatchObject({
      line: "13500",
      from: "Studio",
      amount: "40.00",
    });
    expect(entry("business-record-2")).toMatchObject({
      amount: "-50.00",
      notes: "Expense: Office stationery and supplies (T2125 line 8811)",
    });
  });

  it("gives a filed return what it was filed with, and who claimed what", () => {
    expect(tables.tax_returns).toEqual([
      {
        id: "filing-1",
        year: 2024,
        person: "Person A",
        filed_on: "2025-04-01",
        result: "-20.00",
        notes:
          "Filed amounts in the old Taxbook:\nMedical: 400.00. Without the glasses case\nGone (Schedule 3): 11.00\n\nNot among the filed amounts in the old Taxbook:\nEmployment income — Employer: 4000.00",
        "33099": "400.00",
        "13000": "120.00",
      },
    ]);
    expect(tables.tax_claims).toEqual([
      { year: 2024, line: "33099", person: "Person A", amount: "400.00" },
    ]);
    expect(tables.tax_return_events).toMatchObject([
      {
        return: "filing-1",
        type: "notice_of_assessment",
        amount: "-21.00",
        notes: "Refund or payment date: 2025-05-20",
      },
      {
        type: "Adjustment: A late slip",
        date: "2025-06-01",
        amount: null,
        notes: expect.stringContaining("About: Interest"),
      },
    ]);
    expect(entry("filing-3")).toMatchObject({
      line: "other",
      title: "Return that was being prepared",
      notes: "Expected result: 9.00 refund",
    });
  });

  it("gives every file its own path and lists what is missing", () => {
    expect(files.map(({ path }) => path)).toEqual([
      "files/2024/scan.pdf",
      "files/2024/scan (2).pdf",
      "files/2024/scan (3).pdf",
      "files/2024/scan (4).pdf",
    ]);
    expect(tables.documents).toContainEqual({
      record: "filing-1",
      file: "files/2024/scan (4).pdf",
      purpose: "tax-return",
    });
    expect(report).toContain("1 not: Missing in the backup");
  });

  it("lists only the paycheques that were typed in here", () => {
    expect(typedPaychecks).toEqual([
      {
        file: "_paycheques 2024 Employer, Person A (1).csv",
        rows: [
          expect.objectContaining({
            pay_date: "2024-02-29",
            gross: "2000.00",
            income_tax: null,
            federal_income_tax: "200.00",
            // Entered as zero, unlike a deduction that this job doesn't have.
            ei: "0.00",
            wage_loss: null,
            net: "1650.00",
          }),
        ],
      },
    ]);
    expect(report).toContain("2 paycheques, 1 typed in here, gross 4000.00");
  });

  it("counts everything, and the amounts stay the same", () => {
    for (const { there, taken, not } of tallies) {
      expect(taken + [...not.values()].reduce((a, b) => a + b, 0)).toBe(there);
    }
    expect(report).toContain("Tax items: 7 there, 6 in the export");
    expect(report).toContain("Amounts: 620.45 there, 620.45 in the export.");
    expect(report).toContain("33099: all 450.00; claimed by Person A 400.00");
  });

  it("points out what it didn't look at, and tells two people of one name apart", () => {
    const [first] = data.records;
    const odd = buildEverydayExport(
      {
        ...data,
        people: data.people.map((person) => ({ ...person, name: "Person A" })),
        // Pay can't have records here, so nothing expects one.
        records: [...data.records, { ...first!, id: 9, taxItemId: 1 }],
      },
      { today: "2025-12-01", missingFiles: new Set() },
    );
    expect(odd.report).toContain(
      "Records: 3 there, 2 in the export\n  1 not: NOT LOOKED AT",
    );
    expect(
      odd.tables.tax_entries?.find(({ id }) => id === "business-record-1"),
    ).toMatchObject({ person: "Person A (2)" });
  });

  it("quotes cells", () => {
    expect(toCsv([{ a: 'x "y", z', b: null }])).toBe('a,b\r\n"x ""y"", z",');
  });
});
