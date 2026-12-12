import { useState, type FormEvent } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";
import { CATEGORIES, LOCATIONS, SearchSchema, firstIssue } from "../lib/validation";
import { addDays, date, isoDate, money } from "../lib/format";
import { dbMessage } from "../lib/errors";

type Offer = {
  car_id: string;
  provider_name: string;
  provider_rating: number;
  model: string;
  category: string;
  location: string;
  seats: number;
  transmission: string;
  fuel: string;
  days: number;
  daily_price_cents: number;
  service_fee_cents: number;
  total_price_cents: number;
};

export function SearchPage({ session }: { session: Session | null }) {
  const today = isoDate(new Date());
  const [location, setLocation] = useState<string>("Wien");
  const [start, setStart] = useState(addDays(today, 1));
  const [end, setEnd] = useState(addDays(today, 4));
  const [category, setCategory] = useState<string>("");
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function search(e?: FormEvent) {
    e?.preventDefault();
    setError(null);
    setMessage(null);
    const parsed = SearchSchema.safeParse({ location, start, end, category: category || undefined });
    if (!parsed.success) return setError(firstIssue(parsed.error));
    setBusy(true);
    const { data, error } = await supabase.rpc("search_offers", {
      p_location: parsed.data.location,
      p_start: parsed.data.start,
      p_end: parsed.data.end,
      p_category: parsed.data.category ?? null,
    });
    setBusy(false);
    if (error) return setError(dbMessage(error));
    setOffers(data as Offer[]);
  }

  async function book(o: Offer) {
    setError(null);
    setMessage(null);
    if (!session) {
      window.location.hash = "/login";
      return;
    }
    // Only car id and dates are sent; the server computes the price itself.
    const { error } = await supabase.rpc("book_car", { p_car_id: o.car_id, p_start: start, p_end: end });
    if (error) return setError(dbMessage(error));
    setMessage(`Booked: ${o.model} from ${o.provider_name}, ${date(start)} – ${date(end)}.`);
    await search();
  }

  const cheapest = offers?.[0]?.total_price_cents;

  return (
    <>
      <section className="card">
        <h1>Compare rental cars</h1>
        <form className="search" onSubmit={search} noValidate>
          <label>
            Location
            <select value={location} onChange={(e) => setLocation(e.target.value)}>
              {LOCATIONS.map((l) => <option key={l}>{l}</option>)}
            </select>
          </label>
          <label>
            Pick-up
            <input type="date" value={start} min={today} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label>
            Return
            <input type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} />
          </label>
          <label>
            Category
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">all</option>
              {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
            </select>
          </label>
          <button disabled={busy}>Search</button>
        </form>
        {error && <p className="error" role="alert">{error}</p>}
        {message && <p className="success" role="status">{message}</p>}
      </section>

      {offers && (
        <section className="card">
          <h2>{offers.length} offers in {location}</h2>
          {offers.length === 0 && <p>No cars available for these dates.</p>}
          <table className="offers">
            <thead>
              <tr>
                <th>Car</th><th>Provider</th><th>Details</th><th>Per day</th><th>Fee</th><th>Total</th><th></th>
              </tr>
            </thead>
            <tbody>
              {offers.map((o) => (
                <tr key={o.car_id} className={o.total_price_cents === cheapest ? "best" : ""}>
                  <td><strong>{o.model}</strong><br /><small>{o.category}</small></td>
                  <td>{o.provider_name}<br /><small>★ {Number(o.provider_rating).toFixed(1)}</small></td>
                  <td><small>{o.seats} seats · {o.transmission} · {o.fuel}</small></td>
                  <td>{money(o.daily_price_cents)}</td>
                  <td>{money(o.service_fee_cents)}</td>
                  <td><strong>{money(o.total_price_cents)}</strong><br /><small>{o.days} days</small></td>
                  <td><button onClick={() => book(o)}>{session ? "Book" : "Sign in to book"}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  );
}
