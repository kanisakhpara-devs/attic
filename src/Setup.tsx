import { useState } from "react";
import { Pane } from "./Loft";
import { attic } from "./attic";
import { checkPassword, setPassword } from "./lock";
import { phone } from "./native";

function useSubmit(f: (d: FormData) => Promise<void>) {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  return { busy, error, onSubmit: async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault(); setBusy(true); setError("");
    try { await f(new FormData(e.currentTarget)); } catch (x) { setError(x instanceof Error ? x.message : String(x)); }
    setBusy(false);
  } };
}

export function Connect({ done }: { done: () => void }) {
  const s = useSubmit(async (d) => {
    const pw = String(d.get("password"));
    if (pw.length < 4) throw new Error("Use at least 4 characters for the password.");
    if (pw !== d.get("again")) throw new Error("The two passwords don't match.");
    await attic.connect(String(d.get("repo")), String(d.get("token")));
    await setPassword(pw); done();
  });
  return (
    <main className="gate"><form onSubmit={s.onSubmit}>
      <Pane hour={new Date().getHours()} /><h1>Attic</h1>
      <p>Connect the private GitHub repo that will hold your notes.</p>
      <label>Repo<input name="repo" required autoCapitalize="none" spellCheck={false} placeholder="username/attic-data" defaultValue={attic.repo?.name} /></label>
      <label>Access token<input name="token" type="password" required autoComplete="off" /><small>A fine-grained token for this one repo, with Contents set to read and write. {phone ? "Make a separate one for this phone." : "It stays in Windows Credential Manager."}</small></label>
      <label>App password<input name="password" type="password" required autoComplete="new-password" /><small>Locks this window. It does not encrypt the files.</small></label>
      <label>Password again<input name="again" type="password" required autoComplete="new-password" /></label>
      {s.error && <p role="alert" className="bad">{s.error}</p>}
      <button className="primary" disabled={s.busy}>{s.busy ? "Connecting" : "Connect"}</button>
    </form></main>
  );
}

export function Unlock({ done }: { done: () => void }) {
  const [forgot, setForgot] = useState(false);
  const s = useSubmit(async (d) => {
    if (!(await checkPassword(String(d.get("password"))))) throw new Error("That's not the password.");
    done();
  });
  return (
    <main className="gate"><form onSubmit={s.onSubmit}>
      <Pane hour={new Date().getHours()} /><h1>Attic</h1>
      <label>Password<input name="password" type="password" required autoFocus autoComplete="current-password" /></label>
      {s.error && <p role="alert" className="bad">{s.error}</p>}
      <button className="primary" disabled={s.busy}>Unlock</button>
      {forgot ? <><p>Signing out removes the password and token from this device. Your notes stay. You'll need a GitHub token to get back in.</p><button type="button" onClick={() => void attic.signOut()}>Sign out</button></>
        : <button type="button" className="quiet" onClick={() => setForgot(true)}>Forgot it?</button>}
    </form></main>
  );
}
