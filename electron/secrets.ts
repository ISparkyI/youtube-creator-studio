// Secrets are encrypted with the OS keychain (Windows DPAPI via Electron safeStorage) before touching disk.
import { safeStorage } from "electron";
import { getSetting, setSetting, run } from "./db";

const KEY = "yt_api_key";

export function setApiKey(plain: string): void {
  const v = plain.trim();
  if (!v) { run("DELETE FROM settings WHERE key = ?", [KEY]); return; }
  const enc = safeStorage.isEncryptionAvailable()
    ? "enc:" + safeStorage.encryptString(v).toString("base64")
    : "raw:" + Buffer.from(v).toString("base64");
  setSetting(KEY, enc);
}

export function getApiKey(): string {
  const v = getSetting(KEY);
  if (!v) return "";
  try {
    if (v.startsWith("enc:")) return safeStorage.decryptString(Buffer.from(v.slice(4), "base64"));
    if (v.startsWith("raw:")) return Buffer.from(v.slice(4), "base64").toString();
  } catch { /* key from another machine/user: treat as missing */ }
  return "";
}
