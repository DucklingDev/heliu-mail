import fs from "node:fs";
import path from "node:path";

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const index = trimmed.indexOf("=");
    if (index < 1) continue;
    const key = trimmed.slice(0, index).trim();
    let value = trimmed.slice(index + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    process.env[key] ??= value;
  }
}

const root = process.cwd();
loadEnvFile(path.join(root, ".env.local"));
loadEnvFile(path.join(root, "services", "api", ".env"));

export const config = {
  env: process.env.NODE_ENV ?? "development",
  host: process.env.API_HOST ?? "127.0.0.1",
  port: Number(process.env.API_PORT ?? 8787),
  webOrigin: process.env.WEB_ORIGIN ?? "http://127.0.0.1:5173",
  publicApiUrl: process.env.PUBLIC_API_URL ?? "http://127.0.0.1:8787",
  databasePath: process.env.DATABASE_PATH ?? path.join(root, "services", "api", "data", "heliu.db"),
  tokenEncryptionKey: process.env.TOKEN_ENCRYPTION_KEY ?? "development-only-key-change-me",
  authMode: process.env.AUTH_MODE ?? "demo",
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID ?? "",
    clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
    redirectUri: process.env.GOOGLE_REDIRECT_URI ?? "http://127.0.0.1:8787/api/v1/oauth/google/callback",
  },
  microsoft: {
    clientId: process.env.MICROSOFT_CLIENT_ID ?? "",
    clientSecret: process.env.MICROSOFT_CLIENT_SECRET ?? "",
    tenant: process.env.MICROSOFT_TENANT ?? "common",
    redirectUri: process.env.MICROSOFT_REDIRECT_URI ?? "http://127.0.0.1:8787/api/v1/oauth/microsoft/callback",
  },
};

export function providerConfigured(provider) {
  if (provider === "gmail") return Boolean(config.google.clientId && config.google.clientSecret);
  if (provider === "microsoft") return Boolean(config.microsoft.clientId && config.microsoft.clientSecret);
  if (provider === "qq") return true;
  return false;
}
