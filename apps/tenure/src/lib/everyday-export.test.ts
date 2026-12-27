import { describe, expect, it } from "vitest";

import type { TenureData } from "~/lib/everyday-export";
import {
  buildEverydayExport,
  htmlToText,
  leftOutText,
  toCsv,
} from "~/lib/everyday-export";

const at = {
  createdAt: "2024-01-01 00:00:00",
  updatedAt: "2024-01-01 00:00:00",
};
const change = {
  ...at,
  employmentId: "job",
  currency: "CAD" as const,
  amountCents: null,
  commissionBasisPoints: null,
  notes: null,
  documentId: null,
  discussionId: null,
};
const paycheck = {
  ...at,
  employmentId: "job",
  payDate: "2024-02-02",
  periodStartDate: "2024-01-15",
  periodEndDate: "2024-01-28",
  grossPayCents: 200_000,
  incomeTaxCents: 30_000,
  federalIncomeTaxCents: 20_000,
  manitobaIncomeTaxCents: 10_000,
  cppCents: 0,
  cpp2Cents: 0,
  eiCents: 0,
  wiCents: 0,
  ltdCents: 0,
  extendedHealthCents: 0,
  travelMedicalCents: 0,
  unionDuesCents: 0,
  otherDeductionsCents: 0,
  deductionCorrectionCents: -500,
  netPayCents: 170_500,
  documentId: "stub",
};
const document = {
  ...at,
  employmentId: "job",
  discussionId: null,
  type: "pay_stub" as const,
  title: "February",
  documentDate: null,
  notes: null,
  originalFilename: "stub.pdf",
  fileId: "file-a",
  mimeType: "application/pdf",
  sizeBytes: 10,
};
const data: TenureData = {
  people: [
    {
      ...at,
      id: "person",
      householdId: "home",
      displayName: "Avery",
      sortOrder: 0,
    },
  ],
  employers: [
    {
      ...at,
      id: "employer",
      name: "Northwind",
      website: null,
      email: "hr@northwind.example",
      phone: null,
      addressLine1: "1 Main St",
      addressLine2: null,
      city: "Winnipeg",
      region: "MB",
      postalCode: null,
      countryCode: "CA",
      iconFileId: "icon",
      notes: "Side door",
    },
  ],
  employments: [
    {
      ...at,
      id: "job",
      employerId: "employer",
      personId: "person",
      jobTitle: "Clerk",
      status: "former",
      startDate: "2024-01-01",
      endDate: null,
      notes: "Desk 4",
      payFrequency: "semimonthly",
      biweeklyAnchorDate: null,
      deductionSettings: JSON.stringify({
        federalIncomeTaxEnabled: true,
        manitobaIncomeTaxEnabled: true,
        cpp2Enabled: false,
      }),
    },
  ],
  discussions: [
    {
      ...at,
      id: "undated",
      employmentId: "job",
      title: "Idea",
      discussionDate: null,
      participants: null,
      body: "<p>Later</p>",
    },
  ],
  documents: [
    { ...document, id: "stub" },
    {
      ...document,
      id: "offer",
      type: "offer_letter",
      fileId: "file-b",
      title: "Offer",
    },
  ],
  paychecks: [{ ...paycheck, id: "paycheck" }],
  compensationChanges: [
    {
      ...change,
      id: "c1",
      type: "annual_salary",
      effectiveDate: "2024-01-01",
      amountCents: 6_000_000,
    },
    {
      ...change,
      id: "c2",
      type: "commission",
      effectiveDate: "2024-06-01",
      commissionBasisPoints: 250,
    },
  ],
  payPeriodExceptions: [
    { employmentId: "job", periodKey: "2024-03-2", createdAt: at.createdAt },
  ],
  employmentRecordExceptions: [],
};

describe("export for Everyday OS", () => {
  const { tables, files, leftOut } = buildEverydayExport(data);

  it("carries the salary into a later commission change", () => {
    expect(tables.pay_changes).toMatchObject([
      {
        starts_on: "2024-01-01",
        per: "year",
        amount: "60000.00",
        commission: null,
      },
      {
        starts_on: "2024-06-01",
        per: "year",
        amount: "60000.00",
        commission: "2.5%",
      },
    ]);
  });

  it("gives tax once, and a zero only for a deduction the job lists", () => {
    expect(tables.paychecks?.[0]).toMatchObject({
      income_tax: null,
      federal_income_tax: "200.00",
      provincial_income_tax: "100.00",
      cpp: "0.00",
      cpp2: null,
      correction: "-5.00",
    });
    expect(tables.jobs?.[0]).toMatchObject({
      deductions: "federal_income_tax; provincial_income_tax; cpp; ei; other",
      skipped_periods: "2024-03-16",
    });
  });

  it("gives every file its own path and record", () => {
    expect(files.map(({ path }) => path)).toEqual([
      "files/Northwind/stub.pdf",
      "files/Northwind/stub (2).pdf",
    ]);
    expect(tables.documents).toMatchObject([
      { record: "paycheck", purpose: "pay-stub" },
      { record: "job", purpose: "offer-letter" },
    ]);
  });

  it("keeps the address of an employer in its notes", () => {
    expect(tables.organizations).toMatchObject([
      {
        email: "hr@northwind.example",
        notes: "Address:\n1 Main St\nWinnipeg, MB\nCanada\n\nSide door",
      },
    ]);
  });

  it("lists what has no place there", () => {
    const text = leftOutText(leftOut);
    for (const part of ["icon", "Desk 4", "no last day", "Idea", "Later"])
      expect(text).toContain(part);
  });

  it("writes notes as text and quotes cells", () => {
    expect(
      htmlToText(
        "<p>Agreed &amp; signed</p><ul><li><p>One</p></li><li><p>Two</p></li></ul><p>End</p>",
      ),
    ).toBe("Agreed & signed\n- One\n- Two\n\nEnd");
    expect(toCsv([{ a: 'x "y", z', b: null }])).toBe('a,b\r\n"x ""y"", z",');
  });
});
