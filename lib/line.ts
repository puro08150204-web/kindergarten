import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const bindingCookie = "library_line_binding";
type BindingPurpose = "loan" | "reservation";

export function lineConfig() {
  const { LINE_LOGIN_CHANNEL_ID: id, LINE_LOGIN_CHANNEL_SECRET: secret,
    LINE_CALLBACK_URL: callback, LINE_MESSAGING_ACCESS_TOKEN: botToken, CRON_SECRET: cron } = process.env;
  return id && secret && callback && botToken && cron ? { id, secret, callback, botToken } : null;
}

export function bindingTicket(ids: string[], secret: string, purpose: BindingPurpose = "loan", remember = false) {
  const nonce = randomBytes(32).toString("hex");
  const state = purpose === "reservation" ? "reservation-" + nonce : nonce;
  const body = Buffer.from(JSON.stringify({ ids, state, expires: Date.now() + 600_000, purpose, remember })).toString("base64url");
  return { state, ticket: body + "." + createHmac("sha256", secret).update(body).digest("hex") };
}

export function readBinding(ticket: string, secret: string) {
  const [body, signature] = ticket.split(".");
  if (!body || !signature || !/^[a-f0-9]{64}$/.test(signature)) return null;
  const expected = createHmac("sha256", secret).update(body).digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, "hex"))) return null;
  const data = JSON.parse(Buffer.from(body, "base64url").toString()) as {
    ids: string[]; state: string; expires: number;
    purpose?: BindingPurpose;
    remember?: boolean;
    comparison?: unknown;
  };
  if (data.comparison !== undefined || data.expires <= Date.now()) return null;
  const purpose = data.purpose ?? "loan";
  if (purpose !== "loan" && purpose !== "reservation") return null;
  return { ...data, purpose };
}

export function lineResultKey(state: string | null, purpose?: BindingPurpose) {
  return (state ? state.startsWith("reservation-") : purpose === "reservation")
    ? "lineReservation"
    : "lineReminder";
}
