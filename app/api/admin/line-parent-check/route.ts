import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { bindingCookie, bindingTicket, lineConfig } from "@/lib/line";
import { createRenewalTicket } from "@/lib/line-renewal-ticket";
import { formatLineDueSoonReminder, pushLineReminder, remainingFreeLineMessages } from "@/lib/line-reminders";
import { getAdminSupabase } from "@/lib/supabase";

const codes = ["LINE-FLOW-RENEW-01", "LINE-FLOW-RETURN-01"];
const headers = { "Cache-Control": "private, no-store", "Content-Type": "text/html; charset=utf-8" };

async function testLoans() {
  const supabase = getAdminSupabase();
  const { data, error } = await supabase.from("loans")
    .select("id,due_at,books!inner(book_code,title),borrowers!inner(borrower_line_id),loan_line_reminders(line_user_id,due_soon_claim)")
    .eq("borrowers.borrower_line_id", "line-flow-test-pair-01")
    .in("books.book_code", codes).is("returned_at", null);
  if (error) throw error;
  const loans = data.map(row => {
    const book = Array.isArray(row.books) ? row.books[0] : row.books;
    return {
      id: row.id, title: book.title, code: book.book_code, due_at: row.due_at,
      binding: Array.isArray(row.loan_line_reminders) ? row.loan_line_reminders[0] : row.loan_line_reminders
    };
  });
  if (loans.length !== 2 || !codes.every(code => loans.some(loan => loan.code === code))) {
    throw new Error("Missing isolated test pair");
  }
  return loans;
}

export async function GET() {
  const config = lineConfig();
  if (!config) return new Response("LINE 設定尚未完成。", { headers, status: 503 });
  try {
    const loans = await testLoans();
    const unbound = loans.every(loan => !loan.binding);
    const alreadySent = loans.some(loan => loan.binding?.due_soon_claim);
    const binding = unbound ? bindingTicket(loans.map(loan => loan.id), config.secret) : null;
    const action = binding
      ? '<a href="/api/line/start?state=' + binding.state + '">授權兩本測試書的 LINE 提醒</a>'
      : alreadySent ? "已處理試發。" : '<form method="post"><button>只發一則兩本書的新版提醒</button></form>';
    const response = new NextResponse('<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>海聲借書測試</title><main style="padding:24px;font:18px system-ui"><h1>兩本書的 LINE 測試</h1><p>測試書 A｜續借練習</p><p>測試書 B｜還書練習</p>' + action + '</main></html>', { headers });
    if (binding) response.cookies.set(bindingCookie, binding.ticket, {
      httpOnly: true, secure: true, sameSite: "lax", path: "/api/line", maxAge: 600
    });
    return response;
  } catch {
    return new Response("找不到這次的兩本測試書。", { headers, status: 409 });
  }
}

export async function POST(request: NextRequest) {
  const config = lineConfig();
  if (!config || request.headers.get("origin") !== new URL(config.callback).origin) {
    return NextResponse.json({ error: "無法開啟測試。" }, { status: 403 });
  }
  try {
    const loans = await testLoans();
    const user = loans[0].binding?.line_user_id;
    if (!user || loans.some(loan => loan.binding?.line_user_id !== user || loan.binding.due_soon_claim) ||
        loans[0].due_at !== loans[1].due_at) {
      return NextResponse.json({ error: "兩筆綁定不一致或已試發。" }, { status: 409 });
    }
    const auth = { Authorization: "Bearer " + config.botToken };
    const bot = await fetch("https://api.line.me/v2/bot/info", {
      headers: auth, cache: "no-store", signal: AbortSignal.timeout(5000)
    });
    if (!bot.ok || (await bot.json()).basicId !== "@151wgocn" || !(await remainingFreeLineMessages(auth))) {
      return NextResponse.json({ error: "無法確認官方帳號或免費額度。" }, { status: 503 });
    }
    const claim = randomUUID();
    const supabase = getAdminSupabase();
    const { data, error } = await supabase.from("loan_line_reminders")
      .update({ due_soon_for: loans[0].due_at, due_soon_claim: claim })
      .in("loan_id", loans.map(loan => loan.id)).eq("line_user_id", user)
      .is("due_soon_claim", null).select("loan_id");
    if (error || data.length !== 2) return NextResponse.json({ error: "無法確認兩筆測試借閱。" }, { status: 409 });
    const url = new URL("/line/renew", config.callback);
    url.hash = new URLSearchParams({ ticket: createRenewalTicket(claim, config.secret, "due-soon") }).toString();
    const response = await pushLineReminder(auth, user, formatLineDueSoonReminder(loans), claim, url.href, "due-soon");
    return response?.ok ? NextResponse.json({ sent: true, message: "LINE 已接受一則兩本書的新版提醒。" })
      : NextResponse.json({ error: "LINE 未確認發送，已停止重送。" }, { status: 502 });
  } catch {
    return NextResponse.json({ error: "無法核對試發條件。" }, { status: 503 });
  }
}
