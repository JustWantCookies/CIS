import { useCallback, useEffect, useState, type FormEvent } from "react";
import { supabase } from "../lib/supabase";
import { CodeSchema } from "../lib/validation";

// TOTP multi-factor authentication: enrolment and step-up to aal2.
// Admin writes need aal2; the database checks the aal claim in RLS.

type State = { level: string | null; factorId: string | null };

export function useMfa() {
  const [state, setState] = useState<State>({ level: null, factorId: null });
  const refresh = useCallback(async () => {
    const [{ data: aal }, { data: factors }] = await Promise.all([
      supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
      supabase.auth.mfa.listFactors(),
    ]);
    setState({ level: aal?.currentLevel ?? null, factorId: factors?.totp[0]?.id ?? null });
  }, []);
  useEffect(() => {
    refresh();
  }, [refresh]);
  return { ...state, refresh };
}

export function MfaEnroll({ onDone }: { onDone: () => void }) {
  const [qr, setQr] = useState<string | null>(null);
  const [factorId, setFactorId] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setError(null);
    // Remove half-finished enrolments first, then start a new one.
    const { data: list } = await supabase.auth.mfa.listFactors();
    for (const f of list?.all ?? []) {
      if (f.status === "unverified") await supabase.auth.mfa.unenroll({ factorId: f.id });
    }
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: "Authenticator app" });
    if (error || !data) return setError("Could not start MFA setup.");
    setFactorId(data.id);
    setQr(data.totp.qr_code);
  }

  async function verify(e: FormEvent) {
    e.preventDefault();
    if (!CodeSchema.safeParse(code).success) return setError("The code has 6 digits.");
    if (!factorId) return;
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
    if (error) return setError("Wrong code, please try again.");
    onDone();
  }

  if (!qr) return <button onClick={start}>Set up authenticator app</button>;
  return (
    <form onSubmit={verify} className="inline">
      <img src={qr} alt="QR code for your authenticator app" width={180} height={180} />
      <label>
        6-digit code from the app
        <input inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button>Confirm</button>
    </form>
  );
}

export function MfaStepUp({ factorId, onDone }: { factorId: string; onDone: () => void }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function verify(e: FormEvent) {
    e.preventDefault();
    if (!CodeSchema.safeParse(code).success) return setError("The code has 6 digits.");
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
    if (error) return setError("Wrong code, please try again.");
    onDone();
  }

  return (
    <form onSubmit={verify} className="inline">
      <label>
        Authenticator code
        <input inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button>Verify</button>
    </form>
  );
}
