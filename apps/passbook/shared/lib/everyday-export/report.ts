import type { AccountSummary } from "~/lib/everyday-export";
import type { Remark, Row, Tally } from "~/lib/everyday-export/shared";
import { count, groupBy } from "~/lib/everyday-export/shared";

const heading = (text: string) => `${text}\n${"=".repeat(text.length)}`;
const indented = (text: string) => text.replace(/^/gm, "    ");

/** What there was, what is in the export, and what someone has to look at. */
export function reportText({
  tables,
  tallies,
  remarks,
  summaries,
  today,
  tooLarge,
  dropped,
  people,
  banks,
  instruments,
}: {
  tables: Record<string, Row[]>;
  tallies: Tally[];
  remarks: Remark[];
  summaries: AccountSummary[];
  today: string;
  tooLarge: string | null;
  dropped: string[];
  people: string[];
  banks: string[];
  instruments: string[];
}) {
  return (
    [
      heading("How many there were, and how many are in the export"),
      tallies
        .map(({ what, there, taken, not }) =>
          [
            `${what}: ${there} there, ${taken} in the export`,
            ...[...not].map(([reason, many]) => `  ${many} not: ${reason}`),
          ].join("\n"),
        )
        .join("\n"),
      heading("What the import has to show before you save it"),
      Object.entries(tables)
        .map(([name, rows]) => `${name}: ${count(rows.length, "row")}`)
        .join("\n"),
      ...(tooLarge ? [tooLarge] : []),
      `Household: ${people.join(", ") || "nobody"}. The import asks who it is when it doesn’t know a name.`,
      `Banks: ${banks.join(", ") || "none"}. One that has another name in Everyday OS becomes a second organization. Give it the same name there before you import.`,
      heading("To compare after the import"),
      ...(summaries.length > 0
        ? summaries.map(({ name, facts, missing, years }) =>
            [
              name,
              ...facts.map((fact) => `  ${fact}`),
              `  Missing in Passbook on ${today}: ${missing.length === 0 ? "none" : `${missing.length} (${missing.join(", ")})`}`,
              ...years.map(
                ({ year, contributions, withdrawals }) =>
                  `  ${year}: contributions ${contributions}, withdrawals ${withdrawals}`,
              ),
            ].join("\n"),
          )
        : ["There are no accounts."]),
      heading("To check or to enter by hand"),
      ...(remarks.length > 0
        ? [...groupBy(remarks, ({ of }) => of)].map(([of, own]) =>
            [
              of,
              ...own.map(({ text, full }) =>
                full ? `- ${text}\n${indented(full)}` : `- ${text}`,
              ),
            ].join("\n"),
          )
        : ["Nothing."]),
      heading("Stocks and funds, with what has no field there"),
      instruments.length > 0
        ? [
            "Only the name, the symbol and the currency are taken over. Keep this file for the rest.",
            ...instruments.map((line) => `- ${line}`),
          ].join("\n")
        : "There are none.",
      heading("Not taken over, because it works differently there"),
      dropped.map((line) => `- ${line}.`).join("\n"),
    ].join("\n\n") + "\n"
  );
}
