// Account records are intentionally stored as PBKDF2 hashes, never plaintext passwords.
// To add staff, generate a new salt/hash with: npm run user:hash -- <username> <password> <role>
const PRODUCTION_USERS = [
  {
    username: "jackiy",
    role: "owner",
    active: true,
    algorithm: "PBKDF2-SHA256",
    iterations: 100000,
    salt: "iKbOAhbfN5tpcCM10QDN9Q==",
    passwordHash: "nnsiL7jBWQF4OGBi/c8raT6SZtj0yOLpSGPmPjGpPiE="
  },
  {
    username: "ilham",
    role: "staff",
    active: true,
    algorithm: "PBKDF2-SHA256",
    iterations: 100000,
    salt: "6OtnaVNlAWKekUtzgd5mjw==",
    passwordHash: "6mJOuO+rwSt9tkXpIBYN96bXL320lZweUAvnbUcGJPQ="
  },
  {
    username: "ryyn",
    role: "staff",
    active: true,
    algorithm: "PBKDF2-SHA256",
    iterations: 100000,
    salt: "UuS1+NOnvbrR9mCHm5eW2A==",
    passwordHash: "MTBrcYYy7YspHVCmZyGINdiyUEW1C4rB489uf+i7PXo="
  }
];

// Separate disposable staging identity. It cannot authenticate in production.
const STAGING_USERS = [
  {
    username: "staging-owner",
    role: "owner",
    active: true,
    algorithm: "PBKDF2-SHA256",
    iterations: 100000,
    salt: "YrVRFlfb/WFtDxC63vMOSQ==",
    passwordHash: "RlKay+5m+O/IOxAsJkWz4cj1cpf8iFP6AX0JxDXwp98="
  }
];

export async function verifyUserPassword(username, password, env = {}) {
  if (typeof username !== "string" || typeof password !== "string") return null;
  const normalized = username.trim().toLowerCase();
  const users = env.APP_ENV === "staging" ? STAGING_USERS : PRODUCTION_USERS;
  const user = users.find(u => u.active && u.username.toLowerCase() === normalized);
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
