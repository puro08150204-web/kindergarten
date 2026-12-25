"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Button, Notice } from "@/components/ui";

type Loan = {
  id: string;
  title: string;
  due_at: string;
  canRenew: boolean;
  returned: boolean;
  renewal_due_at?: string;
  reason?: string;
  renewed?: boolean;
};

type LoanList = { loans: Loan[]; canReturn: boolean };
type LoadState = { loading: true } | LoanList | { error: string };

const date = new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", dateStyle: "short" });
const missingLink = "連結無法使用。請重新從 LINE 提醒開啟。";

async function sendRenewalRequest<T>(payload: { ticket: string; loanId?: string; returnLoanIds?: string[] }, signal?: AbortSignal): Promise<T> {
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
  const [returnView, setReturnView] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [returning, setReturning] = useState(false);
  const [notice, setNotice] = useState<{text: string; error: boolean} | null>(null);
  const [renewalError, setRenewalError] = useState<{ loanId: string; message: string } | null>(null);

  useEffect(() => {
    if (!ticketRef.current) {
      const fragment = new URLSearchParams(window.location.hash.slice(1));
      ticketRef.current = fragment.get("ticket");
      setReturnView(fragment.get("view") === "return");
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
        const list = await sendRenewalRequest<LoanList>({ ticket }, abort.signal);
        if (!Array.isArray(list.loans)) throw new Error("無法讀取這則提醒的借閱資料。");
        if (!abort.signal.aborted) setState(list);
      } catch (error) {
        if (!abort.signal.aborted) setState({ error: error instanceof Error ? error.message : missingLink });
      }
    }
    void loadLoans(ticket);
    return () => abort.abort();
  }, []);

  async function returnBooks() {
    const ticket = ticketRef.current;
    if (!ticket || pendingRef.current || !selected.length) return;
    pendingRef.current = true;
    setReturning(true);
    setNotice(null);
    try {
      const result = await sendRenewalRequest<{ ok: boolean; returnedIds: string[]; notification_errors: string[] }>({
        ticket, returnLoanIds: selected
      });
      if (!result.ok || result.returnedIds.length !== selected.length) throw new Error("請重新確認還書清單。");
      setState(current => "loans" in current ? {
        ...current,
        loans: current.loans.map(loan => result.returnedIds.includes(loan.id)
          ? { ...loan, returned: true, canRenew: false } : loan)
      } : current);
      setSelected([]);
      const warning = result.notification_errors.length > 0;
      setNotice({ text: `已歸還 ${result.returnedIds.length} 本書。` +
        (warning ? "預約通知尚待確認。" : ""), error: warning });
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : "請重新確認還書清單。", error: true });
      setSelected([]);
      const latest = await sendRenewalRequest<LoanList>({ ticket }).catch(() => null);
      if (latest) setState(latest);
    } finally {
      pendingRef.current = false;
      setReturning(false);
    }
  }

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
          ...current,
          loans: current.loans.map((item) => item.id === loan.id
            ? { ...item, due_at: result.due_at, canRenew: false, renewed: true }
            : item)
        };
      });
    } catch (error) {
      setRenewalError({ loanId: loan.id, message: error instanceof Error ? error.message : "續借失敗，請稍後再試。" });
      const latest = await sendRenewalRequest<LoanList>({ ticket }).catch(() => null);
      if (latest) setState(latest);
    } finally {
      pendingRef.current = false;
      setPendingLoan(null);
    }
  }

  const showReturns = "loans" in state && state.canReturn && returnView;
  const hasBooks = "loans" in state && state.loans.some(loan => !loan.returned);
  const busy = returning || pendingLoan !== null;
  return (
    <main className="mx-auto flex w-full max-w-xl flex-col gap-5 px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-ink">{showReturns ? "還書清單" : "選擇要續借的書"}</h1>
        <Link className="tap inline-flex items-center rounded-md bg-white px-3 text-sm font-semibold text-ink shadow-soft" href="/">
          回借書系統
        </Link>
      </header>
      {"loading" in state && <p role="status" className="text-sm text-ink/75">讀取借閱資料中…</p>}
      {"error" in state && <div role="alert"><Notice tone="bad">{state.error}</Notice></div>}
      {notice && <div role="status"><Notice tone={notice.error ? "bad" : "good"}>{notice.text}</Notice></div>}
      {"loans" in state && (
        <>
          {hasBooks && <p className="text-sm text-ink/75">{showReturns ? "請勾選已放回書櫃的書。" : "可續借的書每本延長 30 天。"}</p>}
          <ul className="grid gap-3">
            {state.loans.map((loan) => (
              <li key={loan.id} className="grid gap-3 rounded-md bg-white p-4 shadow-soft">
                <h2 className="break-words font-semibold text-ink">{loan.title}</h2>
                {!loan.returned && <p className="text-sm text-ink/75">{loan.renewed ? "新應還日" : "應還日"} {date.format(new Date(loan.due_at))}</p>}
                {loan.returned ? <Notice>已歸還</Notice> : showReturns ? (
                  <label className="flex min-h-11 items-center gap-3">
                    <input className="h-5 w-5 accent-leaf" type="checkbox" disabled={busy}
                      checked={selected.includes(loan.id)} aria-label={loan.title + " 已放回書櫃"}
                      onChange={event => setSelected(event.target.checked ? [...selected, loan.id] : selected.filter(id => id !== loan.id))} />
                    已放回書櫃
                  </label>
                ) : loan.renewed ? <div role="status"><Notice>續借成功</Notice></div> :
                  loan.canRenew ? (
                    <Button
                      type="button"
                      className="w-full sm:w-fit"
                      disabled={pendingLoan !== null}
                      onClick={() => void renewLoan(loan)}
                    >
                      {pendingLoan === loan.id ? "續借中…" : "續借至 " + date.format(new Date(loan.renewal_due_at!))}
                    </Button>
                  ) : <p className="text-sm text-ink/75">{loan.reason || "這筆借閱目前無法續借。"}</p>}
                {!showReturns && renewalError?.loanId === loan.id && (
                  <div role="alert"><Notice tone="bad">{renewalError.message}</Notice></div>
                )}
              </li>
            ))}
          </ul>
          {showReturns && hasBooks && (
            <Button disabled={busy || !selected.length} onClick={returnBooks}>
              {returning ? "還書中…" : selected.length ? `確認歸還 ${selected.length} 本` : "確認還書"}
            </Button>
          )}
          {state.canReturn && hasBooks && (
            <Button variant="secondary" disabled={busy} onClick={() => {
              setReturnView(!showReturns);
              setSelected([]);
              setNotice(null);
            }}>
              {showReturns ? "查看續借選項" : "查看還書清單"}
            </Button>
          )}
        </>
      )}
    </main>
  );
}
