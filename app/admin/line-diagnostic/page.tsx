"use client";

import { useRef, useState, type FormEvent } from "react";

const hex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

export default function LineDiagnostic() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [previewSent, setPreviewSent] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function openLine(payload: { salt: string; digest: string } | { mode: "reauthorize" }) {
    const response = await fetch("/api/admin/line-diagnostic", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    window.location.assign(result.url);
  }

  async function reauthorize() {
    setBusy(true);
    setError("");
    try {
      await openLine({ mode: "reauthorize" });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "無法啟動 LINE 授權。");
      setBusy(false);
    }
  }

  async function sendTest(officialPreview = false) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/admin/line-diagnostic", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: officialPreview ? "send-official-preview" : "send-test" })
      });
      const result = await response.json();
      if (!response.ok || result.sent !== true) throw new Error(result.error ?? "未能確認發送結果。");
      if (officialPreview) setPreviewSent(true);
      else setSent(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "未能確認發送結果。");
    } finally {
      setBusy(false);
    }
  }

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const id = input.current?.value.trim() ?? "";
    if (!/^U[a-fA-F0-9]{32}$/.test(id)) {
      setError("請填入 LINE Developers 的 Your user ID。");
      return;
    }
    form.reset();
    setBusy(true);
    setError("");
    try {
      const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
      const digest = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(salt + id))));
      await openLine({ salt, digest });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "無法啟動診斷。");
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto max-w-lg p-6">
      <h1 className="text-xl font-bold">LINE 測試借閱</h1>
      <button className="my-3 rounded bg-leaf p-2 text-white" disabled={busy} onClick={reauthorize}>
        用原本的測試借閱重新授權
      </button>
      <button className="my-3 block rounded border p-2" disabled={busy || sent} onClick={() => sendTest()}>
        發送一則 LINE 逾期測試提醒
      </button>
      {sent && <p role="status">LINE 已接受這則測試提醒。</p>}
      <button className="my-3 block rounded border p-2" disabled={busy || previewSent} onClick={() => sendTest(true)}>
        只發一則正式逾期提醒預覽
      </button>
      {previewSent && <p role="status">LINE 已接受這則正式內容預覽。</p>}
      {error && <p role="alert">{error}</p>}
      <p className="my-3">貼上 LINE Developers 的 Your user ID。原始值只在此分頁處理。</p>
      <form className="grid gap-3" onSubmit={start} autoComplete="off">
        <label className="grid gap-1">
          Your user ID
          <input className="rounded border p-2" ref={input} type="password" autoComplete="off" required />
        </label>
        <button className="rounded bg-leaf p-2 text-white" disabled={busy}>開始比對並前往 LINE 授權</button>
      </form>
    </main>
  );
}
