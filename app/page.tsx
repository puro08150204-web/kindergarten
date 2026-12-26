"use client";

import { Bell, BookOpen, CalendarPlus, Camera, Check, ChevronDown, ClipboardList, RefreshCw, RotateCcw, Search, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, Field, Notice, inputClass } from "@/components/ui";
import { formatTaiwanDate } from "@/lib/dates";
import { borrowerTypes } from "@/lib/borrowers";
import { loanCalendar, taipeiDueDate } from "@/lib/loan-calendar";
import type { Book, LoanWithComputedStatus } from "@/lib/types";

type Message = { tone: "good" | "bad"; text: string } | null;
const bookStages = ["幼兒階段", "國小階段", "國高中階段"];
const pageSize = 20;

type BorrowSuccess = {
  dueDate: string | null;
  titles: string[];
  lineBindingUrl: string | null;
  lineEnabled: boolean;
} | null;

const reminderTiming = "每次到期前 3 天提醒一次。";

function BorrowReceipt({ receipt, canRemember }: { receipt: NonNullable<BorrowSuccess>; canRemember: boolean }) {
  const { dueDate, titles, lineBindingUrl } = receipt;
  const [remember, setRemember] = useState(false);
  const [calendarUrl, setCalendarUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!dueDate) return;
    const calendar = new Blob([loanCalendar(dueDate, titles)], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(calendar);
    setCalendarUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [dueDate, titles]);

  return (
    <section className="mt-3 grid gap-4 rounded-md bg-white p-5 shadow-soft" aria-label="借閱明細">
      <div role="status" className="grid gap-2">
        <h2 className="flex items-center gap-2 text-lg font-bold text-leaf">
          <Check size={20} aria-hidden="true" />借閱成功
        </h2>
        {dueDate && (
          <p className="flex flex-wrap items-baseline gap-x-3 text-sm font-medium text-ink/70">
            應還日期
            <time dateTime={dueDate} className="text-3xl font-bold tabular-nums text-ink">
              {dueDate.replace(/-/g, "/")}
            </time>
          </p>
        )}
        <ul className="grid gap-1 text-sm text-ink">
          {titles.map((title, index) => <li key={index} className="break-words">{title}</li>)}
        </ul>
      </div>
      {receipt.lineEnabled && <Notice>已自動開啟 LINE 還書提醒。{reminderTiming}</Notice>}
      {lineBindingUrl && (
        <div className="grid gap-2 border-t border-ink/10 pt-4">
          {canRemember && (
            <label className="flex items-center gap-3 py-2 text-sm">
              <input type="checkbox" className="h-5 w-5 shrink-0 accent-leaf" checked={remember}
                onChange={event => setRemember(event.target.checked)} />
              記住此裝置，之後借書自動開啟提醒（限個人裝置）
            </label>
          )}
          <a className="tap inline-flex items-center justify-center gap-2 rounded-md bg-leaf px-4 py-3 font-semibold text-white" href={lineBindingUrl + (remember && canRemember ? "&remember=1" : "")}>
            <Bell size={18} aria-hidden="true" />開啟 LINE 還書提醒（選填）
          </a>
          <p className="text-sm text-ink/70">{reminderTiming}</p>
        </div>
      )}
      {calendarUrl && (
        <div className="grid gap-2">
          <a className="tap inline-flex items-center justify-center gap-2 rounded-md border border-ink/15 px-4 py-2 text-sm font-semibold text-ink" href={calendarUrl} download="book-return.ics">
            <CalendarPlus size={18} aria-hidden="true" />加入手機行事曆
          </a>
          <p className="text-sm text-ink/70">下載後開啟檔案，將應還日期加入行事曆。</p>
        </div>
      )}
    </section>
  );
}

type BarcodeDetectorConstructor = new (options?: { formats?: string[] }) => {
  detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
};

type Html5QrcodeScanner = {
  start: (
    cameraConfig: { facingMode: string } | { deviceId: { exact: string } },
    config: {
      fps: number;
      qrbox?: { width: number; height: number };
      aspectRatio?: number;
      disableFlip?: boolean;
      formatsToSupport?: number[];
      experimentalFeatures?: { useBarCodeDetectorIfSupported?: boolean };
    },
    onSuccess: (decodedText: string) => void,
    onError?: () => void
  ) => Promise<void>;
  stop: () => Promise<void>;
  clear: () => Promise<void>;
};

type Html5QrcodeConstructor = new (elementId: string) => Html5QrcodeScanner;

declare global {
  interface Window {
    BarcodeDetector?: BarcodeDetectorConstructor;
    Html5Qrcode?: Html5QrcodeConstructor;
    Html5QrcodeSupportedFormats?: {
      QR_CODE?: number;
    };
  }
}

function BookCover({ book, size = "normal" }: { book?: Book | null; size?: "normal" | "small" }) {
  const sizeClass = size === "small" ? "h-16 w-11" : "h-20 w-14";

  return (
    <div className={`flex ${sizeClass} shrink-0 items-center justify-center overflow-hidden rounded-md border border-ink/10 bg-ink/5`}>
      {book?.cover_image_url ? (
        <img alt={`${book.title}封面`} className="h-full w-full object-cover" src={book.cover_image_url} />
      ) : (
        <BookOpen className="text-ink/30" size={size === "small" ? 18 : 22} />
      )}
    </div>
  );
}

