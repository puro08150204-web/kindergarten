import { NextRequest, NextResponse } from "next/server";
import { bindingCookie, lineConfig, readBinding } from "@/lib/line";

export function GET(request: NextRequest) {
  const config = lineConfig();
  const binding = config && readBinding(request.cookies.get(bindingCookie)?.value ?? "", config.secret);
  const params = request.nextUrl.searchParams;
  const retry = params.get("retry") === "1";
  if (!config || !binding || (!retry && binding.state !== params.get("state"))) {
    return NextResponse.redirect(new URL("/?lineReminder=expired", config?.callback ?? request.url));
  }
  const url = new URL("https://access.line.me/oauth2/v2.1/authorize");
  url.search = new URLSearchParams({
    response_type: "code", client_id: config.id, redirect_uri: config.callback,
    state: binding.state, scope: "profile", bot_prompt: "aggressive"
  }).toString();
  if (retry || params.get("consent") === "1") url.searchParams.set("prompt", "consent");
  return NextResponse.redirect(url);
}
