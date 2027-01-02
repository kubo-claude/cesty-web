// Šifrování dat cest. Jedna implementace pro appku (prohlížeč) i sestavení (Node). Jen WebCrypto.
//   data.bin  = [0x01][iv 12 B][AES-256-GCM(JSON)]   (AAD "cesty:data:v1")
//   key.json  = datový klíč zabalený Kubovým heslem: PBKDF2-SHA256 → AES-256-GCM (AAD "cesty:key:v1")
export const KDF_ITER = 600000;
export const MIN_PASSWORD = 20;
const te = new TextEncoder();
const td = new TextDecoder();
const AAD_DATA = te.encode("cesty:data:v1");
const AAD_KEY = te.encode("cesty:key:v1");

export function b64urlToBytes(s) {
  if (typeof s !== "string" || !/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) throw new Error("bad b64url");
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
export function bytesToB64url(bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function kek(password, salt, iter) {
  const base = await crypto.subtle.importKey("raw", te.encode(password.normalize("NFC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: iter }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export async function keyId(dataKey) {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", dataKey));
  return bytesToB64url(h.slice(0, 12));
}

/** Zabalí datový klíč (32 B) heslem. Výsledek je veřejný soubor key.json. */
export async function makeKeyFile(password, dataKey, iter = KDF_ITER) {
  if (dataKey.length !== 32) throw new Error("data key 32 B");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const k = await kek(password, salt, iter);
  const wrapped = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: AAD_KEY }, k, dataKey));
  return { v: 1, kdf: "PBKDF2-SHA256", iter, salt: bytesToB64url(salt), iv: bytesToB64url(iv), wrapped: bytesToB64url(wrapped), keyId: await keyId(dataKey) };
}

/** Heslem odemkne key.json → neexportovatelný klíč pro dešifrování. Špatné heslo = null. */
export async function unlockKeyFile(password, kf) {
  if (!kf || kf.v !== 1 || kf.kdf !== "PBKDF2-SHA256" || !(kf.iter >= KDF_ITER && kf.iter <= 10000000)) throw new Error("bad key file");
  const k = await kek(password, b64urlToBytes(kf.salt), kf.iter);
  let raw;
  try {
    raw = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64urlToBytes(kf.iv), additionalData: AAD_KEY }, k, b64urlToBytes(kf.wrapped)));
  } catch {
    return null;
  }
  // V telefonu jen dešifrovat, neexportovatelný
  const key = await crypto.subtle.importKey("raw", raw, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  raw.fill(0);
  return key;
}

export function importDataKey(raw, extractable = false) {
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM", length: 256 }, extractable, ["encrypt", "decrypt"]);
}

export async function encryptData(obj, key) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: AAD_DATA }, key, te.encode(JSON.stringify(obj))));
  const out = new Uint8Array(1 + 12 + ct.length);
  out[0] = 1;
  out.set(iv, 1);
  out.set(ct, 13);
  return out;
}

/** Dešifruje data.bin. Špatný klíč nebo poškozená data = null. */
export async function decryptData(bytes, key) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length < 30 || b[0] !== 1) return null;
  try {
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b.slice(1, 13), additionalData: AAD_DATA }, key, b.slice(13));
    return JSON.parse(td.decode(pt));
  } catch {
    return null;
  }
}
