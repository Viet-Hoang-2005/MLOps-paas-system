import { execFileSync } from "node:child_process";
import { CONTROL_PLANE } from "./env";

// The mailbox stand-in: the control plane keeps the one-time code in its cache,
// so read it from there instead of from SMTP. Nothing is granted to the account.
export function readRegistrationOtp(email: string): string {
  if (!/^[\w.+-]+@[\w.-]+$/.test(email))
    throw new Error("Unsafe email for OTP lookup");
  const code = `from django.core.cache import cache; print(cache.get("identity:otp:registration:${email.toLowerCase()}") or "")`;
  const out = execFileSync(
    "docker",
    ["exec", CONTROL_PLANE, "python", "manage.py", "shell", "-c", code],
    {
      encoding: "utf8",
    },
  );
  const otp = out.trim().split(/\s+/).pop() ?? "";
  if (!/^\d{6}$/.test(otp))
    throw new Error("No registration OTP in the cache for this email");
  return otp;
}
