import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./lib/supabase";
import { SearchPage } from "./pages/Search";
import { LoginPage } from "./pages/Login";
import { AccountPage } from "./pages/Account";
import { BookingsPage } from "./pages/Bookings";
import { AdminPage } from "./pages/Admin";

// Minimal hash router: no extra dependency. Unknown routes fall back to search.
const ROUTES = ["search", "login", "account", "bookings", "admin"] as const;
type Route = (typeof ROUTES)[number];

function currentRoute(): Route {
  const r = window.location.hash.replace(/^#\/?/, "");
  return (ROUTES as readonly string[]).includes(r) ? (r as Route) : "search";
}

export function navigate(r: Route) {
  window.location.hash = "/" + r;
}

export function App() {
  const [route, setRoute] = useState<Route>(currentRoute());
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const onHash = () => setRoute(currentRoute());
    window.addEventListener("hashchange", onHash);
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setReady(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => {
      window.removeEventListener("hashchange", onHash);
      sub.subscription.unsubscribe();
    };
  }, []);

  // Display only: the server checks the role from app_metadata on every request.
  const isAdmin = session?.user.app_metadata?.role === "admin";

  async function signOut() {
    await supabase.auth.signOut();
    navigate("search");
  }

  if (!ready) return null;

  return (
    <>
      <header className="topbar">
        <a className="brand" href="#/search">
          DefinitelyMietwagen<span>AndNotAUebungsproject.com</span>
        </a>
        <nav>
          <a href="#/search" className={route === "search" ? "active" : ""}>Search</a>
          {session && <a href="#/bookings" className={route === "bookings" ? "active" : ""}>My bookings</a>}
          {session && <a href="#/account" className={route === "account" ? "active" : ""}>Account</a>}
          {isAdmin && <a href="#/admin" className={route === "admin" ? "active" : ""}>Admin</a>}
          {session ? (
            <button className="link" onClick={signOut}>Sign out</button>
          ) : (
            <a href="#/login" className={route === "login" ? "active" : ""}>Sign in</a>
          )}
        </nav>
      </header>
      <main>
        {route === "search" && <SearchPage session={session} />}
        {route === "login" && <LoginPage session={session} />}
        {route === "account" && (session ? <AccountPage session={session} /> : <LoginPage session={null} />)}
        {route === "bookings" && (session ? <BookingsPage /> : <LoginPage session={null} />)}
        {route === "admin" && (session && isAdmin ? <AdminPage /> : <p className="notice">Not available.</p>)}
      </main>
      <footer>
        Mock project for a cloud security course. Not a real rental company, no real bookings.
      </footer>
    </>
  );
}
