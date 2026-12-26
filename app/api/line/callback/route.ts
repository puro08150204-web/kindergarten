import { NextRequest, NextResponse } from "next/server";
import { get as httpsGet } from "node:https";
import { bindingCookie, lineConfig, lineResultKey, readBinding } from "@/lib/line";
import { getAdminSupabase } from "@/lib/supabase";
import { getDevice, newDevice, setDevice } from "@/lib/line-device";

function checkBotProfile(userId: string, authorization: string) {
  // Avoid Next.js fetch tracing for the endpoint whose path contains a user ID.
  return new Promise<{ status: number; sameUser: boolean }>((resolve, reject) => {
    const request = httpsGet("https://api.line.me/v2/bot/profile/" + encodeURIComponent(userId), {
      headers: { Authorization: authorization },
      signal: AbortSignal.timeout(5000)
    }, (response) => {
      const status = response.statusCode ?? 0;
      if (status !== 200) {
        response.resume();
        resolve({ status, sameUser: false });
        return;
      }
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { body += chunk; });
      response.on("error", reject);
      response.on("end", () => {
        try {
          resolve({ status, sameUser: JSON.parse(body).userId === userId });
        } catch {
          resolve({ status, sameUser: false });
        }
      });
    });
    request.on("error", reject);
  });
}

export async function GET(request: NextRequest) {
  const config = lineConfig();
  const params = request.nextUrl.searchParams;
  const binding = config && readBinding(request.cookies.get(bindingCookie)?.value ?? "", config.secret);
  const state = params.get("state");
  const resultKey = lineResultKey(state, binding?.purpose);
  const finish = (status: string, clear = false) => {
    const target = new URL("/?" + resultKey + "=" + status, config?.callback ?? request.url);
    const response = NextResponse.redirect(target);
    if (clear) response.cookies.set(bindingCookie, "", { path: "/api/line", maxAge: 0 });
    return response;
  };
  if (!config || !binding || binding.state !== state) return finish("expired");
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
    if (!profile.ok || !friendship.ok || typeof friendFlag !== "boolean") return finish("failed", true);
    const { userId } = await profile.json();
    if (typeof userId !== "string" || !/^U[a-f0-9]{32}$/i.test(userId)) return finish("failed", true);
    if (!friendFlag) {
      const botHeaders = { Authorization: "Bearer " + config.botToken };
      const bot = await fetch("https://api.line.me/v2/bot/info", { headers: botHeaders, cache: "no-store" });
      const matchesOfficialAccount = bot.ok && (await bot.json()).basicId === "@151wgocn";
      if (!matchesOfficialAccount) return finish("failed", true);

      const botProfile = await checkBotProfile(userId, botHeaders.Authorization);
      if (!botProfile.sameUser) return finish(botProfile.status === 404 ? "friend" : "failed");
    }
    const supabase = getAdminSupabase();
    if (binding.purpose === "reservation") {
      if (binding.ids.length !== 1) return finish("failed", true);
      const [bookId] = binding.ids;
      const { data: book, error: bookError } = await supabase.from("books").select("status")
        .eq("id", bookId).maybeSingle();
      if (bookError || !book) return finish("failed", true);
      if (book.status !== "已借出") return finish("available", true);
      const { error } = await supabase.from("book_reservations")
        .insert({ book_id: bookId, line_user_id: userId, status: "waiting" });
      if (error?.code === "23505") return finish("duplicate", true);
      if (error?.code === "P0001" && error.message === "line_reservation_book_available") {
        return finish("available", true);
      }
      return finish(error ? "failed" : "enabled", true);
    }

    if (binding.remember && !await getDevice(request)) {
      const device = newDevice();
      const { data, error } = await supabase.rpc("bind_line_device_loans", {
        loan_ids: binding.ids, device_key: device.key, verified_user: userId
      });
      if (error || data !== true) return finish("failed", true);
      const response = finish("remembered", true);
      setDevice(response, device.value);
      return response;
    }

    const { data, error } = await supabase.from("loan_line_reminders")
      .upsert(binding.ids.map((loan_id) => ({ loan_id, line_user_id: userId })),
        { onConflict: "loan_id", ignoreDuplicates: true }).select("loan_id");
    return finish(!error && data?.length === binding.ids.length ? "enabled" : "failed", true);
  } catch {
    return finish("failed", true);
  }
}
