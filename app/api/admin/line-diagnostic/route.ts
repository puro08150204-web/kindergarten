import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { bindingCookie, bindingTicket, lineConfig } from "@/lib/line";
import { pushLineReminder, remainingFreeLineMessages } from "@/lib/line-reminders";
import { getAdminSupabase } from "@/lib/supabase";

async function sendTest(supabase: ReturnType<typeof getAdminSupabase>, loanId: string, token: string) {
  const headers = { Authorization: "Bearer " + token };
  try {
    const bot = await fetch("https://api.line.me/v2/bot/info", {
      headers, cache: "no-store", signal: AbortSignal.timeout(5000)
    });
    if (!bot.ok || (await bot.json()).basicId !== "@151wgocn") {
      return NextResponse.json({ error: "無法確認發送帳號是海聲借書。" }, { status: 503 });
    }
    if (!(await remainingFreeLineMessages(headers))) {
      return NextResponse.json({ error: "LINE 免費額度不可用，未送出測試提醒。" }, { status: 429 });
    }
    const claim = randomUUID();
    const { data: bound, error } = await supabase.from("loan_line_reminders")
      .update({ reminder_claim: claim }).eq("loan_id", loanId).is("reminder_claim", null)
      .select("line_user_id").maybeSingle();
    if (error) return NextResponse.json({ error: "無法取得測試借閱的發送資格。" }, { status: 503 });
    if (!bound) return NextResponse.json({ error: "這筆借閱尚未綁定，或已執行過發送。" }, { status: 409 });

    const response = await pushLineReminder(headers, bound.line_user_id,
      "【海聲借書｜測試】借書逾期提醒\n「LINE 好友診斷專用測試書」尚未歸還。這是測試訊息，無須歸還。", claim);
    if (response?.ok) return NextResponse.json({ sent: true });
    if (response && [400, 401, 403, 429].includes(response.status)) {
      await supabase.from("loan_line_reminders").update({ reminder_claim: null }).eq("reminder_claim", claim);
      return NextResponse.json({ error: "LINE 拒絕發送測試提醒（" + response.status + "）。" }, { status: 502 });
    }
    return NextResponse.json({ error: "無法確認 LINE 是否接受測試訊息，已停止重送以免重複。" }, { status: 502 });
  } catch {
    return NextResponse.json({ error: "無法確認 LINE 的發送條件。" }, { status: 503 });
  }
}

export async function POST(request: NextRequest) {
  const config = lineConfig();
  if (!config || request.headers.get("origin") !== new URL(config.callback).origin) {
    return NextResponse.json({ error: "無法開啟診斷。" }, { status: 403 });
  }
  const payload = await request.json().catch(() => null);
  let comparison: { salt: string; digest: string } | undefined;
  if (payload?.mode !== "reauthorize" && payload?.mode !== "send-test") {
    const { salt, digest } = payload ?? {};
    if (typeof salt !== "string" || !/^[a-f0-9]{32}$/.test(salt) ||
        typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest)) {
      return NextResponse.json({ error: "比對資料格式錯誤。" }, { status: 400 });
    }
    comparison = { salt, digest };
  }
  const supabase = getAdminSupabase();
  const { data, error } = await supabase.from("loans")
    .select("id, books!inner(book_code), borrowers!inner(borrower_line_id)")
    .eq("books.book_code", "LINE-DIAG-20261130")
    .eq("borrowers.borrower_line_id", "line-friend-diagnostic-20261130")
    .is("returned_at", null).single();
  if (error || !data) return NextResponse.json({ error: "找不到唯一一筆有效的診斷借閱。" }, { status: 409 });
  if (payload?.mode === "send-test") return sendTest(supabase, data.id, config.botToken);
  const binding = bindingTicket([data.id], config.secret, comparison);
  const response = NextResponse.json({ url: "/api/line/start?state=" + binding.state + "&consent=1" });
  response.cookies.set(bindingCookie, binding.ticket, {
    httpOnly: true, secure: true, sameSite: "lax", path: "/api/line", maxAge: 600
  });
  return response;
}
