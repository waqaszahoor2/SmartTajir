// SMART TAJIR encrypted backup format v1.
// AES-256-GCM, key = PBKDF2-SHA256(password, salt, 600k iterations).
// File layout: magic "STBK1" | salt(16) | iv(12) | ciphertext+tag.
// The app uses WebCrypto with the same parameters; this Node version is for
// testing and server-side restore tools. Password never leaves the device.
import crypto from "crypto";

const MAGIC = Buffer.from("STBK1");
export function encryptBackup(plaintext, password) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(password, salt, 600000, 32, "sha256");
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([MAGIC, salt, iv, ct, tag]);
}
export function decryptBackup(buf, password) {
  if (!buf.subarray(0, 5).equals(MAGIC)) throw new Error("not a SMART TAJIR backup");
  const salt = buf.subarray(5, 21), iv = buf.subarray(21, 33);
  const tag = buf.subarray(buf.length - 16);
  const ct = buf.subarray(33, buf.length - 16);
  const key = crypto.pbkdf2Sync(password, salt, 600000, 32, "sha256");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}
