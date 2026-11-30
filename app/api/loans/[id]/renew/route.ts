import { NextRequest, NextResponse } from "next/server";
import { badRequest, serverError } from "@/lib/errors";
import { renewLoan } from "@/lib/loan-renewal";
import { getAdminSupabase } from "@/lib/supabase";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(_request: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    const supabase = getAdminSupabase();
    const { data: loan, error: loanError } = await supabase
      .from("loans")
      .select("id,book_id,due_at,returned_at")
      .eq("id", id)
      .single();

    if (loanError) throw loanError;
    const result = await renewLoan(supabase, loan);
    return result.ok ? NextResponse.json(result) : badRequest(result.error, 409);
  } catch (error) {
    return serverError(error);
  }
}
