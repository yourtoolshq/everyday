import Decimal from "decimal.js";

import type { Cell, Row } from "~/lib/everyday-export/shared";
import type { SummaryField } from "~/modules/investment-statements/domain/entry-preferences";
import type {
  PositionInput,
  TotalInput,
} from "~/modules/investment-statements/domain/snapshot-dto";
import type { InstrumentKind } from "~/modules/investments/domain/enums";
import {
  groupBy,
  joined,
  nameKey,
  periodDays,
  quoted,
  uniqueNames,
  words,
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

/** What something held is called there, and what it is priced in. */
export type NamedHolding = {
  name: string;
  symbol: string | null;
  currency: string;
  /** Null for a line that no stock or fund was chosen for. */
  instrument: Instrument | null;
  /**
   * What it is called when a statement values it in another currency. A statement there lists each
   * holding once, so one that had a line in two currencies is two holdings, on every statement.
   */
  besides: Map<string, string>;
};

/** Which holding a line is about: its stock or fund, or else what the statement printed. */
export const holdingKey = ({
  instrumentId,
  sourceLabel,
  sourceSeries,
  sourceIdentifier,
}: Pick<
  PositionInput,
  "instrumentId" | "sourceLabel" | "sourceSeries" | "sourceIdentifier"
>) =>
  instrumentId ??
  JSON.stringify(
    [sourceLabel, sourceSeries, sourceIdentifier].map((text) =>
      nameKey(text ?? ""),
    ),
  );

const mostCommon = (values: string[]) => {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort(
    ([one, many], [other, more]) => more - many || one.localeCompare(other),
  )[0]?.[0];
};

const withSeries = (name: string, series: string | null) => {
  const parts = nameKey(name).split(/[\s,()-]+/);
  const own = series?.trim();
  if (!own || own.split(/\s+/).every((part) => parts.includes(nameKey(part)))) {
    return name;
  }
  return `${name}, ${/series|class/i.test(own) ? "" : "Series "}${own}`;
};

/** Names everything that is held, the same on every statement and each one differently. */
export function nameHoldings(
  instruments: Instrument[],
  positions: (PositionInput & { snapshotId: string })[],
): Map<string, NamedHolding> {
  const unique = uniqueNames();
  const lines = groupBy(
    positions.filter(({ lineKind }) => lineKind !== "cash"),
    holdingKey,
  );
  const named = new Map<string, NamedHolding>();
  const add = (
    key: string,
    name: string,
    symbol: string | null,
    instrument: Instrument | null,
    identifier: string | null,
  ) => {
    const own = lines.get(key) ?? [];
    const known = (currencies: (string | null)[]) =>
      currencies.flatMap((one) => (one !== null && isKnown(one) ? [one] : []));
    // What it is priced in was said on each statement.
    const currency =
      mostCommon(known(own.map((line) => line.unitPriceCurrency))) ??
      mostCommon(known(own.map((line) => line.valueCurrency))) ??
      "CAD";
    const short = (words(name) ?? "Holding").slice(0, 170);
    const unlike = [identifier, currency, symbol]
      .filter(Boolean)
      .map((beside) => `${short} (${beside})`);
    const unlikeName = unique(short, "", unlike);
    const inSeveral = [...groupBy(own, ({ snapshotId }) => snapshotId).values()]
      .map((same) => new Set(known(same.map((line) => line.valueCurrency))))
      .some((currencies) => currencies.size > 1);
    const others = inSeveral
      ? new Set(known(own.map((line) => line.valueCurrency)))
      : new Set<string>();
    others.delete(currency);
    named.set(key, {
      name: unlikeName,
      symbol,
      currency,
      instrument,
      besides: new Map(
        [...others]
          .sort()
          .map((other) => [other, unique(`${unlikeName} (${other})`)]),
      ),
    });
  };
  for (const instrument of instruments) {
    const { id, displayName, series, identifiers } = instrument;
    const symbol =
      ["ticker", "fund_code"]
        .map((kind) => identifiers.find((one) => one.kind === kind)?.value)
        .find((value) => value && value.length <= 40) ?? null;
    add(id, withSeries(displayName.trim(), series), symbol, instrument, null);
  }
  for (const [key, [line]] of lines) {
    if (named.has(key) || !line) continue;
    const { sourceLabel, sourceSeries, sourceIdentifier } = line;
    add(
      key,
      withSeries(sourceLabel.trim(), sourceSeries),
      null,
      null,
      sourceIdentifier,
    );
  }
  return named;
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
  named: ReadonlyMap<string, { name: string }>,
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
      const { sourceLabel, valueCurrency } = position;
      const name = named.get(holdingKey(position))?.name;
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
    holdings: named,
  }: {
    periodKey: string;
    /** The account's. */
    currency: string;
    holdings: ReadonlyMap<string, NamedHolding>;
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
  for (const line of cashLines) {
    const rest = [
      line.bookCost &&
        `book value ${line.bookCost} ${line.bookCostCurrency ?? line.valueCurrency}`,
      line.unitPrice &&
        `price ${line.unitPrice} ${line.unitPriceCurrency ?? line.valueCurrency}`,
    ].filter(Boolean);
    if (rest.length > 0) notes.push(`${line.sourceLabel}: ${rest.join(", ")}`);
  }
  // A line of cash says it best, then the part of the account in that currency, then the whole.
  const partsFirst = [...totals].sort(
    (one, other) =>
      Number(one.scope === "account_total") -
      Number(other.scope === "account_total"),
  );
  for (const { currency: of, scope, cash: said } of partsFirst) {
    const value = number(said);
    if (value === null) continue;
    const listed = cash.get(of);
    if (listed === undefined && isKnown(of)) {
      cash.set(of, value);
    } else if (!listed?.eq(value)) {
      const where = scope === "account_total" ? "the whole account" : `${of}`;
      notes.push(`Cash for ${where}: ${said} ${of}`);
      if (listed) {
        changed.push(
          `cash in ${of} is ${listed.toFixed()} and ${said}, of which the first is taken`,
        );
      }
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
    const { valueCurrency, sourceNote, sourcePage } = position;
    const holding = named.get(holdingKey(position))!;
    const beside = holding.besides.get(valueCurrency);
    const name = beside ?? holding.name;
    const say = (text: string) => notes.push(`${name}: ${text}`);
    if (!holding.instrument && position.sourceIdentifier) {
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
      symbol: holding.symbol,
      currency: beside === undefined ? holding.currency : valueCurrency,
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

    const same = lines.find((one) => one.name === name);
    if (!same) {
      lines.push(line);
      continue;
    }
    // There, a statement lists each holding once.
    const added = (one: Decimal | null, other: Decimal | null) =>
      one && other ? one.plus(other) : null;
    const said = (one: Line) =>
      [
        `${one.units?.toFixed() ?? "?"} units`,
        `worth ${one.value?.toFixed() ?? "?"}`,
        one.book &&
          `with a book value of ${one.book.toFixed()} ${one.bookCurrency}`,
      ]
        .filter(Boolean)
        .join(" ");
    say(`was on several lines: ${said(same)}, and ${said(line)}`);
    changed.push(`${quoted(name)} was on several lines, which are added up`);
    same.units = added(same.units, line.units);
    same.value = added(same.value, line.value);
    same.book =
      same.bookCurrency === line.bookCurrency
        ? added(same.book, line.book)
        : null;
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
