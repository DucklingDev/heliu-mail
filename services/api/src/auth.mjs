import crypto from "node:crypto";

const passwordKeyLength = 64;
const sessionTokenBytes = 32;

export function normalizeEmail(value) {
  return String(value ?? "").trim().toLowerCase();
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(String(password), salt, passwordKeyLength, {
    N: 32768,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  });
  return `scrypt$32768$8$1$${salt.toString("base64url")}$${derived.toString("base64url")}`;
}

export function verifyPassword(password, encoded) {
  try {
    const [algorithm, nText, rText, pText, saltText, digestText] = String(encoded).split("$");
    if (algorithm !== "scrypt" || !saltText || !digestText) return false;
    const expected = Buffer.from(digestText, "base64url");
    const actual = crypto.scryptSync(String(password), Buffer.from(saltText, "base64url"), expected.length, {
      N: Number(nText),
      r: Number(rText),
      p: Number(pText),
      maxmem: 64 * 1024 * 1024,
    });
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

export function createSessionToken() {
  return crypto.randomBytes(sessionTokenBytes).toString("base64url");
}

export function hashSessionToken(token) {
  return crypto.createHash("sha256").update(String(token)).digest("base64url");
}
