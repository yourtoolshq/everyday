export type Cell = string | number | null | undefined;
export type Row = Record<string, Cell>;

/** How many of a kind there were, and what happened to them. */
export interface Tally {
  what: string;
  there: number;
  taken: number;
  /** How many were not taken over, by reason. */
  not: Map<string, number>;
}

/** Something to look at after the import. `full` is what did not fit anywhere. */
export interface Remark {
  /** The account it is about, or a heading for what is about none. */
  of: string;
  text: string;
  full?: string;
}

export const quoted = (text: string) => `“${text}”`;
export const joined = (parts: (string | null | undefined | false)[]) =>
  parts.filter(Boolean).join("\n");
export const count = (many: number, one: string, several = `${one}s`) =>
  `${many} ${many === 1 ? one : several}`;

export function groupBy<T, K>(rows: readonly T[], key: (row: T) => K) {
  const groups = new Map<K, T[]>();
  for (const row of rows) {
    const group = groups.get(key(row));
    if (group) group.push(row);
    else groups.set(key(row), [row]);
  }
  return groups;
}

/** The day itself when it can be one, as dates were free text for a long time. */
export function dayOf(text: string | null | undefined) {
  const day = text?.trim();
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day < "1900-01-01")
    return null;
  const date = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === day
    ? day
    : null;
}

/** The first and last day of a month, a quarter or a year. */
export function periodDays(key: string) {
  const match = /^(\d{4})(?:-(\d{2})|-Q([1-4]))?$/.exec(key);
  if (!match) return null;
  const [, year = "", month, quarter] = match;
  if (year < "1900" || year > "2099") return null;
  const first = month ? Number(month) : quarter ? Number(quarter) * 3 - 2 : 1;
  const months = month ? 1 : quarter ? 3 : 12;
  if (first < 1 || first > 12) return null;
  return {
    start: `${year}-${String(first).padStart(2, "0")}-01`,
    end: new Date(Date.UTC(Number(year), first - 1 + months, 0))
      .toISOString()
      .slice(0, 10),
  };
}

/** Everyday OS reads these words as a cell with nothing in it. */
export const words = (text: string | null | undefined) => {
  const trimmed = text?.trim();
  if (!trimmed) return null;
  return /^(?:n\/a|na|null|none|\p{Pd}+)$/iu.test(trimmed)
    ? `${trimmed}.`
    : trimmed;
};

/** Cuts a text to what fits, and says so in it. The report then has all of it. */
export function fitted(text: string | null, most: number) {
  if (text === null || text.length <= most) return { text, cut: false };
  const ending = "\n[The rest did not fit.]";
  return { text: text.slice(0, most - ending.length) + ending, cut: true };
}

export const fileNamePart = (text: string) =>
  text
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[._ ]+|[. ]+$/g, "")
    .slice(0, 100) || "File";

/** Two names that the import takes for one. */
export const nameKey = (name: string) =>
  name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

/** Gives the second of two equal names one of its `others`, or else a number. */
export function uniqueNames() {
  const taken = new Set<string>();
  return (name: string, beside = "", others: string[] = []) => {
    const keyOf = (one: string) => `${nameKey(beside)} ${nameKey(one)}`;
    let unique =
      [name, ...others].find((one) => !taken.has(keyOf(one))) ?? name;
    for (let copy = 2; taken.has(keyOf(unique)); copy += 1) {
      unique = `${name} (${copy})`;
    }
    taken.add(keyOf(unique));
    return unique;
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
