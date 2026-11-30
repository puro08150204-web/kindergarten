"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button, Notice } from "@/components/ui";

type Loan = {
  id: string;
  title: string;
  due_at: string;
  canRenew: boolean;
  reason?: string;
  renewed?: boolean;
};

type LoadState = { loading: true } | { loans: Loan[] } | { error: string };

const date = new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", dateStyle: "short" });
const missingLink = "續借連結無法使用。請重新從 LINE 提醒開啟。";

async function sendRenewalRequest<T>(payload: { ticket: string; loanId?: string }, signal?: AbortSignal): Promise<T> {
  const response = await fetch("/api/line/renew", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    throw new Error(typeof result?.error === "string" ? result.error : "目前無法連線，請稍後再試。");
  }
  return result;
}

export default function LineRenewPage() {
  const ticketRef = useRef<string | null>(null);
  const pendingRef = useRef(false);
  const [state, setState] = useState<LoadState>({ loading: true });
  const [pendingLoan, setPendingLoan] = useState<string | null>(null);
  const [renewalError, setRenewalError] = useState<{ loanId: string; message: string } | null>(null);

  useEffect(() => {
    if (!ticketRef.current) {
      ticketRef.current = new URLSearchParams(window.location.hash.slice(1)).get("ticket");
      if (ticketRef.current) {
        window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
      }
    }
    const ticket = ticketRef.current;
    if (!ticket) {
      setState({ error: missingLink });
      return;
    }

    const abort = new AbortController();
    async function loadLoans(ticket: string) {
      try {
        const { loans } = await sendRenewalRequest<{ loans: Loan[] }>({ ticket }, abort.signal);
        if (!Array.isArray(loans)) throw new Error("無法讀取這則提醒的借閱資料。");
        if (!abort.signal.aborted) setState({ loans });
      } catch (error) {
        if (!abort.signal.aborted) setState({ error: error instanceof Error ? error.message : missingLink });
      }
    }
    void loadLoans(ticket);
    return () => abort.abort();
  }, []);

  async function renewLoan(loan: Loan) {
    const ticket = ticketRef.current;
    if (!ticket || pendingRef.current || !loan.canRenew) return;

    pendingRef.current = true;
    setPendingLoan(loan.id);
    setRenewalError(null);
    try {
      const result = await sendRenewalRequest<{ ok: true; due_at: string }>({ ticket, loanId: loan.id });
      if (!result.ok || !result.due_at) throw new Error("未能確認續借結果，請重新從 LINE 提醒開啟查看。");
      setState((current) => {
        if (!("loans" in current)) return current;
        return {
          loans: current.loans.map((item) => item.id === loan.id
            ? { ...item, due_at: result.due_at, canRenew: false, renewed: true }
            : item)
        };
      });
    } catch (error) {
      setRenewalError({ loanId: loan.id, message: error instanceof Error ? error.message : "續借失敗，請稍後再試。" });
    } finally {
      pendingRef.current = false;
      setPendingLoan(null);
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-5 px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-ink">書籍續借</h1>
        <Link className="tap inline-flex items-center rounded-md bg-white px-3 text-sm font-semibold text-ink shadow-soft" href="/">
          回借書系統
        </Link>
      </header>
      {"loading" in state && <p role="status" className="text-sm text-ink/75">讀取借閱資料中…</p>}
      {"error" in state && <div role="alert"><Notice tone="bad">{state.error}</Notice></div>}
      {"loans" in state && (
        state.loans.length === 0 ? <p role="status">這則提醒沒有可續借的借閱紀錄。</p> :
          <ul className="grid gap-3">
            {state.loans.map((loan) => (
              <li key={loan.id} className="grid gap-3 rounded-md bg-white p-4 shadow-soft">
                <h2 className="break-words font-semibold text-ink">{loan.title}</h2>
                <p className="text-sm text-ink/75">應還日期 {date.format(new Date(loan.due_at))}</p>
                {loan.renewed ? <div role="status"><Notice>續借成功</Notice></div> :
                  loan.canRenew ? (
                    <Button
                      type="button"
                      className="w-full sm:w-fit"
                      disabled={pendingLoan !== null}
                      onClick={() => void renewLoan(loan)}
                    >
                      {pendingLoan === loan.id ? "續借中…" : "續借 30 天"}
                    </Button>
                  ) : <p className="text-sm text-ink/75">{loan.reason || "這筆借閱目前無法續借。"}</p>}
                {renewalError?.loanId === loan.id && (
                  <div role="alert"><Notice tone="bad">{renewalError.message}</Notice></div>
                )}
              </li>
            ))}
          </ul>
      )}
    </main>
  );
}
