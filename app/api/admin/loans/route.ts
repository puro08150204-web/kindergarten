import { NextRequest, NextResponse } from "next/server";
import { demoLoans } from "@/lib/demo-data";
import { isOverdue } from "@/lib/dates";
import { isMissingSupabaseConfig, serverError } from "@/lib/errors";
import { getAdminSupabase } from "@/lib/supabase";

const loanFields = "*, books(*), borrowers(*)";
const responseOptions = { headers: { "Cache-Control": "private, no-store" } };

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const mode = searchParams.get("mode") || "active";
    const supabase = getAdminSupabase();

    function queryLoans<Fields extends string>(fields: Fields) {
      const query = supabase.from("loans").select(fields).order("borrowed_at", { ascending: false });
      return mode === "all" ? query : query.is("returned_at", null);
    }

    const { data, error } = await queryLoans(`${loanFields}, line_binding:loan_line_reminders(enabled)`);
    const missingBindingRelation = error?.code === "PGRST200" && error.message.includes("loan_line_reminders");
    if (error && !missingBindingRelation) throw error;

    let loanRows = (data ?? []).map(({ line_binding, ...loan }) => ({
      ...loan,
      line_reminder_enabled: Boolean((Array.isArray(line_binding) ? line_binding[0] : line_binding)?.enabled)
    }));
    if (missingBindingRelation) {
      const { data: fallback, error: fallbackError } = await queryLoans(loanFields);
      if (fallbackError) throw fallbackError;
      loanRows = (fallback ?? []).map((loan) => ({ ...loan, line_reminder_enabled: null }));
    }

    const loans = loanRows
      .map((loan) => ({
        ...loan,
        loan_status: loan.returned_at ? "已歸還" : isOverdue(loan.due_at, loan.returned_at) ? "逾期" : "借閱中"
      }))
      .filter((loan) => (mode === "overdue" ? loan.loan_status === "逾期" : true));

    return NextResponse.json({ loans }, responseOptions);
  } catch (error) {
    if (isMissingSupabaseConfig(error)) {
      const mode = new URL(request.url).searchParams.get("mode") || "active";
      const loans = demoLoans.filter((loan) => (mode === "overdue" ? loan.loan_status === "逾期" : true))
        .map((loan) => ({ ...loan, line_reminder_enabled: null }));
      return NextResponse.json({ loans, setupRequired: true }, responseOptions);
    }
    return serverError(error);
  }
}
