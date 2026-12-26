import { NextRequest, NextResponse } from "next/server";
import { bindingCookie, bindingTicket, lineConfig, lineResultKey, readBinding } from "@/lib/line";

export function GET(request: NextRequest) {
  const config = lineConfig();
  const binding = config && readBinding(request.cookies.get(bindingCookie)?.value ?? "", config.secret);
  const params = request.nextUrl.searchParams;
  const retry = params.get("retry") === "1";
  const state = params.get("state");
  if (!config || !binding || (!retry && binding.state !== state)) {
    const flow = params.get("flow") === "reservation" ? "reservation" : binding?.purpose;
    return NextResponse.redirect(new URL("/?" + lineResultKey(state, flow) + "=expired", config?.callback ?? request.url));
  }
  const url = new URL("https://access.line.me/oauth2/v2.1/authorize");
  const remember = !retry && binding.purpose === "loan" && params.get("remember") === "1";
  const remembered = remember ? bindingTicket(binding.ids, config.secret, "loan", true) : null;
  url.search = new URLSearchParams({
    response_type: "code", client_id: config.id, redirect_uri: config.callback,
    state: remembered?.state ?? binding.state, scope: "profile", bot_prompt: "aggressive"
  }).toString();
  if (retry || binding.purpose === "reservation") url.searchParams.set("prompt", "consent");
  const response = NextResponse.redirect(url);
  if (remembered) response.cookies.set(bindingCookie, remembered.ticket, {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/api/line", maxAge: 600
  });
  return response;
}
