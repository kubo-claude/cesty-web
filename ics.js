// Kalendář .ics z připomínek cesty (sdílí prohlížeč i testy).
// Text připomínek kontroluje validate-trip.js: bez kódů rezervací, adres a jmen (iCloud).
const pad = (n) => String(n).padStart(2, "0");
export function icsDate(d) {
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}
// RFC 5545: escapování a zalomení řádků po 75 bajtech
function esc(s) {
  return String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}
function fold(line) {
  const enc = new TextEncoder();
  const out = [];
  let cur = "";
  for (const ch of line) {
    if (enc.encode(cur + ch).length > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = ch;
    } else cur += ch;
  }
  out.push(cur);
  return out.join("\r\n ");
}

export function makeIcs(trip, now = new Date()) {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Cesty//CS", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"];
  for (const r of trip.reminders || []) {
    const at = new Date(r.at);
    if (isNaN(at)) continue;
    const end = new Date(at.getTime() + 15 * 60000);
    lines.push(
      "BEGIN:VEVENT",
      `UID:${r.id}.${trip.id}@cesty`,
      `DTSTAMP:${icsDate(now)}`,
      `DTSTART:${icsDate(at)}`,
      `DTEND:${icsDate(end)}`,
      fold(`SUMMARY:${esc(r.text)}`),
      "TRANSP:TRANSPARENT",
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      fold(`DESCRIPTION:${esc(r.text)}`),
      "TRIGGER:PT0S",
      "END:VALARM",
      "END:VEVENT"
    );
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}
