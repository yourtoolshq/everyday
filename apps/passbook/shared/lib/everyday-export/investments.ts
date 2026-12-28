import Decimal from "decimal.js";

import type { Cell, Row } from "~/lib/everyday-export/shared";
import type { SummaryField } from "~/modules/investment-statements/domain/entry-preferences";
import type {
  PositionInput,
  TotalInput,
} from "~/modules/investment-statements/domain/snapshot-dto";
import type { InstrumentKind } from "~/modules/investments/domain/enums";
import {
  joined,
  periodDays,
  quoted,
  uniqueNames,
} from "~/lib/everyday-export/shared";
import { summaryFieldLabels } from "~/modules/investment-statements/domain/entry-preferences";

// What a statement says goes to its amounts, its holdings and its cash. Whatever has no field there,
// such as a book value of the whole account, is written into the notes of the statement's file.

export const currencies = ["CAD", "USD", "INR"];
const isKnown = (currency: string | null | undefined) =>
  currency != null && currencies.includes(currency);

const Exact = Decimal.clone({ precision: 80, rounding: Decimal.ROUND_HALF_UP });
const maxAmount = "99999999.99";

const number = (text: string | null) => {
  const trimmed = text?.trim();
  if (!trimmed) return null;
  try {
    const value = new Exact(trimmed);
    return value.isFinite() ? value : null;
  } catch {
    return null;
  }
};

export type Instrument = {
  id: string;
  kind: InstrumentKind;
  displayName: string;
  series: string | null;
  notes: string | null;
  identifiers: { kind: string; value: string; namespace: string | null }[];
};

export type NamedInstrument = Instrument & {
  name: string;
  symbol: string | null;
  currency: string;
};

const mostCommon = (values: string[]) => {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort(
    ([one, many], [other, more]) => more - many || one.localeCompare(other),
  )[0]?.[0];
};

/** What an instrument is called there: with its series, and apart from any other of that name. */
export function nameInstruments(
  instruments: Instrument[],
  positions: PositionInput[],
): Map<string, NamedInstrument> {
  const unique = uniqueNames();
  return new Map(
    instruments.map((instrument) => {
      const { id, series, identifiers } = instrument;
      const name = instrument.displayName.trim();
      const has = (part: string) =>
        name
          .toLowerCase()
          .split(/[\s,()-]+/)
          .includes(part.toLowerCase());
      const withSeries =
        !series?.trim() || series.trim().split(/\s+/).every(has)
          ? name
          : `${name}, ${/series|class/i.test(series) ? "" : "Series "}${series.trim()}`;
      const own = positions.filter(({ instrumentId }) => instrumentId === id);
      const symbol =
        ["ticker", "fund_code"]
          .map((kind) => identifiers.find((one) => one.kind === kind)?.value)
          .find((value) => value && value.length <= 40) ?? null;
      // What it is priced in was said on each statement.
      const priced = own.flatMap(({ unitPriceCurrency }) =>
        unitPriceCurrency && isKnown(unitPriceCurrency)
          ? [unitPriceCurrency]
          : [],
      );
      const valued = own.flatMap(({ valueCurrency }) =>
        isKnown(valueCurrency) ? [valueCurrency] : [],
      );
      const currency = mostCommon(priced) ?? mostCommon(valued) ?? "CAD";
      return [
        id,
        {
          ...instrument,
          name: unique(withSeries.slice(0, 190), `${symbol} ${currency}`),
          symbol,
          currency,
        },
      ];
    }),
  );
}

/** The currency an account's statements say it is in. Null when they don't. */
export function accountCurrency(
  snapshots: { totals: TotalInput[]; positions: PositionInput[] }[],
) {
  const stated = snapshots.flatMap(({ totals }) =>
    totals
      .filter(({ scope }) => scope === "account_total")
      .map(({ currency }) => currency),
  );
  const held = snapshots.flatMap(({ positions }) =>
    positions.map(({ valueCurrency }) => valueCurrency),
  );
  const said =
    stated.length > 0 ? stated : new Set(held).size === 1 ? held : [];
  const currency = mostCommon(said.filter(isKnown)) ?? null;
  return {
    currency,
    others: [...new Set(stated)].filter((one) => one !== currency).sort(),
  };
}

