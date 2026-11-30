import { pushLineReminder, remainingFreeLineMessages } from "@/lib/line-reminders";
import type { getAdminSupabase } from "@/lib/supabase";

type Supabase = ReturnType<typeof getAdminSupabase>;

// LINE accepts a retry key for 24 hours. Leave a margin for network latency.
const retryWindow = 23 * 60 * 60 * 1000;
const retryDelay = 60 * 1000;
const inlineBackoff = 500;
const pageSize = 25;
const processingWindow = 12_000;

async function firstWaitingReservation(supabase: Supabase, bookId: string) {
  // Read the queue head before checking the return cycle, so it cannot skip
  // to the second reservation while another worker completes the first.
  const { data: reservation, error } = await supabase.from("book_reservations")
    .select("id,line_user_id,notification_started_at,books!inner(title,status)")
    .eq("status", "waiting").eq("book_id", bookId).eq("books.status", "在架上")
    .not("line_user_id", "is", null)
    .order("created_at").order("id").limit(1).maybeSingle();
  if (error) throw error;
  if (!reservation) return null;

  const { data: returned, error: returnError } = await supabase.from("loans")
    .select("returned_at").eq("book_id", bookId).not("returned_at", "is", null)
    .order("returned_at", { ascending: false }).limit(1).maybeSingle();
  if (returnError) throw returnError;
  if (!returned?.returned_at) return null;

  const { data: previous, error: previousError } = await supabase.from("book_reservations")
    .select("id").eq("book_id", bookId).eq("status", "notified")
    .gte("notified_at", returned.returned_at).limit(1).maybeSingle();
  if (previousError) throw previousError;
  return previous ? null : reservation;
}

function accepted(response: Response | null) {
  return response?.ok || (response?.status === 409 && response.headers.has("x-line-accepted-request-id"));
}

function explicitlyRejected(response: Response | null) {
  return response !== null && [400, 401, 403, 404, 413, 422, 429].includes(response.status);
}

async function* availableBookIds(supabase: Supabase, deadline: number, returnedBookIds?: string[]) {
  if (returnedBookIds) {
    yield* new Set(returnedBookIds);
    return;
  }

  // The parent rows are books, so multiple reservations cannot fill a page.
  let cursor: string | undefined;
  while (Date.now() < deadline) {
    const query = supabase.from("books").select("id,book_reservations!inner(id)")
      .eq("status", "在架上").eq("book_reservations.status", "waiting")
      .not("book_reservations.line_user_id", "is", null).order("id").limit(pageSize);
    const { data, error } = await (cursor ? query.gt("id", cursor) : query);
    if (error) throw error;
    for (const book of data) yield book.id;
    if (data.length < pageSize) return;
    cursor = data[data.length - 1].id;
  }
}

export async function notifyAvailableReservations(supabase: Supabase, token: string | undefined, returnedBookIds?: string[]) {
  let notified = 0;
  const errors = new Set<string>();
  const headers = token ? { Authorization: "Bearer " + token } : undefined;
  let remaining: number | undefined;
  const deadline = Date.now() + processingWindow;

  try {
    for await (const bookId of availableBookIds(supabase, deadline, returnedBookIds)) {
      if (Date.now() >= deadline) break;
      const reservation = await firstWaitingReservation(supabase, bookId);
      if (!reservation?.line_user_id) continue;
      const started = reservation.notification_started_at;
      if (started) {
        const age = Date.now() - Date.parse(started);
        if (age < retryDelay) continue;
        if (age >= retryWindow) {
          errors.add("有預約通知的送達狀態無法確認，請聯絡管理員。");
          continue;
        }
      }

      if (!headers) {
        errors.add("LINE 通知服務尚未設定完成。");
        break;
      }
      remaining ??= await remainingFreeLineMessages(headers);
      if (!remaining) {
        errors.add("LINE 通知額度暫不可用，稍後會再處理。");
        break;
      }

      const startedAt = started ?? new Date().toISOString();
      if (!started) {
        const { data: claim, error } = await supabase.from("book_reservations")
          .update({ notification_started_at: startedAt }).eq("id", reservation.id)
          .eq("status", "waiting").is("notification_started_at", null).select("id").maybeSingle();
        if (error) throw error;
        if (!claim) continue;
      }

      const book = Array.isArray(reservation.books) ? reservation.books[0] : reservation.books;
      const title = Array.from(book?.title ?? "預約書籍").slice(0, 500).join("");
      const message = `預約書籍已歸還\n你預約的《${title}》現在可以借閱，請到借書系統查看。`;
      let response = await pushLineReminder(headers, reservation.line_user_id, message, reservation.id);
      const possiblyAccepted = Boolean(started) || !response || response.status >= 500;
      // Cron may only run daily. Recover an ambiguous first attempt now when
      // time allows, while the same key still protects against duplicate pushes.
      if (!accepted(response) && (!response || response.status >= 500) && Date.now() + 5_500 < deadline) {
        await new Promise((resolve) => setTimeout(resolve, inlineBackoff));
        response = await pushLineReminder(headers, reservation.line_user_id, message, reservation.id);
      }

      if (accepted(response)) {
        remaining--;
        const { data: updated, error } = await supabase.from("book_reservations")
          .update({ status: "notified", notified_at: new Date().toISOString() })
          .eq("id", reservation.id).eq("status", "waiting").eq("notification_started_at", startedAt)
          .select("id").maybeSingle();
        if (error) throw error;
        if (updated) notified++;
        continue;
      }

      if (!possiblyAccepted && explicitlyRejected(response)) {
        const { error } = await supabase.from("book_reservations").update({ notification_started_at: null })
          .eq("id", reservation.id).eq("status", "waiting").eq("notification_started_at", startedAt);
        if (error) throw error;
      }
      errors.add("LINE 預約通知尚未確認送出，稍後會再處理。");
      if (!response || [401, 403, 429].includes(response.status) || response.status >= 500) break;
    }
  } catch {
    errors.add("暫時無法處理 LINE 預約通知。");
  }
  return { notified, errors: [...errors] };
}
