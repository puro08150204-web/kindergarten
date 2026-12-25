import { randomUUID } from "node:crypto";
import { createRenewalTicket, type RenewalKind } from "@/lib/line-renewal-ticket";
import { getAdminSupabase } from "@/lib/supabase";

const endpoint = "https://api.line.me/v2/bot/message";
const taiwanDate = new Intl.DateTimeFormat("zh-TW", {
  timeZone: "Asia/Taipei", month: "long", day: "numeric", weekday: "short"
});
const dayMs = 24 * 60 * 60 * 1000;
const taipeiOffsetMs = 8 * 60 * 60 * 1000;
const haltStatuses = [401, 403, 429];

type ReminderBook = { title: string; due_at: string };
type ReminderConfig = { botToken: string; callback: string; secret: string };

function formatReminderBooks(intro: string, books: ReminderBook[]) {
  const groups = new Map<string, string[]>();
  for (const book of books) {
    const date = taiwanDate.format(new Date(book.due_at));
    const titles = groups.get(date) ?? [];
    titles.push("・" + book.title);
    groups.set(date, titles);
  }
  const lines = Array.from(groups, ([date, titles]) => "應還日 " + date + "\n" + titles.join("\n"));
  const fullText = intro + "\n\n" + lines.join("\n\n");
  return fullText.length > 4900 ? fullText.slice(0, 4800).replace(/[\uD800-\uDBFF]$/, "") + "\n…請查看還書清單。" : fullText;
}

export function formatLineOverdueReminder(books: ReminderBook[]) {
  return formatReminderBooks("借書逾期提醒\n請儘速歸還，如未閱讀完畢，請按續借。", books);
}

