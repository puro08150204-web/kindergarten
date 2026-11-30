import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { lineConfig } from "@/lib/line";
import { formatLineDueSoonReminder, pushLineReminder, remainingFreeLineMessages } from "@/lib/line-reminders";
import { getAdminSupabase } from "@/lib/supabase";

export function GET() {
  return new Response('<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><title>LINE 到期前三天提醒驗證</title><form method="post"><button>只發一則到期前三天測試提醒</button></form></html>', {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }
  });
}

export async function POST(request: NextRequest) {
  const config = lineConfig();
  if (!config || request.headers.get("origin") !== new URL(config.callback).origin) {
    return NextResponse.json({ error: "無法開啟測試。" }, { status: 403 });
  }
  try {
    const supabase = getAdminSupabase();
    const { data: loan, error: loanError } = await supabase.from("loans")
      .select("id, books!inner(book_code,title), borrowers!inner(borrower_line_id)")
      .eq("books.book_code", "LINE-PARENT-E2E-20261130")
      .eq("borrowers.borrower_line_id", "line-parent-e2e-20261130")
      .is("returned_at", null).single();
    const book = Array.isArray(loan?.books) ? loan.books[0] : loan?.books;
    if (loanError || !loan || !book) {
      return NextResponse.json({ error: "找不到唯一一筆家長測試借閱。" }, { status: 409 });
    }
    const headers = { Authorization: "Bearer " + config.botToken };
    const bot = await fetch("https://api.line.me/v2/bot/info", {
      headers, cache: "no-store", signal: AbortSignal.timeout(5000)
    });
    if (!bot.ok || (await bot.json()).basicId !== "@151wgocn") {
      return NextResponse.json({ error: "無法核對海聲借書官方帳號。" }, { status: 503 });
    }
    if (!(await remainingFreeLineMessages(headers))) {
      return NextResponse.json({ error: "LINE 免費額度不可用。" }, { status: 429 });
    }
    const hash = createHash("sha256").update("line-parent-due-soon-test:" + loan.id).digest("hex");
    const claim = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
    const dueAt = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const message = formatLineDueSoonReminder([
      { title: book.title, due_at: dueAt },
      { title: "【測試示例】第二本書（非實際借閱）", due_at: dueAt }
    ]);
    const { data: binding, error: claimError } = await supabase.from("loan_line_reminders")
      .update({ due_soon_claim: claim }).eq("loan_id", loan.id).is("due_soon_claim", null)
      .select("line_user_id").maybeSingle();
    if (claimError || !binding) {
      return NextResponse.json({ error: "測試借閱未綁定或已發送。" }, { status: 409 });
    }
    const response = await pushLineReminder(headers, binding.line_user_id, message, claim);
    if (response?.ok) return NextResponse.json({ sent: true, message: "LINE 已接受一則到期前三天的測試提醒，內含兩本書。" });
    if (response && [400, 401, 403, 429].includes(response.status)) {
      await supabase.from("loan_line_reminders").update({ due_soon_claim: null })
        .eq("loan_id", loan.id).eq("due_soon_claim", claim);
      return NextResponse.json({ error: "LINE 拒絕測試提醒。", status: response.status }, { status: 502 });
    }
    return NextResponse.json({ error: "LINE 回應不明，已停止重送。" }, { status: 502 });
  } catch {
    return NextResponse.json({ error: "無法核對發送條件。" }, { status: 503 });
  }
}
