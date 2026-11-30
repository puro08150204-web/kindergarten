import { randomUUID } from "node:crypto";
import { getAdminSupabase } from "@/lib/supabase";

const endpoint = "https://api.line.me/v2/bot/message";
const taiwanDate = new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", dateStyle: "short" });

export function formatLineOverdueReminder(books: { title: string; due_at: string }[]) {
  const lines = books.map((book) => `・${book.title}（應還 ${taiwanDate.format(new Date(book.due_at))}）`);
  const fullText = "借書逾期提醒\n以下書籍還未歸還，請找時間帶回園所。\n\n" + lines.join("\n");
  return fullText.length > 4900 ? fullText.slice(0, 4800) + "\n…請至借書系統查看其餘書籍。" : fullText;
}

export async function remainingFreeLineMessages(headers: { Authorization: string }) {
  const [quotaResponse, usageResponse] = await Promise.all([
    fetch(endpoint + "/quota", { headers, cache: "no-store", signal: AbortSignal.timeout(5000) }),
    fetch(endpoint + "/quota/consumption", { headers, cache: "no-store", signal: AbortSignal.timeout(5000) })
  ]);
  if (!quotaResponse.ok || !usageResponse.ok) throw new Error("LINE quota check failed");
  const { type, value } = await quotaResponse.json();
  const { totalUsage } = await usageResponse.json();
  // Send only when LINE reports the free plan's monthly cap.
  if (type !== "limited" || value !== 200 || !Number.isInteger(totalUsage) || totalUsage < 0) {
    return 0;
  }
  return Math.max(0, 200 - totalUsage);
}

export function pushLineReminder(headers: { Authorization: string }, user: string, message: string, claim: string) {
  return fetch(endpoint + "/push", {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json", "X-Line-Retry-Key": claim },
    body: JSON.stringify({ to: user, messages: [{ type: "text", text: message }] }),
    signal: AbortSignal.timeout(5000)
  }).catch(() => null);
}

export async function sendLineReminders(token: string) {
  const supabase = getAdminSupabase();
  const headers = { Authorization: "Bearer " + token };
  const remaining = await remainingFreeLineMessages(headers);
  if (!remaining) return { sent: 0, failed: 0, skipped: "quota" };

  const { data, error } = await supabase.from("loan_line_reminders")
    .select("line_user_id, loans!inner(due_at, returned_at)")
    .is("reminder_claim", null).is("loans.returned_at", null)
    .lt("loans.due_at", new Date().toISOString())
    .order("loan_id").limit(1000);
  if (error) throw error;
  const users = [...new Set(data.map((row) => row.line_user_id))].slice(0, remaining);
  let sent = 0;
  let failed = 0;
  const deadline = Date.now() + 35_000;
  for (const user of users) {
    if (Date.now() >= deadline) break;
    const claim = randomUUID();
    const { data: books, error: claimError } = await supabase.rpc("claim_line_reminder", {
      target_user: user, claim_id: claim
    });
    if (claimError) throw claimError;
    if (!books?.length) continue;
    const response = await pushLineReminder(headers, user, formatLineOverdueReminder(books), claim);
    if (response?.ok) {
      sent++;
    } else {
      failed++;
      // Only release explicit rejections. An interrupted request may have been accepted.
      if (response && [400, 401, 403, 429].includes(response.status)) {
        const { error: releaseError } = await supabase.from("loan_line_reminders")
          .update({ reminder_claim: null }).eq("reminder_claim", claim);
        if (releaseError) throw releaseError;
      }
      if (response && [401, 403, 429].includes(response.status)) break;
    }
  }
  return { sent, failed };
}
