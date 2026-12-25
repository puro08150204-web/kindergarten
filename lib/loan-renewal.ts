import type { getAdminSupabase } from "@/lib/supabase";

type Supabase = ReturnType<typeof getAdminSupabase>;
type RenewableLoan = { id: string; book_id: string; due_at: string; returned_at: string | null };

const renewalDays = 30;

export function renewedDueDate(dueAt: string) {
  const baseTime = Math.max(Date.now(), new Date(dueAt).getTime());
  return new Date(baseTime + renewalDays * 24 * 60 * 60 * 1000).toISOString();
}

export async function renewalBlockReason(supabase: Supabase, loan: RenewableLoan, overdueOnly = false) {
  if (loan.returned_at) return "這筆借閱已歸還，無法續借。";
  if (overdueOnly && new Date(loan.due_at).getTime() >= Date.now()) {
    return "這筆借閱目前未逾期，無法從此連結續借。";
  }

  const { count, error } = await supabase.from("book_reservations")
    .select("id", { count: "exact", head: true })
    .eq("book_id", loan.book_id)
    .not("line_user_id", "is", null)
    .eq("status", "waiting");
  if (error) throw error;
  return (count ?? 0) > 0 ? "這本書已有人預約，無法續借。" : null;
}

export async function renewLoan(supabase: Supabase, loan: RenewableLoan, overdueOnly = false) {
  const reason = await renewalBlockReason(supabase, loan, overdueOnly);
  if (reason) return { ok: false, error: reason } as const;

  const dueAt = renewedDueDate(loan.due_at);
  const { data, error } = await supabase.from("loans")
    .update({ due_at: dueAt })
    .eq("id", loan.id)
    .eq("due_at", loan.due_at)
    .is("returned_at", null)
    .select("due_at")
    .maybeSingle();
  if (error) throw error;
  if (!data) return { ok: false, error: "借閱狀態已變更，請重新查看。" } as const;
  return { ok: true, due_at: data.due_at } as const;
}
