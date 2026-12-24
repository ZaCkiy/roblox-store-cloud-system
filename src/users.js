// Account records are intentionally stored as PBKDF2 hashes, never plaintext passwords.
// To add staff, generate a new salt/hash with: npm run user:hash -- <username> <password> <role>
export const USERS = [
  {
    username: "jackiy",
    role: "owner",
    active: true,
    algorithm: "PBKDF2-SHA256",
    iterations: 310000,
    salt: "diFl3VZiGCrpyhrVKWqQlA==",
    passwordHash: "u028tbikGoImjIPtwEYom9bnZMGsJOEgz+dcyDdRh+s="
  }
];

export async function verifyUserPassword(username, password) {
  if (typeof username !== "string" || typeof password !== "string") return null;
  const normalized = username.trim().toLowerCase();
  const user = USERS.find(u => u.active && u.username.toLowerCase() === normalized);
  if (!user || user.algorithm !== "PBKDF2-SHA256") return null;

  let stage = "import-key";
  try {
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(password),
      { name: "PBKDF2" },
      false,
      ["deriveBits"]
    );
    stage = "derive-bits";
    const bits = await crypto.subtle.deriveBits({
      name: "PBKDF2",
      salt: Uint8Array.from(atob(user.salt), c => c.charCodeAt(0)),
      iterations: user.iterations,
      hash: "SHA-256"
    }, key, 256);
    stage = "compare-hash";
    const actual = btoa(String.fromCharCode(...new Uint8Array(bits)));
    if (actual.length !== user.passwordHash.length) return null;
    let diff = 0;
    for (let i = 0; i < actual.length; i++) diff |= actual.charCodeAt(i) ^ user.passwordHash.charCodeAt(i);
    return diff === 0 ? { username: user.username, role: user.role } : null;
  } catch (error) {
    console.error("Password verification failed at stage:", stage, "error:", error?.name, error?.message);
    throw error;
  }
}