function normalizeScannedCode(value: string) {
  const text = value.trim();
  if (!text) return "";

  try {
    const url = new URL(text);
    return url.searchParams.get("book_code") || url.searchParams.get("code") || url.hash.replace(/^#/, "") || url.pathname.split("/").filter(Boolean).pop() || text;
  } catch {
    return text;
  }
}

function loadHtml5Qrcode() {
  if (window.Html5Qrcode) return Promise.resolve();

  return new Promise<void>((resolve, reject) => {
    const existingScript = document.querySelector<HTMLScriptElement>('script[data-scanner="html5-qrcode"]');
    if (existingScript) {
      existingScript.addEventListener("load", () => resolve(), { once: true });
      existingScript.addEventListener("error", () => reject(new Error("scanner load failed")), { once: true });
      return;
    }

    const script = document.createElement("script");
    script.src = "https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js";
    script.async = true;
    script.dataset.scanner = "html5-qrcode";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("scanner load failed"));
    document.body.appendChild(script);
  });
}

function BookScanner({
  onScan,
  onClose
}: {
  onScan: (code: string) => void;
  onClose: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const html5ScannerRef = useRef<Html5QrcodeScanner | null>(null);
  const scannedRef = useRef(false);
  const [manualCode, setManualCode] = useState("");
  const [scannerMode, setScannerMode] = useState<"html5" | "native">("html5");
  const [scannerMessage, setScannerMessage] = useState("請將書上的 QR Code 對準畫面中央");

  useEffect(() => {
    let active = true;
    let frameId = 0;

    async function startNativeScanner() {
      setScannerMode("native");
      if (!window.BarcodeDetector) {
        setScannerMessage("這台手機瀏覽器不支援網頁掃描，請改用搜尋或手動選書。");
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }

        const detector = new window.BarcodeDetector({
          formats: ["qr_code", "ean_13", "code_128", "code_39"]
        });

        async function scanFrame() {
          if (!active || !videoRef.current) return;
          try {
            const results = await detector.detect(videoRef.current);
            const rawValue = results[0]?.rawValue;
            if (rawValue) {
              scannedRef.current = true;
              onScan(normalizeScannedCode(rawValue));
              return;
            }
          } catch {
            setScannerMessage("掃描中，請靠近一點或讓 QR Code 更清楚。");
          }
          frameId = window.requestAnimationFrame(scanFrame);
        }

        frameId = window.requestAnimationFrame(scanFrame);
      } catch {
        setScannerMessage("無法開啟相機，請確認已允許相機權限。");
      }
    }

    async function startScanner() {
      try {
        await loadHtml5Qrcode();
        if (!active || !window.Html5Qrcode) return;

        const scanner = new window.Html5Qrcode("book-scanner-reader");
        html5ScannerRef.current = scanner;
        setScannerMode("html5");
        const qrFormat = window.Html5QrcodeSupportedFormats?.QR_CODE ?? 0;
        await scanner.start(
          { facingMode: "environment" },
          {
            fps: 15,
            disableFlip: true,
            formatsToSupport: [qrFormat],
            experimentalFeatures: { useBarCodeDetectorIfSupported: true }
          },
          (decodedText) => {
            if (scannedRef.current) return;
            scannedRef.current = true;
            onScan(normalizeScannedCode(decodedText));
          }
        );
        setScannerMessage("請讓 QR Code 保持清楚，稍微拉遠一點，系統會自動辨識");
      } catch {
        setScannerMessage("正在嘗試使用手機原生掃描器。");
        await startNativeScanner();
      }
    }

    startScanner();

    return () => {
      active = false;
      if (frameId) window.cancelAnimationFrame(frameId);
      streamRef.current?.getTracks().forEach((track) => track.stop());
      html5ScannerRef.current?.stop().then(() => html5ScannerRef.current?.clear()).catch(() => undefined);
    };
  }, [onScan]);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink/70 px-3 py-4">
      <div className="grid max-h-[96vh] w-full max-w-md gap-3 overflow-y-auto rounded-md bg-white p-4 shadow-soft">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-ink">掃描書籍</h2>
          <button className="tap rounded-md border border-ink/10 p-2 text-ink" aria-label="關閉掃描" onClick={onClose}>
            <X size={20} />
          </button>
        </div>
        <div className="overflow-hidden rounded-md bg-ink">
          <div id="book-scanner-reader" className={scannerMode === "html5" ? "min-h-[380px] w-full [&_video]:min-h-[380px] [&_video]:object-cover" : "hidden"} />
          <video ref={videoRef} className={scannerMode === "native" ? "aspect-[3/4] w-full object-cover" : "hidden"} playsInline muted />
        </div>
        <p className="text-sm font-medium text-ink/70">{scannerMessage}</p>
        <div className="grid gap-2 rounded-md bg-sky/[0.35] p-3">
          <Field label="掃不到時可輸入索書編號">
            <input
              className={inputClass}
              value={manualCode}
              placeholder="例如 B005_01"
              onChange={(event) => setManualCode(event.target.value)}
            />
          </Field>
          <Button disabled={!manualCode.trim()} onClick={() => onScan(normalizeScannedCode(manualCode))}>
            加入這本書
          </Button>
        </div>
        <Button variant="secondary" onClick={onClose}>
          取消掃描
        </Button>
      </div>
    </div>
  );
}

