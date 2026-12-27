const encoder = new TextEncoder();

function hexToBytes(hex) {
  if (!hex || !/^[0-9a-f]+$/i.test(hex) || hex.length % 2) return new Uint8Array();
  return new Uint8Array(hex.match(/.{1,2}/g).map(x => parseInt(x, 16)));
}

export async function verifyDiscordRequest(request, rawBody, publicKey) {
  const signature = request.headers.get("X-Signature-Ed25519");
  const timestamp = request.headers.get("X-Signature-Timestamp");
  if (!signature || !timestamp || !publicKey || !/^\d{10,}$/.test(timestamp)) return false;
  const signedAt = Number(timestamp);
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(signedAt) || Math.abs(now - signedAt) > 300) return false;
  try {
    const keyBytes = hexToBytes(publicKey);
    const signatureBytes = hexToBytes(signature);
    if (keyBytes.length !== 32 || signatureBytes.length !== 64) return false;
    const key = await crypto.subtle.importKey("raw", keyBytes, { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify("Ed25519", key, signatureBytes, encoder.encode(timestamp + rawBody));
  } catch { return false; }
}

export async function signSession(payload, secret) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return btoa(String.fromCharCode(...new Uint8Array(signature))).replaceAll("+","-").replaceAll("/","_").replaceAll("=","");
}

export async function verifySessionCookie(cookie, secret) {
  if (!cookie || !secret) return null;
  const [payload, signature] = cookie.split(".");
  if (!payload || !signature) return null;
  const expected = await signSession(payload, secret);
  if (signature.length !== expected.length) return null;
  let diff = 0;
  for (let i = 0; i < signature.length; i++) diff |= signature.charCodeAt(i) ^ expected.charCodeAt(i);
  if (diff !== 0) return null;
  try {
    const binary = atob(payload.replaceAll("-","+").replaceAll("_","/"));
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    const decoded = JSON.parse(new TextDecoder().decode(bytes));
    if (decoded.exp < Math.floor(Date.now() / 1000)) return null;
    return decoded;
  } catch { return null; }
}
