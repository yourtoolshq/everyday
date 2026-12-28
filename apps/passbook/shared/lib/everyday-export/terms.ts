import type { AccountTerms, AccountTermsField } from "~/lib/account-terms";
import type { Row } from "~/lib/everyday-export/shared";
import { accountTermsFieldLabels } from "~/lib/account-terms";
import { dayOf, joined, words } from "~/lib/everyday-export/shared";

// Rates and fees were free text here. There, a rate is a number of its own or one beside the
// bank's prime rate, and a fee is an amount. What is not clearly one of those goes to the notes.

const plain = (number: string) =>
  number.includes(".") ? number.replace(/\.?0+$/, "") : number;
const isPercent = (number: string) =>
  Number(number) <= 100 && (plain(number).split(".")[1]?.length ?? 0) <= 4;

export function readRate(text: string) {
  const entry = text
    .trim()
    .replace(/[−–—]/g, "-")
    .replace(/\s+/g, " ")
    .toLowerCase();
  const fixed = /^(\d+(?:\.\d+)?) ?%?(?: fixed)?$/.exec(entry)?.[1];
  if (fixed) {
    return isPercent(fixed)
      ? { basis: "fixed" as const, percent: plain(fixed) }
      : null;
  }
  const beside =
    /^(?:prime(?: rate)?|p)(?: ?(?<sign>[+-]) ?(?<by>\d+(?:\.\d+)?) ?%?)?$/.exec(
      entry,
    );
  if (!beside) return null;
  const { sign, by = "0" } = beside.groups ?? {};
  if (!isPercent(by)) return null;
  const isBelow = sign === "-" && Number(by) > 0;
  return {
    basis: "prime" as const,
    percent: `${isBelow ? "-" : ""}${plain(by)}`,
  };
}

const maxAmount = 99_999_999.99;
export function readAmount(text: string) {
  const entry = text.trim().replace(/^\$ ?|(?<=\d),(?=\d{3}(?:\D|$))/g, "");
  return /^\d+(?:\.\d{1,2})?$/.test(entry) && Number(entry) <= maxAmount
    ? entry
    : null;
}

export const describeTerms = (terms: AccountTerms) =>
  (Object.keys(accountTermsFieldLabels) as AccountTermsField[])
    .filter((field) => terms[field]?.trim())
    .map((field) => `${accountTermsFieldLabels[field]}: ${terms[field]}`);

/** One entry of terms, and what of it could not be read as a value. */
export function termsRow(
  terms: AccountTerms,
  startsOn: string,
  /** The account's. A limit or a fee was always in CAD here. */
  currency: string,
): { row: Row; unclear: string[] } {
  const unclear: string[] = [];
  const read = <T>(
    field: AccountTermsField,
    parse: (text: string) => T | null,
  ): T | null => {
    const text = terms[field]?.trim();
    if (!text) return null;
    const value = parse(text);
    if (value === null) {
      const inCad =
        currency !== "CAD" &&
        (field === "creditLimit" || field === "annualFee");
      unclear.push(
        `${accountTermsFieldLabels[field]}: ${text}${inCad ? " CAD" : ""}`,
      );
    }
    return value;
  };
  const readMoney = (text: string) =>
    currency === "CAD" ? readAmount(text) : null;
  /** Nothing can end before the terms start. */
  const readEnd = (text: string) => {
    const day = dayOf(text);
    return day !== null && day >= startsOn ? day : null;
  };

  const rate = read("interestRate", readRate);
  const promotion = read("promotionalInterestRate", (text) => {
    const found = readRate(text);
    return found?.basis === "fixed" ? found.percent : null;
  });
  const promotionEnds = read("promotionalInterestRateExpires", (text) =>
    promotion === null ? null : readEnd(text),
  );
  return {
    row: {
      starts_on: startsOn,
      interest_rate: rate?.percent,
      rate_basis: rate?.basis,
      promotional_rate: promotion,
      promotional_rate_ends_on: promotionEnds,
      credit_limit: read("creditLimit", readMoney),
      yearly_fee: read("annualFee", readMoney),
      term_ends_on: read("renewalDate", readEnd),
      insurance: words(terms.insurance),
    },
    unclear,
  };
}

/** A row there needs a value or a note. Here, no terms from a day on was an entry too. */
export function termsNotes(
  { row, unclear }: ReturnType<typeof termsRow>,
  notes: string | null,
) {
  const values = Object.entries(row).filter(([key]) => key !== "starts_on");
  const text = joined([...unclear, notes?.trim()]);
  if (text) return text;
  return values.some(([, value]) => value != null)
    ? null
    : "No terms from this day on.";
}