export type Snapshot = {
  valuationDate: string;
  coverageStart: string | null;
  coverageEnd: string | null;
  notes: string | null;
  totals: TotalInput[];
  positions: PositionInput[];
};

const moneyFields = Object.keys(summaryFieldLabels) as SummaryField[];

/** Everything someone entered, for a list of what was not taken over. */
export function describeDetails(
  { valuationDate, notes, totals, positions }: Snapshot,
  instruments: ReadonlyMap<string, { name: string }>,
) {
  return joined([
    `Values on ${valuationDate}`,
    ...totals.flatMap((total) => {
      const values = moneyFields
        .filter((field) => total[field]?.trim())
        .map((field) => `${summaryFieldLabels[field]} ${total[field]}`);
      const scope =
        total.scope === "account_total" ? "" : ", part of the account";
      return values.length > 0
        ? [`${total.currency}${scope}: ${values.join(", ")}`]
        : [];
    }),
    ...positions.map((position) => {
      const { instrumentId, sourceLabel, valueCurrency } = position;
      const name =
        (instrumentId && instruments.get(instrumentId)?.name) ?? null;
      const values = [
        position.quantity && `${position.quantity} units`,
        position.marketValue &&
          `value ${position.marketValue} ${valueCurrency}`,
        position.unitPrice &&
          `price ${position.unitPrice} ${position.unitPriceCurrency ?? ""}`.trim(),
        position.bookCost &&
          `book value ${position.bookCost} ${position.bookCostCurrency ?? ""}`.trim(),
      ].filter(Boolean);
      return `${name ?? sourceLabel}: ${values.join(", ") || "nothing entered"}`;
    }),
    notes?.trim(),
  ]);
}

