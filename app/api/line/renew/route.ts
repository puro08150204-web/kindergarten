import { NextRequest, NextResponse } from "next/server";
import { readRenewalTicket } from "@/lib/line-renewal-ticket";
import { renewalBlockReason, renewedDueDate, renewLoan } from "@/lib/loan-renewal";
import { lineConfig } from "@/lib/line";
import { notifyAvailableReservations } from "@/lib/reservation-notifications";
import { getAdminSupabase } from "@/lib/supabase";

const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const loanFields = "due_soon_for,loans!inner(id,book_id,due_at,returned_at,books!inner(title))";
const privateResponse = { headers: { "Cache-Control": "private, no-store" } };
const changedDueDate = "這筆借閱的到期日已變更，無法再從此提醒續借。";

function renewalError(error: string, status: number) {
  return NextResponse.json({ error }, { ...privateResponse, status });
}

export async function POST(request: NextRequest) {
  const payload = await request.json().catch(() => null);
  if (typeof payload?.ticket !== "string" || payload.ticket.length > 2048) {
    return renewalError("續借連結無效或已過期。", 403);
  }
  const { loanId, returnLoanIds } = payload;
  if (returnLoanIds !== undefined && (loanId !== undefined || !Array.isArray(returnLoanIds) ||
    !returnLoanIds.length || returnLoanIds.some(id => typeof id !== "string" || !uuidPattern.test(id)) ||
    new Set(returnLoanIds).size !== returnLoanIds.length)) {
    return renewalError("請重新選擇已放回書櫃的書。", 400);
  }
  if (loanId !== undefined && (typeof loanId !== "string" || !uuidPattern.test(loanId))) {
    return renewalError("無效的借閱編號。", 400);
  }

  try {
    const ticket = readRenewalTicket(payload.ticket);
    if (!ticket) return renewalError("續借連結無效或已過期。", 403);
    const supabase = getAdminSupabase();
    const overdueOnly = ticket.kind === "overdue";
    if (returnLoanIds !== undefined) {
      if (!ticket.canReturn) return renewalError("請從借書系統的還書頁辦理歸還。", 403);
      const { data, error } = await supabase.rpc("return_line_reminder_books", {
        reminder_id: ticket.claim, due_soon: !overdueOnly, selected_ids: returnLoanIds
      });
      if (error?.message === "invalid_reminder_selection") {
        return renewalError("借閱狀態已變更，請重新確認還書清單。", 409);
      }
      if (error || !Array.isArray(data) || data.length !== returnLoanIds.length) throw error ?? new Error("Invalid return result");
      const returned: { book_id: string; loan_id: string }[] = data;
      const result = await notifyAvailableReservations(supabase, lineConfig()?.botToken, returned.map(row => row.book_id));
      return NextResponse.json({
        ok: true, returnedIds: returned.map(row => row.loan_id), notification_errors: result.errors
      }, privateResponse);
    }
    const query = supabase.from("loan_line_reminders").select(loanFields)
      .eq(overdueOnly ? "reminder_claim" : "due_soon_claim", ticket.claim);

    if (loanId !== undefined) {
      const { data, error } = await query.eq("loan_id", loanId).maybeSingle();
      if (error) throw error;
      const loan = Array.isArray(data?.loans) ? data.loans[0] : data?.loans;
      if (!loan) return renewalError("這筆借閱不在此續借連結內。", 404);
      if (!overdueOnly && loan.due_at !== data?.due_soon_for) return renewalError(changedDueDate, 409);

      const result = await renewLoan(supabase, loan, overdueOnly);
      return result.ok ? NextResponse.json(result, privateResponse) : renewalError(result.error, 409);
    }

    const { data, error } = await query;
    if (error) throw error;
    if (!data.length) return renewalError("找不到這則提醒的借閱紀錄。", 404);
    const loans = await Promise.all(data.map(async (row) => {
      const loan = Array.isArray(row.loans) ? row.loans[0] : row.loans;
      const book = Array.isArray(loan.books) ? loan.books[0] : loan.books;
      const reason = !overdueOnly && loan.due_at !== row.due_soon_for
        ? changedDueDate
        : await renewalBlockReason(supabase, loan, overdueOnly);
      return {
        id: loan.id, title: book.title, due_at: loan.due_at, returned: Boolean(loan.returned_at),
        canRenew: !reason, reason: reason ?? undefined, renewal_due_at: reason ? undefined : renewedDueDate(loan.due_at)
      };
    }));
    return NextResponse.json({ loans, canReturn: ticket.canReturn }, privateResponse);
  } catch {
    return renewalError("系統暫時無法處理借閱，請稍後再試。", 500);
  }
}
