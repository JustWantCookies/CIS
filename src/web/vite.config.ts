import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

// Security headers. The same policy is used by the dev server and written to
// dist/_headers, which Cloudflare Pages applies in production. The Supabase URL
// comes from the environment, so no project URL is committed to the repo.
function securityHeaders(supabaseUrl: string, dev: boolean): Record<string, string> {
  const supabase = new URL(supabaseUrl).origin;
  const turnstile = "https://challenges.cloudflare.com";
  const csp = [
    "default-src 'self'",
    // dev only: Vite injects an inline hot-reload preamble. Production builds have no inline scripts.
    `script-src 'self' ${turnstile}${dev ? " 'unsafe-inline'" : ""}`,
    `frame-src ${turnstile}`,
    // dev: Vite's hot reload websocket
    `connect-src 'self' ${supabase}${dev ? " ws://127.0.0.1:5173" : ""}`,
    "img-src 'self' data:",
    // dev only: Vite injects CSS as <style> tags. Production loads a CSS file.
    `style-src 'self'${dev ? " 'unsafe-inline'" : ""}`,
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(dev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
  return {
    "Content-Security-Policy": csp,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    ...(dev ? {} : { "Strict-Transport-Security": "max-age=31536000; includeSubDomains" }),
  };
}

function cloudflareHeadersFile(supabaseUrl: string): Plugin {
  return {
    name: "cloudflare-pages-headers",
    apply: "build",
    closeBundle() {
      const lines = Object.entries(securityHeaders(supabaseUrl, false)).map(([k, v]) => `  ${k}: ${v}`);
      writeFileSync(resolve(import.meta.dirname, "dist/_headers"), `/*\n${lines.join("\n")}\n`);
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  const supabaseUrl = env.VITE_SUPABASE_URL;
  if (!supabaseUrl) throw new Error("VITE_SUPABASE_URL missing: copy .env.example to .env.local");
  return {
    plugins: [react(), cloudflareHeadersFile(supabaseUrl)],
    server: { headers: securityHeaders(supabaseUrl, true) },
    preview: { headers: securityHeaders(supabaseUrl, false) },
    build: { sourcemap: false },
  };
});
