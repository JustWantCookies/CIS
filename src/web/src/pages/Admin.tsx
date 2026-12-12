import { useCallback, useEffect, useState, type FormEvent } from "react";
import { supabase } from "../lib/supabase";
import { CATEGORIES, CarSchema, LOCATIONS, firstIssue } from "../lib/validation";
import { dbMessage } from "../lib/errors";
import { date, money } from "../lib/format";
import { MfaEnroll, MfaStepUp, useMfa } from "../components/Mfa";

// Admin area. The UI only shows it for app_metadata.role = 'admin'; the real
// checks are in the database: RLS policies and admin_list_bookings() require
// role admin AND an MFA-verified session (aal2).

type Provider = { id: string; name: string; active: boolean };
type Car = {
  id: string; provider_id: string; model: string; category: string; location: string;
  daily_price_cents: number; active: boolean;
};
type AdminBooking = {
  id: string; customer: string; model: string; provider_name: string; location: string;
  pickup: string; return_date: string; total_price_cents: number; status: string;
};

export function AdminPage() {
  const mfa = useMfa();

  if (mfa.level === null) return null;
  if (!mfa.factorId) {
    return (
      <section className="card narrow">
        <h1>Admin</h1>
        <p>Admins must use two-factor authentication. Set up an authenticator app first.</p>
        <MfaEnroll onDone={mfa.refresh} />
      </section>
    );
  }
  if (mfa.level !== "aal2") {
    return (
      <section className="card narrow">
        <h1>Admin</h1>
        <p>Please confirm with your authenticator app.</p>
        <MfaStepUp factorId={mfa.factorId} onDone={mfa.refresh} />
      </section>
    );
  }
  return <AdminArea />;
}

function AdminArea() {
  const [providers, setProviders] = useState<Provider[]>([]);
  const [cars, setCars] = useState<Car[]>([]);
  const [bookings, setBookings] = useState<AdminBooking[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [p, c, b] = await Promise.all([
      supabase.from("providers").select("id, name, active").order("name"),
      supabase.from("cars").select("id, provider_id, model, category, location, daily_price_cents, active").order("location").order("model"),
      supabase.rpc("admin_list_bookings"),
    ]);
    const err = p.error ?? c.error ?? b.error;
    if (err) setError(dbMessage(err));
    setProviders((p.data ?? []) as Provider[]);
    setCars((c.data ?? []) as Car[]);
    setBookings((b.data ?? []) as AdminBooking[]);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function toggleCar(car: Car) {
    const { error } = await supabase.from("cars").update({ active: !car.active }).eq("id", car.id);
    if (error) return setError(dbMessage(error));
    load();
  }

  const providerName = (id: string) => providers.find((p) => p.id === id)?.name ?? "?";

  return (
    <>
      {error && <p className="error" role="alert">{error}</p>}
      <AddCar providers={providers} onAdded={load} />

      <section className="card">
        <h2>All bookings ({bookings.length})</h2>
        <table>
          <thead>
            <tr><th>Customer</th><th>Car</th><th>Provider</th><th>Location</th><th>Period</th><th>Total</th><th>Status</th></tr>
          </thead>
          <tbody>
            {bookings.map((b) => (
              <tr key={b.id} className={b.status === "cancelled" ? "muted" : ""}>
                <td>{b.customer}</td><td>{b.model}</td><td>{b.provider_name}</td><td>{b.location}</td>
                <td>{date(b.pickup)} – {date(b.return_date)}</td><td>{money(b.total_price_cents)}</td><td>{b.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="card">
        <h2>Inventory ({cars.length} cars)</h2>
        <table>
          <thead>
            <tr><th>Model</th><th>Provider</th><th>Category</th><th>Location</th><th>Per day</th><th>Status</th><th></th></tr>
          </thead>
          <tbody>
            {cars.map((c) => (
              <tr key={c.id} className={c.active ? "" : "muted"}>
                <td>{c.model}</td><td>{providerName(c.provider_id)}</td><td>{c.category}</td><td>{c.location}</td>
                <td>{money(c.daily_price_cents)}</td><td>{c.active ? "active" : "inactive"}</td>
                <td><button className="secondary" onClick={() => toggleCar(c)}>{c.active ? "Deactivate" : "Activate"}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}

function AddCar({ providers, onAdded }: { providers: Provider[]; onAdded: () => void }) {
  const [form, setForm] = useState({
    provider_id: "", model: "", category: "compact", location: "Wien", seats: "5",
    transmission: "manual", fuel: "petrol", daily_price_eur: "45",
  });
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const parsed = CarSchema.safeParse({
      ...form,
      daily_price_cents: Math.round(Number(form.daily_price_eur) * 100),
    });
    if (!parsed.success) return setError(firstIssue(parsed.error));
    const { error } = await supabase.from("cars").insert(parsed.data);
    if (error) return setError(dbMessage(error));
    setForm({ ...form, model: "" });
    onAdded();
  }

  return (
    <section className="card">
      <h2>Add car</h2>
      <form onSubmit={submit} className="grid" noValidate>
        <label>Provider
          <select value={form.provider_id} onChange={set("provider_id")}>
            <option value="">choose…</option>
            {providers.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label>Model<input value={form.model} onChange={set("model")} maxLength={80} /></label>
        <label>Category
          <select value={form.category} onChange={set("category")}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
        </label>
        <label>Location
          <select value={form.location} onChange={set("location")}>{LOCATIONS.map((l) => <option key={l}>{l}</option>)}</select>
        </label>
        <label>Seats<input type="number" min={2} max={9} value={form.seats} onChange={set("seats")} /></label>
        <label>Transmission
          <select value={form.transmission} onChange={set("transmission")}><option>manual</option><option>automatic</option></select>
        </label>
        <label>Fuel
          <select value={form.fuel} onChange={set("fuel")}>
            <option>petrol</option><option>diesel</option><option>hybrid</option><option>electric</option>
          </select>
        </label>
        <label>Price per day (€)<input type="number" min={10} max={1000} step="0.01" value={form.daily_price_eur} onChange={set("daily_price_eur")} /></label>
        <button>Add car</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}
