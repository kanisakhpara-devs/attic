import { bytes } from "../core/github";
import { secret } from "./native";

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
async function hash(password: string, salt: string) {
  const key = await crypto.subtle.importKey("raw", bytes(password), "PBKDF2", false, ["deriveBits"]);
  return hex(new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: bytes(salt), iterations: 600_000 }, key, 256)));
}
// This locks the window only. The files on disk stay readable, because Claude Code edits them.
export async function setPassword(password: string) {
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  await secret.set("password", `${salt}:${await hash(password, salt)}`);
}
export async function checkPassword(password: string) {
  const [salt, want] = ((await secret.get("password")) ?? "").split(":");
  return !!want && (await hash(password, salt)) === want;
}
