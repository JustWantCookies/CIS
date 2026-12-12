const eur = new Intl.NumberFormat("de-AT", { style: "currency", currency: "EUR" });
export const money = (cents: number) => eur.format(cents / 100);

const day = new Intl.DateTimeFormat("de-AT", { day: "2-digit", month: "2-digit", year: "numeric" });
export const date = (iso: string) => day.format(new Date(iso + "T00:00:00"));

export const isoDate = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (iso: string, n: number) => {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return isoDate(d);
};
