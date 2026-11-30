import { NextRequest, NextResponse } from "next/server";
import { bindingCookie, bindingTicket, lineConfig } from "@/lib/line";
import { getAdminSupabase } from "@/lib/supabase";

export async function POST(request: NextRequest) {
  const config = lineConfig();
  if (!config || request.headers.get("origin") !== new URL(config.callback).origin) {
    return NextResponse.json({ error: "無法開啟診斷。" }, { status: 403 });
  }
  const payload = await request.json().catch(() => null);
  let comparison: { salt: string; digest: string } | undefined;
  if (payload?.mode !== "reauthorize") {
    const { salt, digest } = payload ?? {};
    if (typeof salt !== "string" || !/^[a-f0-9]{32}$/.test(salt) ||
        typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest)) {
      return NextResponse.json({ error: "比對資料格式錯誤。" }, { status: 400 });
    }
    comparison = { salt, digest };
  }
  const { data, error } = await getAdminSupabase().from("loans")
    .select("id, books!inner(book_code), borrowers!inner(borrower_line_id)")
    .eq("books.book_code", "LINE-DIAG-20261130")
    .eq("borrowers.borrower_line_id", "line-friend-diagnostic-20261130")
    .is("returned_at", null).single();
  if (error || !data) return NextResponse.json({ error: "找不到唯一一筆有效的診斷借閱。" }, { status: 409 });
  const binding = bindingTicket([data.id], config.secret, comparison);
  const response = NextResponse.json({ url: "/api/line/start?state=" + binding.state + "&consent=1" });
  response.cookies.set(bindingCookie, binding.ticket, {
    httpOnly: true, secure: true, sameSite: "lax", path: "/api/line", maxAge: 600
  });
  return response;
}
