/** The loose `searchParams` shape Next hands a page, plus two readers. */
export type AdminSearchParams = {
  [key: string]: string | string[] | undefined;
};

export function single(value: string | string[] | undefined): string {
  return typeof value === "string" ? value : "";
}

/** A page number from the URL, or `undefined` for "first page". */
export function positiveInt(value: string): number | undefined {
  if (value === "") return undefined;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}
