import { NextRequest, NextResponse } from "next/server";
import { deviceKey, getDevice, refreshDevice, setDevice } from "@/lib/line-device";
import { lineConfig } from "@/lib/line";
import { getAdminSupabase } from "@/lib/supabase";

const options = { headers: { "Cache-Control": "private, no-store" } };

export async function GET(request: NextRequest) {
  try {
    const active = Boolean(lineConfig() && await getDevice(request));
    const response = NextResponse.json({ active }, options);
    if (active) refreshDevice(request, response);
    return response;
  } catch {
    return NextResponse.json({ error: "無法確認提醒設定。" }, { status: 503 });
  }
}

export async function POST(request: NextRequest) {
  const config = lineConfig();
  const key = deviceKey(request);
  if (!key || !config || request.headers.get("origin") !== new URL(config.callback).origin) {
    return NextResponse.json({ error: "請重新開啟借書頁。" }, { status: 403 });
  }
  const { data, error } = await getAdminSupabase().rpc("stop_line_device_reminders", { device_key: key });
  if (error || !data) return NextResponse.json({ error: "無法確認關閉結果，請重新整理。" }, { status: 409 });
  const response = NextResponse.json({ active: false }, options);
  setDevice(response, "");
  return response;
}
