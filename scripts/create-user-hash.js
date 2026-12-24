import { randomBytes, pbkdf2Sync } from "node:crypto";
const [username, password, role = "staff"] = process.argv.slice(2);
if (!username || !password || !["owner", "admin", "staff"].includes(role)) {
  console.error("Usage: npm run user:hash -- <username> <password> [owner|admin|staff]");
  process.exit(1);
}
if (password.length < 12) {
  console.error("Gunakan password minimal 12 karakter.");
  process.exit(1);
}
const salt = randomBytes(16);
const hash = pbkdf2Sync(password, salt, 310000, 32, "sha256");
console.log(JSON.stringify({
  username: username.trim().toLowerCase(), role, active: true,
  algorithm: "PBKDF2-SHA256", iterations: 310000,
  salt: salt.toString("base64"), passwordHash: hash.toString("base64")
}, null, 2));
