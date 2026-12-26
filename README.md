# 幼兒園圖書借閱系統

手機優先的 Next.js + Supabase + Tailwind CSS 圖書借閱系統，設計給家長不用登入即可借書與還書，後台可手動新增與管理書籍、查看借出與逾期名單。

## 功能

- 後台手動新增、修改、刪除書籍，欄位包含：書況、索書編號、階段分類、書名、出版社、出版日期、作者、譯者、關鍵字
- `stage` 階段分類可填：`幼兒階段`、`國小階段`、`國高中階段`
- 若要把既有 Excel 清單一次匯入，可使用 `npm run import:books -- /完整路徑/書籍清單.xlsx`
- 家長借書表單：姓氏、Line ID、最大小孩班級，一次最多 3 本
- 借書規則：只可借 `在架上`，同 Line ID 未歸還最多 3 本，到期日自動加 30 天
- 家長還書：輸入 Line ID 查詢借閱中書籍並勾選歸還
- 後台：全部書籍、借出中、逾期名單、搜尋、新增、修改、刪除、手動還書

## 本機啟動

```bash
npm install
cp .env.example .env.local
npm run dev
```

`.env.local` 需要填入：

```bash
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
ADMIN_PASSWORD=2026
```

## Supabase 設定

1. 到 Supabase 建立專案。
2. 打開 SQL Editor。
3. 貼上並執行 `supabase/schema.sql`。
4. 到 Project Settings > API 複製：
   - Project URL -> `NEXT_PUBLIC_SUPABASE_URL`
   - anon public key -> `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - service_role key -> `SUPABASE_SERVICE_ROLE_KEY`

## Railway 部署

如果你已經建立過舊版資料表，請另外執行 `supabase/add-stage-to-books.sql`，把 `stage` 階段分類欄位加到 `books`。

1. 將專案推到 GitHub。
2. Railway 建立 New Project，選 GitHub Repo。
3. 在 Variables 加上 `.env.example` 裡的三個變數。
4. Railway 會使用 `npm run build` 建置，並以 `npm run start` 啟動。

## 路徑

- 家長端：`/`
- 後台：`/admin`

目前後台沒有登入保護，適合先用於內部測試。正式上線時建議至少加上後台密碼或限制 Railway 網域存取。
## LINE 到期前提醒

1. 在借書系統的 Supabase 專案依序執行 `supabase/add-line-reminders.sql`、`supabase/add-line-due-soon-reminders.sql` 和 `supabase/return-line-reminder-books.sql`。
2. 在園方的 LINE 官方帳號使用月費 0 元的輕用量方案，啟用 Messaging API，並在同一個 LINE Developers Provider 建立 LINE Login 頻道。將官方帳號連結到 LINE Login 頻道的加好友選項，正式使用前發布 LINE Login 頻道。
3. 在 LINE Login 頻道登記正式站的 `/api/line/callback` 完整 HTTPS 網址。在 Vercel Production 設定 `LINE_CALLBACK_URL` 為相同網址、`LINE_LOGIN_CHANNEL_ID`、`LINE_LOGIN_CHANNEL_SECRET`、`LINE_MESSAGING_ACCESS_TOKEN`，並確認已設定 `CRON_SECRET`。
4. 部署後用手機測試借閱及選填綁定。提醒只適用於完成綁定的借閱，沿用每天台灣時間上午 9 點的 Vercel 排程。距應還日期 3 個日曆日且尚未歸還時會提醒一次。同一 LINE 使用者同日到期的書會合併。

程式只在 LINE 回報每月額度為 200 則時發送，額度用完即停止。若發送結果因連線中斷無法確認，該批次不會自動重發，以免重複提醒。

## LINE 自動綁定

依序執行 `supabase/add-line-devices.sql` 和 `supabase/keep-line-device-consent.sql`。家長在借書成功後開啟 LINE 還書提醒，授權成功即自動綁定，同瀏覽器以原姓名借閱時會自動開啟提醒。授權持續到家長關閉提醒，換裝置或清除瀏覽器資料時需重新授權。關閉提醒會停用同一借閱人及 LINE 帳號的未還書提醒。

## LINE 預約通知

執行 `supabase/add-line-reservations.sql` 後，借出名單可透過同一個 LINE Login 頻道完成預約。書籍歸還時會依預約順序使用 LINE 通知，與到期前提醒共用免費額度。舊的 Email 預約資料無法自動換成 LINE 帳號，可透過借出名單重新預約。
