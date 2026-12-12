import { useCallback, useEffect, useState, type FormEvent } from "react";
import { FunctionsHttpError, type Session } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";
import { COUNTRIES, CodeSchema, PhoneSchema, firstIssue } from "../lib/validation";
import { dbMessage, functionMessage } from "../lib/errors";
import { MfaEnroll, useMfa } from "../components/Mfa";
import { navigate } from "../App";

type Profile = {
  display_name: string;
  phone: string | null;
  phone_verified: boolean;
  email_verified: boolean;
};
type InboxMessage = { id: number; channel: string; recipient: string; body: string; created_at: string };
type Channel = "email" | "phone";

const VERIFY_TEXT: Record<string, string> = {
  verified: "Verified.",
  invalid: "Wrong code, please try again.",
  expired: "The code has expired. Please request a new one.",
  locked: "Too many wrong attempts. Please request a new code.",
  unavailable: "This phone number cannot be used.",
};

export function AccountPage({ session }: { session: Session }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [inbox, setInbox] = useState<InboxMessage[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const mfa = useMfa();

  const load = useCallback(async () => {
    const [{ data: p, error: pe }, { data: m }] = await Promise.all([
      supabase.from("profiles").select("display_name, phone, phone_verified, email_verified").single(),
      supabase.from("mock_inbox").select("id, channel, recipient, body, created_at").order("created_at", { ascending: false }).limit(10),
    ]);
    if (pe) return setError(dbMessage(pe));
    setProfile(p as Profile);
    setInbox((m ?? []) as InboxMessage[]);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (!profile) return error ? <p className="error">{error}</p> : null;

  return (
    <>
      <section className="card">
        <h1>Account</h1>
        <p>
          Signed in as <strong>{profile.display_name}</strong> ({session.user.email})
        </p>
        {error && <p className="error" role="alert">{error}</p>}
        {info && <p className="success" role="status">{info}</p>}
        <ul className="checklist">
          <li className={profile.email_verified ? "ok" : ""}>Email {profile.email_verified ? "verified" : "not verified"}</li>
          <li className={profile.phone_verified ? "ok" : ""}>
            Phone {profile.phone_verified ? `${profile.phone} verified` : "not verified"}
          </li>
          <li className={mfa.factorId ? "ok" : ""}>Two-factor authentication {mfa.factorId ? "on" : "off"}</li>
        </ul>
        {!(profile.email_verified && profile.phone_verified) && (
          <p className="hint">You need a verified email and phone number before you can book.</p>
        )}
      </section>

      <Verify channel="email" verified={profile.email_verified} onChange={load} setInfo={setInfo} />
      <Verify channel="phone" verified={profile.phone_verified} onChange={load} setInfo={setInfo} />

      <section className="card">
        <h2>Mock inbox</h2>
        <p className="hint">
          This PoC sends no real SMS or emails. Messages that would have been sent to you appear here, visible only to
          your account.
        </p>
        <button className="secondary" onClick={load}>Refresh</button>
        {inbox.length === 0 ? (
          <p>No messages.</p>
        ) : (
          <ul className="inbox">
            {inbox.map((m) => (
              <li key={m.id}>
                <small>{new Date(m.created_at).toLocaleString("de-AT")} · {m.channel} to {m.recipient}</small>
                <div>{m.body}</div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        <h2>Two-factor authentication</h2>
        {mfa.factorId ? (
          <p>An authenticator app is set up{mfa.level === "aal2" ? " and this session is verified" : ""}.</p>
        ) : (
          <MfaEnroll onDone={() => { mfa.refresh(); setInfo("Two-factor authentication is on."); }} />
        )}
      </section>

      <DeleteAccount />
    </>
  );
}

function Verify(props: { channel: Channel; verified: boolean; onChange: () => void; setInfo: (s: string) => void }) {
  const { channel, verified } = props;
  const [phone, setPhone] = useState("");
  const [country, setCountry] = useState<(typeof COUNTRIES)[number]>("AT");
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function send(e: FormEvent) {
    e.preventDefault();
    setError(null);
    let body: Record<string, string> = { channel };
    if (channel === "phone") {
      const parsed = PhoneSchema.safeParse({ phone, country });
      if (!parsed.success) return setError(firstIssue(parsed.error));
      body = { channel, phone: parsed.data.phone, country: parsed.data.country };
    }
    setBusy(true);
    const { data, error } = await supabase.functions.invoke("send-code", { body });
    setBusy(false);
    if (error) return setError(await functionMessage(error));
    setSentTo(data.recipient);
    props.onChange();
  }

  async function verify(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!CodeSchema.safeParse(code).success) return setError("The code has 6 digits.");
    setBusy(true);
    const { data, error } = await supabase.rpc("verify_code", { p_channel: channel, p_code: code });
    setBusy(false);
    if (error) return setError(dbMessage(error));
    if (data !== "verified") return setError(VERIFY_TEXT[data as string] ?? "Verification failed.");
    setSentTo(null);
    setCode("");
    props.setInfo(channel === "email" ? "Email verified." : "Phone number verified.");
    props.onChange();
  }

  const title = channel === "email" ? "Email address" : "Phone number";
  if (verified && channel === "email") return null;

  return (
    <section className="card">
      <h2>{verified ? "Change phone number" : `Verify ${title.toLowerCase()}`}</h2>
      <form onSubmit={send} className="inline" noValidate>
        {channel === "phone" && (
          <>
            <label>
              Country
              <select value={country} onChange={(e) => setCountry(e.target.value as typeof country)}>
                {COUNTRIES.map((c) => <option key={c}>{c}</option>)}
              </select>
            </label>
            <label>
              Phone
              <input value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={32} placeholder="0664 1234567" autoComplete="tel" />
            </label>
          </>
        )}
        <button disabled={busy}>Send code</button>
      </form>
      {sentTo && (
        <form onSubmit={verify} className="inline" noValidate>
          <label>
            Code sent to {sentTo} (see mock inbox)
            <input inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} />
          </label>
          <button disabled={busy}>Verify</button>
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

function DeleteAccount() {
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [needsReauth, setNeedsReauth] = useState(false);

  async function remove(e: FormEvent) {
    e.preventDefault();
    setNeedsReauth(false);
    if (confirm !== "DELETE MY ACCOUNT") return setError('Type "DELETE MY ACCOUNT" to confirm.');
    const { error } = await supabase.functions.invoke("delete-account", { body: { confirm } });
    if (error) {
      // The server requires a sign-in from the last 10 minutes (re-authentication).
      setNeedsReauth(error instanceof FunctionsHttpError && error.context.status === 401);
      return setError(await functionMessage(error));
    }
    await supabase.auth.signOut();
    navigate("search");
  }

  async function signInAgain() {
    await supabase.auth.signOut();
    navigate("login");
  }

  return (
    <section className="card danger">
      <h2>Delete account</h2>
      <p className="hint">
        Removes your login, name and phone number. Bookings that have not started are cancelled; past bookings stay
        for accounting, without any link to you. For your security you need to have signed in within the last 10
        minutes.
      </p>
      <form onSubmit={remove} className="inline" noValidate>
        <label>
          Type DELETE MY ACCOUNT
          <input value={confirm} onChange={(e) => setConfirm(e.target.value)} maxLength={20} />
        </label>
        <button className="danger">Delete</button>
      </form>
      {error && <p className="error" role="alert">{error}</p>}
      {needsReauth && <button className="secondary" onClick={signInAgain}>Sign in again</button>}
    </section>
  );
}