/** What a saved snapshot becomes: its statement's amounts, a row for each holding, and notes. */
export function statementDetails(
  snapshot: Snapshot,
  {
    periodKey,
    currency,
    instruments,
  }: {
    periodKey: string;
    /** The account's. */
    currency: string;
    instruments: ReadonlyMap<string, NamedInstrument>;
  },
) {
  const { totals, positions, valuationDate, coverageStart, coverageEnd } =
    snapshot;
  const notes: string[] = [];
  /** Changed on the way, so someone should look. */
  const changed: string[] = [];

  /** An amount as it can be stored there. Any other one goes to the notes as it was. */
  const amount = (text: string | null, what: string, sign: "any" | "+") => {
    const value = number(text);
    if (value === null) return null;
    if (value.abs().gt(maxAmount) || (sign === "+" && value.isNegative())) {
      notes.push(`${what}: ${text}`);
      changed.push(`${what} is ${text}, which can’t be entered there`);
      return null;
    }
    const cents = value.toDecimalPlaces(2);
    if (!cents.eq(value)) {
      notes.push(`${what}: ${text}`);
      changed.push(`${what} is rounded from ${text}`);
    }
    return cents.toFixed(2);
  };

  const days = periodDays(periodKey);
  if (valuationDate !== days?.end) notes.push(`Values on ${valuationDate}`);
  if (
    (coverageStart && coverageStart !== days?.start) ||
    (coverageEnd && coverageEnd !== days?.end)
  ) {
    notes.push(`Covers ${coverageStart ?? "?"} to ${coverageEnd ?? "?"}`);
  }

  const total = totals.find(
    (one) => one.scope === "account_total" && one.currency === currency,
  );
  const amounts: Row = {};
  if (total) {
    const said = (field: SummaryField, sign: "any" | "+" = "+") =>
      amount(total[field], summaryFieldLabels[field], sign);
    amounts.start_value = said("openingValue", "any");
    amounts.end_value = said("closingValue", "any");
    amounts.contributions = said("contributions");
    amounts.withdrawals = said("withdrawals");
    const [came, went] = [said("transfersIn"), said("transfersOut")];
    if (came !== null || went !== null) {
      // There, what came in and what went out is one amount.
      amounts.transfers = new Exact(came ?? 0).minus(went ?? 0).toFixed(2);
      if (Number(came) !== 0 && Number(went) !== 0) {
        notes.push(`Transfers in: ${came}, out: ${went}`);
      }
    }
    amounts.fees = said("fees");
    for (const field of [
      "bookCost",
      "income",
      "reportedValueChange",
    ] as const) {
      if (total[field]?.trim()) {
        notes.push(`${summaryFieldLabels[field]}: ${total[field]} ${currency}`);
      }
    }
  }
  for (const other of totals) {
    const values = moneyFields.filter(
      // A part of the account can still say its cash, which goes to the cash of its currency.
      (field) =>
        other[field]?.trim() && !(field === "cash" && isKnown(other.currency)),
    );
    if (other === total || values.length === 0) continue;
    const scope =
      other.scope === "account_total" ? "" : ", part of the account";
    notes.push(
      `In ${other.currency}${scope}: ${values
        .map((field) => `${summaryFieldLabels[field]} ${other[field]}`)
        .join(", ")}`,
    );
    if (other.scope === "account_total") {
      changed.push(
        `its amounts in ${other.currency} are only in the notes, because the account is in ${currency}`,
      );
    }
  }

  // Cash

  const cashLines = positions.filter(({ lineKind }) => lineKind === "cash");
  const cash = new Map<string, Decimal>();
  for (const line of cashLines) {
    const value = number(line.marketValue);
    if (value === null || !isKnown(line.valueCurrency)) {
      notes.push(
        `${line.sourceLabel}: ${value === null ? "no value" : `${line.marketValue} ${line.valueCurrency}`}`,
      );
      if (value !== null) {
        changed.push(`cash in ${line.valueCurrency} is only in the notes`);
      }
      continue;
    }
    cash.set(
      line.valueCurrency,
      (cash.get(line.valueCurrency) ?? new Exact(0)).plus(value),
    );
  }
  for (const { currency: of, cash: said } of totals) {
    const value = number(said);
    if (value === null) continue;
    const listed = cash.get(of);
    if (listed === undefined && isKnown(of)) cash.set(of, value);
    else if (!listed?.eq(value)) {
      notes.push(`Cash at the top of the statement: ${said} ${of}`);
    }
  }
  for (const [of, value] of cash) {
    amounts[`cash_${of.toLowerCase()}`] = amount(
      value.toFixed(),
      `Cash in ${of}`,
      "any",
    );
  }

  // Holdings

  interface Line {
    name: string;
    symbol: string | null;
    currency: string;
    valueCurrency: string;
    bookCurrency: string | null;
    units: Decimal | null;
    value: Decimal | null;
    book: Decimal | null;
  }
  const lines: Line[] = [];
  for (const position of positions) {
    if (position.lineKind === "cash") continue;
    const { sourceLabel, valueCurrency, sourceNote, sourcePage } = position;
    const instrument = position.instrumentId
      ? instruments.get(position.instrumentId)
      : undefined;
    const label = [sourceLabel.trim(), position.sourceSeries?.trim()]
      .filter(Boolean)
      .join(", ");
    const name = instrument?.name ?? label.slice(0, 190);
    const say = (text: string) => notes.push(`${name}: ${text}`);
    if (!instrument && position.sourceIdentifier) {
      say(`identifier ${position.sourceIdentifier}`);
    }
    if (sourceNote?.trim()) {
      say(`${sourceNote.trim()}${sourcePage ? ` (page ${sourcePage})` : ""}`);
    }
    const money = (text: string | null, of: string | null, what: string) => {
      const value = number(text);
      if (value === null || isKnown(of)) return value;
      say(`${what} ${text} ${of ?? "without a currency"}`);
      changed.push(`the ${what} of ${quoted(name)} is only in the notes`);
      return null;
    };
    const line: Line = {
      name,
      symbol: instrument?.symbol ?? null,
      currency:
        instrument?.currency ??
        (isKnown(valueCurrency) ? valueCurrency : currency),
      valueCurrency: isKnown(valueCurrency) ? valueCurrency : currency,
      bookCurrency: position.bookCostCurrency ?? valueCurrency,
      units: number(position.quantity),
      value: money(position.marketValue, valueCurrency, "value"),
      book: money(
        position.bookCost,
        position.bookCostCurrency ?? valueCurrency,
        "book value",
      ),
    };
    if (!isKnown(line.bookCurrency)) line.bookCurrency = null;

    // There, the price is worked out from the units and the value.
    const price = number(position.unitPrice);
    const priceCurrency = position.unitPriceCurrency ?? valueCurrency;
    if (price !== null) {
      const decimals = Math.max(2, price.decimalPlaces());
      const isWorkedOut =
        line.units !== null &&
        line.value !== null &&
        !line.units.isZero() &&
        priceCurrency === valueCurrency &&
        line.units
          .times(price)
          .minus(line.value)
          .abs()
          .lte(
            line.units.abs().times(new Exact(10).pow(-decimals)).plus("0.01"),
          );
      if (!isWorkedOut) say(`price ${position.unitPrice} ${priceCurrency}`);
    }

    const isSame = (one: Line) =>
      one.name === line.name && one.symbol === line.symbol;
    const same = lines.find(
      (one) =>
        isSame(one) &&
        one.valueCurrency === line.valueCurrency &&
        one.bookCurrency === line.bookCurrency,
    );
    if (same) {
      // There, a statement lists each holding once.
      const added = (one: Decimal | null, other: Decimal | null) =>
        one && other ? one.plus(other) : null;
      const before = [same.units, same.value].map(
        (one) => one?.toFixed() ?? "?",
      );
      say(
        `was on two lines, ${before.join(" units worth ")} and ${line.units?.toFixed() ?? "?"} units worth ${line.value?.toFixed() ?? "?"}`,
      );
      changed.push(`${quoted(name)} was on two lines, which are added up`);
      same.units = added(same.units, line.units);
      same.value = added(same.value, line.value);
      same.book = added(same.book, line.book);
      continue;
    }
    if (lines.some(isSame)) {
      line.name = `${name} (${line.valueCurrency})`;
      line.currency = line.valueCurrency;
    }
    lines.push(line);
  }

  const holdings = lines.map((line): Row & { name: string } => {
    // A quantity and a value of zero is how someone said that it is sold.
    const isGone = Boolean(line.units?.isZero() && line.value?.isZero());
    if (isGone && line.book && !line.book.isZero()) {
      notes.push(`${line.name}: book value ${line.book.toFixed()}`);
    }
    const units = line.units?.toFixed() ?? null;
    const fits = units === null || /^\d{1,15}(?:\.\d{1,20})?$/.test(units);
    if (!fits) {
      notes.push(`${line.name}: ${units} units`);
      changed.push(`the units of ${quoted(line.name)} are only in the notes`);
    }
    const given = (value: Decimal | null, what: string): Cell =>
      isGone || value === null
        ? null
        : amount(value.toFixed(), `${line.name}, ${what}`, "+");
    const value = given(line.value, "value");
    const book = given(line.book, "book value");
    return {
      name: line.name,
      symbol: line.symbol,
      currency: line.currency,
      units: isGone || !fits ? null : units,
      value,
      value_currency: value === null ? null : line.valueCurrency,
      book_value: book,
      book_value_currency: book === null ? null : line.bookCurrency,
      gone: isGone ? "yes" : null,
    };
  });

  for (const { currency: of, sourceNote, sourcePage } of totals) {
    if (!sourceNote?.trim()) continue;
    const page = sourcePage ? ` (page ${sourcePage})` : "";
    notes.push(`Summary in ${of}: ${sourceNote.trim()}${page}`);
  }
  for (const { sourceLabel, sourceNote, lineKind } of positions) {
    if (lineKind === "cash" && sourceNote?.trim()) {
      notes.push(`${sourceLabel}: ${sourceNote.trim()}`);
    }
  }
  if (snapshot.notes?.trim()) notes.push(snapshot.notes.trim());

  return { amounts, holdings, notes, changed };
}
