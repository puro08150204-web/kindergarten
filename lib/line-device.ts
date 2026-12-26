import { createHash, randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getAdminSupabase } from "@/lib/supabase";

const cookie = "library_line_device";
const options = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/api" };

export function newDevice() {
  const value = randomBytes(32).toString("hex");
  return { value, key: createHash("sha256").update(value).digest("hex") };
}

export function deviceKey(request: NextRequest) {
  const value = request.cookies.get(cookie)?.value;
  return value && /^[a-f0-9]{64}$/.test(value) ? createHash("sha256").update(value).digest("hex") : null;
}

export function setDevice(response: NextResponse, value: string) {
  response.cookies.set(cookie, value, { ...options, maxAge: value ? 180 * 86400 : 0 });
}

export async function getDevice(request: NextRequest) {
  const key = deviceKey(request);
  if (!key) return null;
  const { data, error } = await getAdminSupabase().from("line_reminder_devices")
    .select("borrower_name,borrowers!inner(borrower_line_id,borrower_last_name)")
    .eq("token_hash", key).gt("expires_at", new Date().toISOString()).maybeSingle();
  if (error) throw error;
  const reader = Array.isArray(data?.borrowers) ? data.borrowers[0] : data?.borrowers;
  if (!data || !reader || reader.borrower_last_name !== data.borrower_name) return null;
  return { key, name: data.borrower_name, lineId: reader.borrower_line_id };
}
