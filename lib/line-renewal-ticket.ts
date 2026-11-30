import { createHmac, timingSafeEqual } from "node:crypto";

const lifetimeMs = 14 * 24 * 60 * 60 * 1000;
const ticketPattern = /^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\.([0-9]{13})\.([a-f0-9]{64})$/;

function signature(payload: string, secret: string) {
  return createHmac("sha256", secret).update("library:line-renewal:v1:" + payload).digest();
}

export function createRenewalTicket(claim: string, secret: string) {
  const payload = `${claim}.${Date.now() + lifetimeMs}`;
  return payload + "." + signature(payload, secret).toString("hex");
}

export function readRenewalTicket(ticket: string) {
  const secret = process.env.LINE_LOGIN_CHANNEL_SECRET;
  const match = ticketPattern.exec(ticket);
  if (!secret || !match) return null;
  const [, claim, expires, supplied] = match;
  if (Number(expires) <= Date.now()) return null;
  return timingSafeEqual(signature(`${claim}.${expires}`, secret), Buffer.from(supplied, "hex")) ? { claim } : null;
}
