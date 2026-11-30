import { NextRequest, NextResponse } from "next/server";
import { bindingCookie, lineConfig, readBinding } from "@/lib/line";
import { getAdminSupabase } from "@/lib/supabase";

export async function GET(request: NextRequest) {
  const config = lineConfig();
  const params = request.nextUrl.searchParams;
  const finish = (status: string, clear = false) => {
    const response = NextResponse.redirect(new URL("/?lineReminder=" + status, config?.callback ?? request.url));
    if (clear) response.cookies.set(bindingCookie, "", { path: "/api/line", maxAge: 0 });
    return response;
  };
  const binding = config && readBinding(request.cookies.get(bindingCookie)?.value ?? "", config.secret);
  if (!config || !binding || binding.state !== params.get("state")) return finish("expired");
  const code = params.get("code");
  if (!code) return finish("cancelled", true);
  try {
    const tokenResponse = await fetch("https://api.line.me/oauth2/v2.1/token", {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "authorization_code", code, redirect_uri: config.callback,
        client_id: config.id, client_secret: config.secret
      })
    });
    if (!tokenResponse.ok) return finish("failed", true);
    const { access_token } = await tokenResponse.json();
    const headers = { Authorization: "Bearer " + access_token };
    const [profile, friendship] = await Promise.all([
      fetch("https://api.line.me/v2/profile", { headers }),
      fetch("https://api.line.me/friendship/v1/status", { headers })
    ]);
    const friendshipBody = friendship.ok ? await friendship.json().catch(() => undefined) : undefined;
    const friendFlag = friendshipBody?.friendFlag;
    console.info("[line-binding] friendship check", {
      status: friendship.status,
      friendFlag: typeof friendFlag === "boolean" ? friendFlag : "missing"
    });
    if (!profile.ok || !friendship.ok || typeof friendFlag !== "boolean") return finish("failed", true);
    if (!friendFlag) return finish("friend");
    const { userId } = await profile.json();
    if (typeof userId !== "string" || !/^U[a-f0-9]{32}$/i.test(userId)) return finish("failed", true);
    const { data, error } = await getAdminSupabase().from("loan_line_reminders")
      .upsert(binding.ids.map((loan_id) => ({ loan_id, line_user_id: userId })),
        { onConflict: "loan_id", ignoreDuplicates: true }).select("loan_id");
    return finish(!error && data?.length === binding.ids.length ? "enabled" : "failed", true);
  } catch {
    return finish("failed", true);
  }
}
