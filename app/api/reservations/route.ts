import { NextRequest, NextResponse } from "next/server";
import { badRequest, serverError } from "@/lib/errors";
import { bindingCookie, bindingTicket, lineConfig } from "@/lib/line";
import { getAdminSupabase } from "@/lib/supabase";

const bookIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export async function POST(request: NextRequest) {
  try {
    const origin = request.headers.get("origin");
    if (origin && origin !== request.nextUrl.origin) return badRequest("無法開啟 LINE 預約。", 403);
    const payload = await request.json().catch(() => null);
    const bookId = typeof payload?.book_id === "string" ? payload.book_id.trim() : "";

    if (!bookIdPattern.test(bookId)) {
      return badRequest("請選擇要預約的書籍。");
    }
    const config = lineConfig();
    if (!config) return badRequest("目前無法使用 LINE 預約，請稍後再試。", 503);

    const supabase = getAdminSupabase();
    const { data: book, error: bookError } = await supabase
      .from("books")
      .select("status")
      .eq("id", bookId)
      .maybeSingle();

    if (bookError) throw bookError;
    if (!book) return badRequest("找不到這本書。", 404);
    if (book.status !== "已借出") {
      return badRequest("這本書目前可直接借閱，不需要預約。", 409);
    }

    const binding = bindingTicket([bookId], config.secret, "reservation");
    const response = NextResponse.json({ url: "/api/line/start?state=" + binding.state + "&consent=1" }, {
      headers: { "Cache-Control": "private, no-store" }
    });
    response.cookies.set(bindingCookie, binding.ticket, {
      httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/api/line", maxAge: 600
    });
    return response;
  } catch (error) {
    return serverError(error);
  }
}