export default function HomePage() {
  const [tab, setTab] = useState<"catalog" | "borrow" | "return" | "publicLoans">("borrow");
  const [books, setBooks] = useState<Book[]>([]);
  const [catalogBooks, setCatalogBooks] = useState<Book[]>([]);
  const [publicLoans, setPublicLoans] = useState<LoanWithComputedStatus[]>([]);
  const [publicLoanMode, setPublicLoanMode] = useState<"active" | "overdue">("active");
  const [categories, setCategories] = useState<string[]>(bookStages);
  const [query, setQuery] = useState("");
  const [catalogQuery, setCatalogQuery] = useState("");
  const [stage, setStage] = useState("");
  const [catalogStage, setCatalogStage] = useState("");
  const [catalogPage, setCatalogPage] = useState(1);
  const [borrowPage, setBorrowPage] = useState(1);
  const [expandedBookIds, setExpandedBookIds] = useState<string[]>([]);
  const [selectedBookIds, setSelectedBookIds] = useState<string[]>([]);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [borrowPanelOpen, setBorrowPanelOpen] = useState(false);
  const [borrower, setBorrower] = useState({
    borrower_last_name: "",
    borrower_line_id: "",
    borrower_type: "",
    child_class: ""
  });
  const [returnBorrowerName, setReturnBorrowerName] = useState("");
  const [returnLoans, setReturnLoans] = useState<LoanWithComputedStatus[]>([]);
  const [selectedLoanIds, setSelectedLoanIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const [borrowSuccess, setBorrowSuccess] = useState<BorrowSuccess>(null);
  const [lineNotice, setLineNotice] = useState<Message>(null);
  const [lineRetryUrl, setLineRetryUrl] = useState<string | null>(null);
  const [remembered, setRemembered] = useState(false);
  const [useRememberedLine, setUseRememberedLine] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/line/device", { cache: "no-store", signal: controller.signal })
      .then(response => response.json())
      .then(data => setRemembered(data.active === true))
      .catch(() => {});
    return () => controller.abort();
  }, []);

  async function stopReminders() {
    if (!window.confirm("關閉這位借閱人的 LINE 還書提醒？目前尚未發出的提醒也會停止。")) return;
    setLoading(true);
    try {
      const response = await fetch("/api/line/device", { method: "POST" });
      if (!response.ok) throw new Error();
      setRemembered(false);
      setBorrowSuccess(null);
      setLineNotice({ tone: "good", text: "LINE 還書提醒已關閉。" });
    } catch {
      setLineNotice({ tone: "bad", text: "無法確認關閉結果，請重新整理。" });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const url = new URL(window.location.href);
    const reservation = url.searchParams.get("lineReservation");
    const result = reservation ?? url.searchParams.get("lineReminder");
    if (!result) return;
    const messages: Record<string, string> = {
      enabled: "LINE 還書提醒已開啟。" + reminderTiming,
      remembered: "LINE 還書提醒已開啟。此裝置下次借書會自動綁定。" + reminderTiming,
      friend: "尚未開啟提醒。請在 LINE 授權時加入園方官方帳號。",
      cancelled: "已取消 LINE 授權，借閱仍然有效。",
      expired: "LINE 綁定連結已逾時，借閱仍然有效。",
      failed: "LINE 提醒設定未完成，借閱仍然有效。"
    };
    const reservationMessages: Record<string, string> = {
      enabled: "預約成功，書籍歸還後會用 LINE 通知。",
      friend: "尚未完成預約。請在 LINE 授權時加入「海聲借書」。",
      cancelled: "已取消 LINE 授權，這次沒有預約。",
      expired: "預約授權已逾時，請重新點選要預約的書。",
      failed: "LINE 預約未完成，請稍後再試。",
      duplicate: "這個 LINE 帳號已預約這本書。",
      available: "這本書目前可直接借閱，不需要預約。"
    };
    const notices = reservation ? reservationMessages : messages;
    setLineNotice({ tone: result === "enabled" || result === "remembered" ? "good" : "bad", text: notices[result] ?? notices.failed });
    setLineRetryUrl(result === "friend"
      ? (reservation ? "/api/line/start?retry=1&flow=reservation" : "/api/line/start?retry=1")
      : null);
    if (reservation) setTab("publicLoans");
    url.searchParams.delete("lineReminder");
    url.searchParams.delete("lineReservation");
    window.history.replaceState(window.history.state, "", url);
  }, []);

  const selectedBooks = useMemo(
    () => books.filter((book) => selectedBookIds.includes(book.id)),
    [books, selectedBookIds]
  );
  const paginatedCatalogBooks = useMemo(
    () => catalogBooks.slice((catalogPage - 1) * pageSize, catalogPage * pageSize),
    [catalogBooks, catalogPage]
  );
  const paginatedBorrowBooks = useMemo(
    () => books.slice((borrowPage - 1) * pageSize, borrowPage * pageSize),
    [books, borrowPage]
  );
  const totalCatalogPages = Math.max(1, Math.ceil(catalogBooks.length / pageSize));
  const totalBorrowPages = Math.max(1, Math.ceil(books.length / pageSize));
  const categoryOptions = useMemo(
    () => Array.from(new Set([...categories, ...catalogBooks.map((book) => book.stage).filter(Boolean) as string[], ...books.map((book) => book.stage).filter(Boolean) as string[]])),
    [books, catalogBooks, categories]
  );

  async function loadBooks(nextQuery = query) {
    const params = new URLSearchParams({ status: "在架上" });
    if (nextQuery.trim()) params.set("q", nextQuery.trim());
    if (stage) params.set("stage", stage);
    const response = await fetch(`/api/books?${params.toString()}`);
    const data = await response.json();
    setBooks(data.books ?? []);
    setBorrowPage(1);
  }

  async function loadCatalogBooks(nextQuery = catalogQuery) {
    const params = new URLSearchParams();
    if (nextQuery.trim()) params.set("q", nextQuery.trim());
    if (catalogStage) params.set("stage", catalogStage);
    const response = await fetch(`/api/books?${params.toString()}`);
    const data = await response.json();
    setCatalogBooks(data.books ?? []);
    setCatalogPage(1);
  }

  async function loadPublicLoans(mode = publicLoanMode) {
    const response = await fetch(`/api/loans?mode=${mode}`);
    const data = await response.json();
    setPublicLoans(data.loans ?? []);
  }

  async function loadCategories() {
    const response = await fetch("/api/categories");
    const data = await response.json();
    setCategories(data.categories ?? bookStages);
  }

  useEffect(() => {
    loadCategories();
    loadCatalogBooks("");
    loadBooks("");
    loadPublicLoans("active");
    // Initial load only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function toggleBook(id: string) {
    setSelectedBookIds((current) => {
      if (current.includes(id)) return current.filter((bookId) => bookId !== id);
      if (current.length >= 3) return current;
      return [...current, id];
    });
  }

  function removeSelectedBook(id: string) {
    setSelectedBookIds((current) => current.filter((bookId) => bookId !== id));
  }

  const selectScannedBook = useCallback(async (scannedCode: string) => {
    const bookCode = scannedCode.trim();
    setScannerOpen(false);
    setMessage(null);

    if (!bookCode) {
      setMessage({ tone: "bad", text: "沒有讀到書籍編號，請再掃一次。" });
      return;
    }

    if (selectedBookIds.length >= 3) {
      setMessage({ tone: "bad", text: "一次最多借 3 本書。" });
      return;
    }

    try {
      const params = new URLSearchParams({ bookCode });
      const response = await fetch(`/api/books?${params.toString()}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      const scannedBook = data.books?.[0] as Book | undefined;

      if (!scannedBook) {
        setMessage({ tone: "bad", text: `找不到索書編號「${bookCode}」。` });
        return;
      }

      if (scannedBook.status !== "在架上") {
        setMessage({ tone: "bad", text: `「${scannedBook.title}」目前不是在架上，無法借出。` });
        return;
      }

      if (selectedBookIds.includes(scannedBook.id)) {
        setMessage({ tone: "good", text: `「${scannedBook.title}」已經在已選清單中。` });
        return;
      }

      setBooks((current) => {
        if (current.some((book) => book.id === scannedBook.id)) return current;
        return [scannedBook, ...current];
      });
      setSelectedBookIds((current) => [...current, scannedBook.id]);
      setBorrowPage(1);
      setMessage({ tone: "good", text: `已加入「${scannedBook.title}」。` });
    } catch (error) {
      setMessage({ tone: "bad", text: error instanceof Error ? error.message : "掃描後查詢失敗。" });
    }
  }, [selectedBookIds]);

  function toggleBookDetails(id: string) {
    setExpandedBookIds((current) =>
      current.includes(id) ? current.filter((bookId) => bookId !== id) : [...current, id]
    );
  }

  function bookDetails(book: Book) {
    return (
      <div className="grid gap-1 rounded-md bg-ink/5 p-3 text-sm text-ink/70">
        {book.publisher && <p>出版社：{book.publisher}</p>}
        {book.published_date && <p>出版日期：{formatTaiwanDate(book.published_date)}</p>}
        {book.author && <p>作者：{book.author}</p>}
        {book.translator && <p>譯者：{book.translator}</p>}
        {book.keywords && <p>關鍵字：{book.keywords}</p>}
      </div>
    );
  }

  async function submitBorrow() {
    if (selectedBooks.length === 0) return;
    const confirmBorrow = window.confirm(`你要借這 ${selectedBooks.length} 本書嗎？\n\n${selectedBooks.map((book) => book.title).join("\n")}`);
    if (!confirmBorrow) return;

    setLoading(true);
    setMessage(null);
    setBorrowSuccess(null);
    setLineNotice(null);
    setLineRetryUrl(null);
    try {
      const response = await fetch("/api/borrow", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...borrower, book_ids: selectedBookIds, useRememberedLine: remembered && useRememberedLine })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setBorrowSuccess({
        dueDate: taipeiDueDate(data.loans?.[0]?.due_at),
        lineBindingUrl: data.lineBindingUrl ?? null,
        lineEnabled: data.lineEnabled === true,
        titles: selectedBooks.map((book) => book.title)
      });
      setSelectedBookIds([]);
      setBorrowPanelOpen(false);
      setBorrower({ borrower_last_name: "", borrower_line_id: "", borrower_type: "", child_class: "" });
      await loadBooks();
      await loadPublicLoans();
    } catch (error) {
      setMessage({ tone: "bad", text: error instanceof Error ? error.message : "借閱失敗。" });
    } finally {
      setLoading(false);
    }
  }

  async function searchReturns() {
    setLoading(true);
    setMessage(null);
    setSelectedLoanIds([]);
    try {
      const response = await fetch(`/api/returns?name=${encodeURIComponent(returnBorrowerName)}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setReturnLoans(data.loans ?? []);
      if ((data.loans ?? []).length === 0) {
        setMessage({ tone: "good", text: "目前沒有借閱中的書。" });
      }
    } catch (error) {
      setMessage({ tone: "bad", text: error instanceof Error ? error.message : "查詢失敗。" });
    } finally {
      setLoading(false);
    }
  }

  async function submitReturns() {
    setLoading(true);
    setMessage(null);
    try {
      const response = await fetch("/api/returns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ loan_ids: selectedLoanIds })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      await searchReturns();
      await loadBooks();
      await loadPublicLoans();
      const notificationErrors = data.notification_errors ?? [];
      if (notificationErrors.length > 0) {
        setMessage({ tone: "bad", text: `還書已完成，但 LINE 預約通知尚未送出：${notificationErrors.join("；")}` });
      } else {
        setMessage({ tone: "good", text: data.notified > 0 ? `還書完成，已通知 ${data.notified} 位預約者。` : "還書完成，書籍已回到在架上。" });
      }
    } catch (error) {
      setMessage({ tone: "bad", text: error instanceof Error ? error.message : "還書失敗。" });
      setLoading(false);
    }
  }

  async function renewLoan(id: string) {
    setLoading(true);
    setMessage(null);
    try {
      const response = await fetch(`/api/loans/${id}/renew`, { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      await searchReturns();
      setMessage({ tone: "good", text: `續借成功，新的到期日為 ${formatTaiwanDate(data.due_at)}。` });
    } catch (error) {
      setMessage({ tone: "bad", text: error instanceof Error ? error.message : "續借失敗。" });
      setLoading(false);
    }
  }

  async function submitReservation(bookId: string) {
    setLoading(true);
    setMessage(null);
    try {
      const response = await fetch("/api/reservations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ book_id: bookId })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      if (typeof data.url !== "string" || !data.url.startsWith("/api/line/start?")) {
        throw new Error("無法開啟 LINE 預約授權。");
      }
      window.location.assign(data.url);
    } catch (error) {
      setMessage({ tone: "bad", text: error instanceof Error ? error.message : "預約失敗。" });
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-3xl flex-col px-4 py-5 sm:px-6">
      <header className="mb-5 flex items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-leaf">Kindergarten Library</p>
          <h1 className="text-2xl font-bold text-ink">幼兒園圖書借閱</h1>
        </div>
        <Link className="rounded-md bg-white px-3 py-2 text-sm font-semibold text-ink shadow-soft" href="/admin">
          後台
        </Link>
      </header>

      <div className="mb-4 grid grid-cols-4 rounded-md bg-white p-1 shadow-soft">
        <button
          className={`tap rounded-md text-sm font-semibold ${tab === "borrow" ? "bg-leaf text-white" : "text-ink"}`}
          onClick={() => setTab("borrow")}
        >
          借書
        </button>
        <button
          className={`tap rounded-md text-sm font-semibold ${tab === "return" ? "bg-leaf text-white" : "text-ink"}`}
          onClick={() => setTab("return")}
        >
          還書
        </button>
        <button
          className={`tap rounded-md text-sm font-semibold ${tab === "publicLoans" ? "bg-leaf text-white" : "text-ink"}`}
          onClick={() => {
            setTab("publicLoans");
            loadPublicLoans();
          }}
        >
          借出名單
        </button>
        <button
          className={`tap rounded-md text-sm font-semibold ${tab === "catalog" ? "bg-leaf text-white" : "text-ink"}`}
          onClick={() => {
            setTab("catalog");
            loadCatalogBooks();
          }}
        >
          全部書籍
        </button>
      </div>

      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {lineNotice && <Notice tone={lineNotice.tone}>{lineNotice.text}</Notice>}
      {lineRetryUrl && (
        <a className="mt-2 inline-block text-sm font-semibold text-leaf underline" href={lineRetryUrl}>
          重新確認 LINE 好友狀態
        </a>
      )}
      {tab === "borrow" && remembered && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md bg-white px-4 py-2 text-sm">
          <span>此裝置已開啟 LINE 自動提醒</span>
          <button type="button" className="tap font-semibold text-leaf underline" disabled={loading} onClick={stopReminders}>
            關閉提醒
          </button>
        </div>
      )}
      {tab === "borrow" && borrowSuccess && <BorrowReceipt receipt={borrowSuccess} canRemember={!remembered} />}

      {tab === "catalog" ? (
        <section className="mt-4 grid gap-4 md:pb-8">
          <div className="grid gap-3 rounded-md bg-white p-4 shadow-soft">
            <Field label="搜尋全部書籍">
              <div className="flex gap-2">
                <input
                  className={inputClass}
                  value={catalogQuery}
                  placeholder="書名、索書編號、關鍵字"
                  onChange={(event) => setCatalogQuery(event.target.value)}
                />
                <Button variant="secondary" aria-label="搜尋" onClick={() => loadCatalogBooks()}>
                  <Search size={18} />
                </Button>
              </div>
            </Field>
            <Field label="階段分類">
              <select className={inputClass} value={catalogStage} onChange={(event) => setCatalogStage(event.target.value)}>
                <option value="">全部階段</option>
                {categoryOptions.map((bookStage) => (
                  <option key={bookStage} value={bookStage}>
                    {bookStage}
                  </option>
                ))}
              </select>
            </Field>
            <Button variant="secondary" onClick={() => loadCatalogBooks()}>
              套用分類
            </Button>
            <p className="text-sm text-ink/65">共 {catalogBooks.length} 本</p>
          </div>

          <div className="grid gap-3">
            {paginatedCatalogBooks.map((book) => (
              <article key={book.id} className="grid gap-2 rounded-md bg-white p-4 shadow-soft">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 gap-3">
                    <BookCover book={book} />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-leaf">{book.book_code}</p>
                      <h2 className="text-base font-bold text-ink">{book.title}</h2>
                    </div>
                  </div>
                  <Badge tone={book.status === "在架上" ? "good" : "warn"}>{book.status}</Badge>
                </div>
                <div className="flex flex-wrap gap-2">
                  {book.stage && <Badge tone="neutral">{book.stage}</Badge>}
                  {book.status === "在架上" && <Badge tone="good">可借閱</Badge>}
                </div>
                <p className="text-sm text-ink/65">{[book.author, book.publisher].filter(Boolean).join(" · ")}</p>
                {book.keywords && <p className="text-sm text-ink/55">{book.keywords}</p>}
                <button className="text-left text-sm font-semibold text-leaf" onClick={() => toggleBookDetails(book.id)}>
                  {expandedBookIds.includes(book.id) ? "收合詳細資料" : "詳細資料"}
                </button>
                {expandedBookIds.includes(book.id) && bookDetails(book)}
              </article>
            ))}
            {catalogBooks.length === 0 && (
              <div className="rounded-md bg-white p-4 text-center text-sm font-medium text-ink/65 shadow-soft">
                目前沒有符合條件的書籍。
              </div>
            )}
          </div>
          <div className="grid grid-cols-3 items-center gap-2">
            <Button variant="secondary" disabled={catalogPage <= 1} onClick={() => setCatalogPage((page) => page - 1)}>
              上一頁
            </Button>
            <p className="text-center text-sm font-semibold text-ink/65">
              {catalogPage} / {totalCatalogPages}
            </p>
            <Button variant="secondary" disabled={catalogPage >= totalCatalogPages} onClick={() => setCatalogPage((page) => page + 1)}>
              下一頁
            </Button>
          </div>
        </section>
      ) : tab === "borrow" ? (
        <section className="mt-4 grid gap-4">
          <div className="grid gap-3 rounded-md bg-white p-4 shadow-soft">
            <Field label="搜尋可借書籍">
              <div className="flex gap-2">
                <input
                  className={inputClass}
                  value={query}
                  placeholder="書名、索書編號、關鍵字"
                  onChange={(event) => setQuery(event.target.value)}
                />
                <Button variant="secondary" aria-label="搜尋" onClick={() => loadBooks()}>
                  <Search size={18} />
                </Button>
              </div>
            </Field>
            <Field label="階段分類">
              <select className={inputClass} value={stage} onChange={(event) => setStage(event.target.value)}>
                <option value="">全部階段</option>
                {categoryOptions.map((bookStage) => (
                  <option key={bookStage} value={bookStage}>
                    {bookStage}
                  </option>
                ))}
              </select>
            </Field>
            <Button variant="secondary" onClick={() => loadBooks()}>
              套用分類
            </Button>
            <Button variant="secondary" onClick={() => setScannerOpen(true)}>
              <Camera size={18} />
              掃描借書
            </Button>
            <p className="text-sm text-ink/65">已選 {selectedBookIds.length}/3 本</p>
          </div>

          <div className="mx-auto w-full max-w-3xl md:fixed md:bottom-auto md:right-5 md:top-24 md:z-20 md:w-72">
            <div className="grid gap-2 rounded-md border border-leaf/25 bg-sky/[0.92] p-3 shadow-soft md:gap-3 md:p-4">
              <button
                className="flex items-center justify-between gap-3 text-left"
                onClick={() => setBorrowPanelOpen((open) => !open)}
              >
                <span>
                  <span className="block text-sm font-semibold text-leaf">借閱人資料 <span className="text-coral">請填寫</span></span>
                  <span className="block text-base font-bold text-ink">已選 {selectedBookIds.length}/3 本</span>
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-white/80 px-3 py-2 text-sm font-bold text-ink shadow-sm">
                  {borrowPanelOpen ? "收合" : "填寫資料"}
                  <ChevronDown className={`transition ${borrowPanelOpen ? "rotate-180" : ""}`} size={22} />
                </span>
              </button>

              {selectedBooks.length > 0 && (
                <div className="grid gap-2 rounded-md bg-white/70 p-2 text-sm text-ink">
                  {selectedBooks.map((book) => (
                    <div key={book.id} className="flex items-center justify-between gap-2 rounded-md bg-white px-2 py-2">
                      <span className="min-w-0">
                        <span className="block truncate font-semibold">{book.title}</span>
                        <span className="block text-xs text-ink/55">{book.book_code}</span>
                      </span>
                      <button
                        className="tap inline-flex shrink-0 items-center gap-1 rounded-md border border-coral/30 px-2 py-1 text-xs font-bold text-coral"
                        type="button"
                        onClick={() => removeSelectedBook(book.id)}
                      >
                        <X size={14} />
                        取消
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {borrowPanelOpen && (
                <div className="grid gap-3">
                  <Field label="姓名">
                    <input className={inputClass} value={borrower.borrower_last_name} onChange={(event) => setBorrower({ ...borrower, borrower_last_name: event.target.value })} />
                  </Field>
                  {remembered && (
                    <button type="button" className="tap text-left text-sm font-semibold text-leaf underline"
                      disabled={loading} onClick={() => setUseRememberedLine(!useRememberedLine)}>
                      {useRememberedLine ? "換人借書，改填 LINE ID" : "使用已綁定的 LINE"}
                    </button>
                  )}
                  {(!remembered || !useRememberedLine) && <Field label="Line ID（用於核對借閱數量）">
                    <input
                      className={inputClass}
                      value={borrower.borrower_line_id}
                      onChange={(event) => setBorrower({ ...borrower, borrower_line_id: event.target.value })}
                    />
                  </Field>}
                  <Field label="身份">
                    <select
                      className={inputClass}
                      value={borrower.borrower_type}
                      onChange={(event) => setBorrower({ ...borrower, borrower_type: event.target.value, child_class: "" })}
                    >
                      <option value="">請選擇身份</option>
                      {borrowerTypes.map((type) => (
                        <option key={type} value={type}>{type}</option>
                      ))}
                    </select>
                  </Field>
                  {borrower.borrower_type === "在校生家長" && (
                    <Field label="最大小孩班級">
                      <input className={inputClass} value={borrower.child_class} onChange={(event) => setBorrower({ ...borrower, child_class: event.target.value })} />
                    </Field>
                  )}
                </div>
              )}

              <Button
                disabled={
                  loading ||
                  selectedBookIds.length === 0 ||
                  !borrower.borrower_last_name.trim() ||
                  (!(remembered && useRememberedLine) && !borrower.borrower_line_id.trim()) ||
                  !borrower.borrower_type ||
                  (borrower.borrower_type === "在校生家長" && !borrower.child_class.trim())
                }
                onClick={submitBorrow}
              >
                送出借閱
              </Button>
            </div>
          </div>

          <div className="grid gap-3">
            {paginatedBorrowBooks.map((book) => (
              <button
                key={book.id}
                className={`grid gap-2 rounded-md border bg-white p-4 text-left shadow-soft transition ${
                  selectedBookIds.includes(book.id) ? "border-leaf ring-4 ring-leaf/15" : "border-transparent"
                }`}
                onClick={() => toggleBook(book.id)}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 gap-3">
                    <BookCover book={book} />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-leaf">{book.book_code}</p>
                      <h2 className="text-base font-bold text-ink">{book.title}</h2>
                    </div>
                  </div>
                  {selectedBookIds.includes(book.id) ? (
                    <Check className="shrink-0 text-leaf" size={20} />
                  ) : (
                    <BookOpen className="shrink-0 text-ink" size={20} />
                  )}
                </div>
                {book.stage && <Badge tone="neutral">{book.stage}</Badge>}
                <p className="text-sm text-ink/65">{[book.author, book.publisher].filter(Boolean).join(" · ")}</p>
                {book.keywords && <p className="text-sm text-ink/55">{book.keywords}</p>}
                <span
                  className="text-sm font-semibold text-leaf"
                  onClick={(event) => {
                    event.stopPropagation();
                    toggleBookDetails(book.id);
                  }}
                >
                  {expandedBookIds.includes(book.id) ? "收合詳細資料" : "詳細資料"}
                </span>
                {expandedBookIds.includes(book.id) && bookDetails(book)}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-3 items-center gap-2">
            <Button variant="secondary" disabled={borrowPage <= 1} onClick={() => setBorrowPage((page) => page - 1)}>
              上一頁
            </Button>
            <p className="text-center text-sm font-semibold text-ink/65">
              {borrowPage} / {totalBorrowPages}
            </p>
            <Button variant="secondary" disabled={borrowPage >= totalBorrowPages} onClick={() => setBorrowPage((page) => page + 1)}>
              下一頁
            </Button>
          </div>
          {scannerOpen && <BookScanner onScan={selectScannedBook} onClose={() => setScannerOpen(false)} />}
        </section>
      ) : tab === "return" ? (
        <section className="mt-4 grid gap-4">
          <div className="grid gap-3 rounded-md bg-white p-4 shadow-soft">
            <Field label="借閱人姓名">
              <input
                className={inputClass}
                value={returnBorrowerName}
                placeholder="請輸入姓名"
                onChange={(event) => setReturnBorrowerName(event.target.value)}
              />
            </Field>
            <Button disabled={loading} onClick={searchReturns}>
              查詢還書清單
            </Button>
          </div>

          <div className="grid gap-3">
            {returnLoans.map((loan) => (
              <article key={loan.id} className="grid gap-3 rounded-md bg-white p-4 shadow-soft">
                <label className="flex gap-3">
                <input
                  className="mt-1 h-5 w-5"
                  type="checkbox"
                  checked={selectedLoanIds.includes(loan.id)}
                  onChange={(event) =>
                    setSelectedLoanIds((current) =>
                      event.target.checked ? [...current, loan.id] : current.filter((id) => id !== loan.id)
                    )
                  }
                />
                <span className="grid flex-1 gap-2">
                  <span className="flex gap-3">
                    <BookCover book={loan.books} size="small" />
                    <span className="grid flex-1 gap-2">
                      <span className="font-bold text-ink">{loan.books?.title}</span>
                      <span className="text-sm text-ink/65">到期日 {formatTaiwanDate(loan.due_at)}</span>
                    </span>
                  </span>
                  <Badge tone={loan.loan_status === "逾期" ? "bad" : "warn"}>{loan.loan_status}</Badge>
                </span>
                </label>
                <Button variant="secondary" disabled={loading} onClick={() => renewLoan(loan.id)}>
                  <RefreshCw size={16} />
                  續借 30 天
                </Button>
              </article>
            ))}
          </div>
          {returnLoans.length > 0 && (
            <Button disabled={loading || selectedLoanIds.length === 0} onClick={submitReturns}>
              <RotateCcw size={18} />
              歸還選取書籍
            </Button>
          )}
        </section>
      ) : (
        <section className="mt-4 grid gap-4">
          <div className="grid gap-3 rounded-md bg-white p-4 shadow-soft">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-ink">公開借閱狀態</h2>
                <p className="text-sm text-ink/60">目前借出與逾期的書籍列表</p>
              </div>
              <ClipboardList className="text-leaf" size={22} />
            </div>
            <div className="grid grid-cols-2 rounded-md bg-ink/5 p-1 text-sm font-semibold">
              {(["active", "overdue"] as const).map((mode) => (
                <button
                  key={mode}
                  className={`tap rounded-md px-2 ${publicLoanMode === mode ? "bg-white text-leaf shadow-sm" : "text-ink/70"}`}
                  onClick={() => {
                    setPublicLoanMode(mode);
                    loadPublicLoans(mode);
                  }}
                >
                  {mode === "active" ? "借出中" : "逾期"}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-3">
            {publicLoans.map((loan) => (
              <article key={loan.id} className="grid gap-2 rounded-md bg-white p-4 shadow-soft">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 gap-3">
                    <BookCover book={loan.books} />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-leaf">{loan.books?.book_code}</p>
                      <h3 className="font-bold text-ink">{loan.books?.title}</h3>
                    </div>
                  </div>
                  <Badge tone={loan.loan_status === "逾期" ? "bad" : "warn"}>{loan.loan_status}</Badge>
                </div>
                {loan.books?.stage && <Badge tone="neutral">{loan.books.stage}</Badge>}
                <p className="text-sm text-ink/60">
                  借閱 {formatTaiwanDate(loan.borrowed_at)} · 到期 {formatTaiwanDate(loan.due_at)}
                </p>
                <Button variant="secondary" disabled={loading} onClick={() => submitReservation(loan.book_id)}>
                  <Bell size={16} />
                  預約此書（LINE 通知）
                </Button>
              </article>
            ))}
            {publicLoans.length === 0 && (
              <div className="rounded-md bg-white p-4 text-center text-sm font-medium text-ink/65 shadow-soft">
                {publicLoanMode === "overdue" ? "目前沒有逾期書籍。" : "目前沒有借出中的書籍。"}
              </div>
            )}
          </div>
        </section>
      )}
    </main>
  );
}
