import { useState, type FormEvent } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";
import { SignInSchema, SignUpSchema, firstIssue } from "../lib/validation";
import { Turnstile } from "../components/Turnstile";
import { navigate } from "../App";

export function LoginPage({ session }: { session: Session | null }) {
  const [mode, setMode] = useState<"in" | "up">("in");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (session) {
    return <p className="notice">You are signed in as {session.user.email}.</p>;
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const parsed =
      mode === "up"
        ? SignUpSchema.safeParse({ displayName, email, password })
        : SignInSchema.safeParse({ email, password });
    if (!parsed.success) return setError(firstIssue(parsed.error));
    if (!token) return setError("Please complete the bot check.");

    setBusy(true);
    const options = { captchaToken: token };
    const { error } =
      mode === "up"
        ? await supabase.auth.signUp({ email, password, options: { ...options, data: { display_name: displayName.trim() } } })
        : await supabase.auth.signInWithPassword({ email, password, options });
    setBusy(false);
    // Turnstile tokens are single use.
    setToken(null);
    setResetKey((k) => k + 1);

    if (error) {
      // Same message for unknown email and wrong password (no account enumeration).
      setError(
        mode === "in"
          ? "Email or password is wrong."
          : error.code === "weak_password"
            ? "Password is too weak."
            : "Sign-up failed. Please check your input or try again later.",
      );
      return;
    }
    navigate(mode === "up" ? "account" : "search");
  }

  return (
    <section className="card narrow">
      <h1>{mode === "in" ? "Sign in" : "Create account"}</h1>
      <form onSubmit={submit} noValidate>
        {mode === "up" && (
          <label>
            Name
            <input value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={60} autoComplete="name" />
          </label>
        )}
        <label>
          Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} autoComplete="email" />
        </label>
        <label>
          Password
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            maxLength={72}
            autoComplete={mode === "up" ? "new-password" : "current-password"}
          />
        </label>
        {mode === "up" && <p className="hint">At least 12 characters with upper- and lowercase letters and a digit.</p>}
        <Turnstile onToken={setToken} resetKey={resetKey} />
        {error && <p className="error" role="alert">{error}</p>}
        <button disabled={busy}>{mode === "in" ? "Sign in" : "Create account"}</button>
      </form>
      <button className="link" onClick={() => { setMode(mode === "in" ? "up" : "in"); setError(null); }}>
        {mode === "in" ? "No account yet? Create one" : "Already registered? Sign in"}
      </button>
    </section>
  );
}
