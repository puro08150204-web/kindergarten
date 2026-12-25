const taipeiDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Taipei",
  year: "numeric",
  month: "2-digit",
  day: "2-digit"
});

export function taipeiDueDate(dueAt: string) {
  const date = new Date(dueAt);
  if (!Number.isFinite(date.getTime())) return null;
  const parts = taipeiDate.formatToParts(date);
  const part = (type: string) => parts.find((entry) => entry.type === type)!.value;
  return [part("year"), part("month"), part("day")].join("-");
}

function escapeText(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/\r\n|\r|\n/g, "\\n").replace(/[,;]/g, "\\$&");
}

// RFC 5545 limits each physical line to 75 UTF-8 octets, including the continuation space.
function foldLine(line: string) {
  const encoder = new TextEncoder();
  let result = "";
  let length = 0;
  for (const character of line) {
    const bytes = encoder.encode(character).length;
    if (length + bytes > 75) {
      result += "\r\n ";
      length = 1;
    }
    result += character;
    length += bytes;
  }
  return result;
}

export function loanCalendar(dueDate: string, titles: string[]) {
  const nextDay = new Date(dueDate + "T00:00:00Z");
  nextDay.setUTCDate(nextDay.getUTCDate() + 1);
  const timestamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Kindergarten Library//Book Return//ZH",
    "BEGIN:VEVENT",
    "UID:" + crypto.randomUUID(),
    "DTSTAMP:" + timestamp,
    "DTSTART;VALUE=DATE:" + dueDate.replace(/-/g, ""),
    "DTEND;VALUE=DATE:" + nextDay.toISOString().slice(0, 10).replace(/-/g, ""),
    "SUMMARY:海聲借書｜歸還書籍",
    "DESCRIPTION:" + escapeText(titles.join("\n")),
    "END:VEVENT",
    "END:VCALENDAR"
  ].map(foldLine).join("\r\n") + "\r\n";
}