export function formatLineDueSoonReminder(books: ReminderBook[]) {
  return formatReminderBooks("借書即將到期提醒\n3 天後到期，共 " + books.length + " 本。", books);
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

export function pushLineReminder(
  headers: { Authorization: string },
  user: string,
  message: string,
  claim: string,
  renewalUrl?: string,
  kind: RenewalKind = "overdue"
) {
  const heading = kind === "due-soon" ? "借書即將到期提醒" : "借書逾期提醒";
  const returnUrl = renewalUrl ? new URL(renewalUrl) : null;
  if (returnUrl) {
    const fragment = new URLSearchParams(returnUrl.hash.slice(1));
    fragment.set("view", "return");
    returnUrl.hash = fragment.toString();
  }
  const lineMessage = renewalUrl ? {
    type: "flex",
    altText: kind === "due-soon" ? "借書即將到期提醒｜3 天後到期，可按續借。" :
      "借書逾期提醒｜請儘速歸還，如未閱讀完畢，請按續借。",
    contents: {
      type: "bubble",
      body: {
        type: "box", layout: "vertical", spacing: "md",
        contents: [
          { type: "text", text: heading, weight: "bold", size: "lg", wrap: true },
          { type: "text", text: message.slice(heading.length + 1), wrap: true, size: "sm" }
        ]
      },
      footer: {
        type: "box", layout: "vertical", spacing: "sm",
        contents: [
          { type: "button", style: "primary", color: "#28664B", height: "sm",
            action: { type: "uri", label: "選書續借 30 天", uri: renewalUrl } },
          { type: "button", style: "secondary", height: "sm",
            action: { type: "uri", label: "查看還書清單", uri: returnUrl?.href } }
        ]
      }
    }
  } : { type: "text", text: message };
  return fetch(endpoint + "/push", {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json", "X-Line-Retry-Key": claim },
    body: JSON.stringify({ to: user, messages: [lineMessage] }),
    signal: AbortSignal.timeout(5000)
  }).catch(() => null);
}

async function sendReminderBatch(
  supabase: ReturnType<typeof getAdminSupabase>,
  config: ReminderConfig,
  users: string[],
  kind: RenewalKind,
  limit: number,
  deadline: number
) {
  const headers = { Authorization: "Bearer " + config.botToken };
  const overdue = kind === "overdue";
  const claimProcedure = overdue ? "claim_line_reminder" : "claim_line_due_soon_reminder";
  let sent = 0;
  let failed = 0;
  let halted = false;
  for (const user of users) {
    if (sent + failed >= limit || Date.now() >= deadline) break;
    const claim = randomUUID();
    const { data: books, error: claimError } = await supabase.rpc(claimProcedure, {
      target_user: user, claim_id: claim
    });
    if (claimError) throw claimError;
    if (!books?.length) continue;

    const renewalPage = new URL("/line/renew", config.callback);
    renewalPage.hash = new URLSearchParams({ ticket: createRenewalTicket(claim, config.secret, kind) }).toString();
    const message = overdue ? formatLineOverdueReminder(books) : formatLineDueSoonReminder(books);
    const response = await pushLineReminder(headers, user, message, claim, renewalPage.href, kind);
    if (response?.ok) {
      sent++;
    } else {
      failed++;
      // Only release explicit rejections. An interrupted request may have been accepted.
      if (response && (response.status === 400 || haltStatuses.includes(response.status))) {
        const { error: releaseError } = await supabase.from("loan_line_reminders")
          .update(overdue ? { reminder_claim: null } : { due_soon_for: null, due_soon_claim: null })
          .eq(overdue ? "reminder_claim" : "due_soon_claim", claim);
        if (releaseError) throw releaseError;
      }
      if (response && haltStatuses.includes(response.status)) {
        halted = true;
        break;
      }
    }
  }
  return { sent, failed, halted };
}

async function dueSoonRecipients(supabase: ReturnType<typeof getAdminSupabase>, limit: number, deadline: number) {
  // Taipei uses UTC+8 year-round. Shift to its calendar before finding midnight three dates ahead.
  const day = Math.floor((Date.now() + taipeiOffsetMs) / dayMs) + 3;
  const start = new Date(day * dayMs - taipeiOffsetMs);
  const end = new Date(start.getTime() + dayMs);
  const users = new Set<string>();
  const pageSize = 500;
  for (let offset = 0; users.size < limit && Date.now() < deadline; offset += pageSize) {
    const { data, error } = await supabase.from("loan_line_reminders")
      .select("line_user_id, due_soon_for, loans!inner(due_at, returned_at)")
      .is("loans.returned_at", null)
      .gte("loans.due_at", start.toISOString()).lt("loans.due_at", end.toISOString())
      .order("loan_id").range(offset, offset + pageSize - 1);
    if (error) throw error;
    for (const row of data) {
      const loan = Array.isArray(row.loans) ? row.loans[0] : row.loans;
      if (loan && row.due_soon_for !== loan.due_at) users.add(row.line_user_id);
      if (users.size >= limit) break;
    }
    if (data.length < pageSize) break;
  }
  return [...users];
}

export async function sendLineReminders(config: ReminderConfig) {
  const supabase = getAdminSupabase();
  const headers = { Authorization: "Bearer " + config.botToken };
  const remaining = await remainingFreeLineMessages(headers);
  if (!remaining) return { sent: 0, failed: 0, dueSoon: { sent: 0, failed: 0 }, skipped: "quota" };

  const { data, error } = await supabase.from("loan_line_reminders")
    .select("line_user_id, loans!inner(due_at, returned_at)")
    .is("reminder_claim", null).is("loans.returned_at", null)
    .lt("loans.due_at", new Date().toISOString())
    .order("loan_id").limit(1000);
  if (error) throw error;
  const users = [...new Set(data.map((row) => row.line_user_id))];
  const deadline = Date.now() + 35_000;
  const { sent, failed, halted } = await sendReminderBatch(supabase, config, users, "overdue", remaining, deadline);
  const dueSoonLimit = remaining - sent - failed;
  if (halted || dueSoonLimit <= 0 || Date.now() >= deadline) {
    return { sent, failed, dueSoon: { sent: 0, failed: 0 } };
  }

  const dueSoonUsers = await dueSoonRecipients(supabase, dueSoonLimit, deadline);
  const dueSoon = await sendReminderBatch(supabase, config, dueSoonUsers, "due-soon", dueSoonLimit, deadline);
  return { sent, failed, dueSoon: { sent: dueSoon.sent, failed: dueSoon.failed } };
}
