import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { lineConfig } from "@/lib/line";
import { createRenewalTicket } from "@/lib/line-renewal-ticket";
import { formatLineDueSoonReminder, pushLineReminder, remainingFreeLineMessages } from "@/lib/line-reminders";
import { getAdminSupabase } from "@/lib/supabase";

const taipeiDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", dateStyle: "short" });

export function GET() {
  return new Response('<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><title>LINE 到期前三天續借驗證</title><form method="post"><button>試發含續借的到期前三天提醒</button></form></html>', {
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
      .select("id, due_at, books!inner(book_code,title), borrowers!inner(borrower_line_id)")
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
    const hash = createHash("sha256").update("line-parent-due-soon-renewal-test:" + loan.id).digest("hex");
    const claim = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
    const { data: prior, error: priorError } = await supabase.from("loan_line_reminders")
      .select("due_soon_for,due_soon_claim").eq("loan_id", loan.id).maybeSingle();
    if (priorError || !prior?.due_soon_claim || prior.due_soon_claim === claim) {
      return NextResponse.json({ error: "找不到前次測試綁定，或新版已試發。" }, { status: 409 });
    }
    const restoreClaim = () => supabase.from("loan_line_reminders")
      .update({ due_soon_for: prior.due_soon_for, due_soon_claim: prior.due_soon_claim })
      .eq("loan_id", loan.id).eq("due_soon_claim", claim);
    const target = new Date(Date.now() + 3 * 86_400_000);
    const dueAt = taipeiDate.format(new Date(loan.due_at)) === taipeiDate.format(target)
      ? loan.due_at
      : target.toISOString();
    const url = new URL("/line/renew", config.callback);
    url.hash = new URLSearchParams({ ticket: createRenewalTicket(claim, config.secret, "due-soon") }).toString();
    const message = formatLineDueSoonReminder([
      { title: book.title, due_at: dueAt },
      { title: "【測試示例】第二本書（非實際借閱）", due_at: dueAt }
    ]);
    const { data: binding, error: claimError } = await supabase.from("loan_line_reminders")
      .update({ due_soon_for: dueAt, due_soon_claim: claim })
      .eq("loan_id", loan.id).eq("due_soon_claim", prior.due_soon_claim)
      .select("line_user_id").maybeSingle();
    if (claimError || !binding) {
      return NextResponse.json({ error: "測試借閱未綁定或已發送。" }, { status: 409 });
    }
    const { data: changed, error: dateError } = await supabase.from("loans")
      .update({ due_at: dueAt }).eq("id", loan.id).eq("due_at", loan.due_at).is("returned_at", null)
      .select("id").maybeSingle();
    if (dateError) {
      return NextResponse.json({ error: "無法確認測試到期日是否更新，已停止發送。" }, { status: 503 });
    }
    if (!changed) {
      await restoreClaim();
      return NextResponse.json({ error: "測試借閱狀態已變更，沒有發送。" }, { status: 409 });
    }
    const response = await pushLineReminder(headers, binding.line_user_id, message, claim, url.href, "due-soon");
    if (response?.ok) {
      return NextResponse.json({ sent: true, message: "LINE 已接受一則含續借按鈕的到期前三天測試提醒。" });
    }
    if (response && [400, 401, 403, 429].includes(response.status)) {
      const { error: restoreDateError } = await supabase.from("loans").update({ due_at: loan.due_at })
        .eq("id", loan.id).eq("due_at", dueAt).is("returned_at", null);
      if (restoreDateError) {
        return NextResponse.json({ error: "LINE 拒絕測試提醒，無法確認到期日是否還原。" }, { status: 502 });
      }
      const { error: restoreClaimError } = await restoreClaim();
      if (restoreClaimError) {
        return NextResponse.json({ error: "LINE 拒絕測試提醒，無法確認測試發送標記是否還原。" }, { status: 502 });
      }
      return NextResponse.json({ error: "LINE 拒絕測試提醒。", status: response.status }, { status: 502 });
    }
    return NextResponse.json({ error: "LINE 回應不明，已停止重送。" }, { status: 502 });
  } catch {
    return NextResponse.json({ error: "無法核對發送條件。" }, { status: 503 });
  }
}
