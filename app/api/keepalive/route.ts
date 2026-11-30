import { NextResponse } from "next/server";
import { getAdminSupabase } from "@/lib/supabase";
import { serverError } from "@/lib/errors";
import { lineConfig } from "@/lib/line";
import { sendLineReminders } from "@/lib/line-reminders";
import { notifyAvailableReservations } from "@/lib/reservation-notifications";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    const secret = process.env.CRON_SECRET;
    const authorization = request.headers.get("authorization");

    if (secret && authorization !== `Bearer ${secret}`) {
      return NextResponse.json({ ok: false }, { status: 401 });
    }

    const supabase = getAdminSupabase();
    const checks = await Promise.all([
      supabase.from("books").select("id").limit(1),
      supabase.from("loans").select("id").limit(1),
      supabase.from("borrowers").select("id").limit(1),
      supabase.from("book_categories").select("id").limit(1)
    ]);

    const errors = checks
      .map((result, index) => result.error && `query ${index + 1}: ${result.error.message}`)
      .filter(Boolean);

    if (errors.length > 0) {
      throw new Error(errors.join("; "));
    }

    const config = lineConfig();
    const reservations = config ? await notifyAvailableReservations(supabase, config.botToken) : undefined;
    const reminders = config ? await sendLineReminders(config) : undefined;
    return NextResponse.json({
      ok: true,
      reminders,
      reservations,
      queries: checks.length,
      checkedAt: new Date().toISOString()
    });
  } catch (error) {
    return serverError(error);
  }
}
