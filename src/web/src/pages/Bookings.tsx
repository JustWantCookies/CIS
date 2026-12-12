import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { dbMessage } from "../lib/errors";
import { date, isoDate, money } from "../lib/format";

type Booking = {
  id: string;
  model: string;
  provider_name: string;
  location: string;
  pickup: string;
  return_date: string;
  total_price_cents: number;
  status: string;
};

export function BookingsPage() {
  const [rows, setRows] = useState<Booking[]>([]);
  const [error, setError] = useState<string | null>(null);
  const today = isoDate(new Date());

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc("my_bookings");
    if (error) return setError(dbMessage(error));
    setRows(data as Booking[]);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function cancel(id: string) {
    if (!window.confirm("Cancel this booking?")) return;
    const { error } = await supabase.rpc("cancel_booking", { p_booking_id: id });
    if (error) return setError(dbMessage(error));
    await load();
  }

  return (
    <section className="card">
      <h1>My bookings</h1>
      <p className="hint">You can rent at most two cars at the same time.</p>
      {error && <p className="error" role="alert">{error}</p>}
      {rows.length === 0 ? (
        <p>No bookings yet.</p>
      ) : (
        <table>
          <thead>
            <tr><th>Car</th><th>Provider</th><th>Location</th><th>Period</th><th>Total</th><th>Status</th><th></th></tr>
          </thead>
          <tbody>
            {rows.map((b) => (
              <tr key={b.id} className={b.status === "cancelled" ? "muted" : ""}>
                <td>{b.model}</td>
                <td>{b.provider_name}</td>
                <td>{b.location}</td>
                <td>{date(b.pickup)} – {date(b.return_date)}</td>
                <td>{money(b.total_price_cents)}</td>
                <td>{b.status}</td>
                <td>
                  {b.status === "confirmed" && b.pickup > today && (
                    <button className="secondary" onClick={() => cancel(b.id)}>Cancel</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
