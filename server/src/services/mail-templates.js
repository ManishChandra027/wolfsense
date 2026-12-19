import { STATUS_CODES } from "node:http";

const colors = {
  down: ["#fff0ef", "#b42318"],
  up: ["#e6f7ef", "#047857"],
  account: ["#eef1f5", "#455264"],
};
const entities = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
const escape = (value) => String(value).replace(/[&<>"']/g, (c) => entities[c]);
const table = 'role="presentation" cellpadding="0" cellspacing="0" border="0"';
const paragraph = "font-size:14px;line-height:20px;color:#475569;margin:0";

function details(rows) {
  return `<table ${table} width="100%" style="border:1px solid #e2e8ed;border-radius:10px;table-layout:fixed">
    ${rows
      .map(([label, value], index) => {
        const cell =
          "padding:7px 10px;font-size:14px;line-height:18px;vertical-align:top;" +
          (index ? "border-top:1px solid #e8edf1" : "");
        return `<tr><td width="40%" style="${cell};color:#526173">${escape(label)}</td>
        <td align="right" style="${cell};font-weight:bold;overflow-wrap:anywhere">${escape(value)}</td></tr>`;
      })
      .join("")}
  </table>`;
}

function button({ url, label }) {
  return `<table ${table} style="margin-top:14px"><tr><td bgcolor="#047857" style="border-radius:8px;mso-padding-alt:12px 18px">
    <a href="${escape(url)}" style="display:inline-block;padding:12px 18px;color:#ffffff;font-size:15px;font-weight:bold;text-decoration:none">${escape(label)}</a>
  </td></tr></table>`;
}

function layout({
  subject,
  tone = "account",
  badge,
  title,
  intro,
  rows,
  otp,
  expiry,
  action,
  note,
}) {
  const [background, ink] = colors[tone];
  const text = [
    "WolfSense",
    badge,
    title,
    intro,
    otp,
    expiry,
    rows?.map(([key, value]) => key + ": " + value).join("\n"),
    action && action.label + ": " + action.url,
    note,
  ]
    .filter(Boolean)
    .join("\n\n");
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(subject)}</title></head>
<body style="margin:0;background:#f3f5f7;color:#152234;font-family:Arial,Helvetica,sans-serif">
<table ${table} width="100%" bgcolor="#f3f5f7"><tr><td align="center" style="padding:12px 10px">
  <table ${table} width="100%" bgcolor="#ffffff" style="max-width:580px;border:1px solid #dfe5ea;border-radius:16px;table-layout:fixed">
    <tr><td style="padding:12px 6%;border-bottom:1px solid #e8edf1">
      <table ${table} width="100%"><tr>
        <td style="font-size:20px;font-weight:bold;letter-spacing:-1px">Wolf<span style="color:#047857">Sense</span></td>
        <td align="right"><span style="display:inline-block;border-radius:20px;padding:5px 9px;background:${background};color:${ink};font-size:12px;font-weight:bold">${escape(badge)}</span></td>
      </tr></table>
    </td></tr>
    <tr><td style="padding:14px 6%;overflow-wrap:anywhere">
      <h1 style="font-size:22px;line-height:27px;letter-spacing:-0.5px;margin:0 0 4px;word-break:break-word">${escape(title)}</h1>
      <p style="${paragraph};margin-bottom:${rows || otp ? "12px" : "0"}">${escape(intro)}</p>
      ${rows ? details(rows) : ""}
      ${
        otp
          ? `<table ${table} width="100%"><tr><td align="center" bgcolor="#f6f9fa" style="padding:10px 4px;border:1px solid #dfe7eb;border-radius:10px">
        <div style="font:bold 30px/36px 'Courier New',monospace;letter-spacing:6px;color:#065f46">${escape(otp)}</div>
        <p style="${paragraph};font-size:13px;margin-top:2px">${escape(expiry)}</p>
      </td></tr></table>`
          : ""
      }
      ${action ? button(action) : ""}
    </td></tr>
    <tr><td style="padding:10px 6%;border-top:1px solid #e8edf1;color:#526173;font-size:13px;line-height:18px">${escape(note)}</td></tr>
  </table>
</td></tr></table></body></html>`;
  return { subject, html, text };
}

export function codeEmail({ otp, expiresIn }, reset = false) {
  return layout({
    subject: reset
      ? "Reset your WolfSense password"
      : "Verify your WolfSense email",
    badge: reset ? "Password recovery" : "Email verification",
    title: reset ? "Reset your password" : "Verify your email address",
    intro: reset
      ? "Enter this code in WolfSense to continue resetting your password."
      : "Welcome to WolfSense. Enter this code to verify your email address.",
    otp,
    expiry: `This code expires in ${expiresIn / 60} minutes.`,
    note: reset
      ? "If you did not request a password reset, you can safely ignore this email."
      : "If you did not create this account, you can safely ignore this email.",
  });
}

export function passwordChangedEmail() {
  return layout({
    subject: "Your WolfSense password changed",
    badge: "Account security",
    title: "Your password was changed",
    intro:
      "Your WolfSense password was changed and your previous sessions were signed out.",
    note: "If you did not make this change, secure your mailbox and reset your WolfSense password.",
  });
}

const reasons = {
  DNS_NOT_FOUND: "Domain name not found",
  CONNECTION_FAILED: "Connection failed",
  CONNECTION_TIMEOUT: "Connection timed out",
  TLS_ERROR: "TLS connection error",
  TIMEOUT: "Request timed out",
  RESPONSE_HEADERS_TOO_LARGE: "Response headers too large",
  INVALID_HTTP_RESPONSE: "Invalid HTTP response",
  REDIRECT_NOT_FOLLOWED: "Redirect not followed",
  HTTP_STATUS_ERROR: "HTTP status outside the 2xx range",
};
const dateFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  dateStyle: "medium",
  timeStyle: "medium",
});
const utc = (date) => dateFormat.format(date) + " UTC";

function duration(ms) {
  const seconds = Math.floor(ms / 1000);
  if (!seconds) return ms + " ms";
  return [
    Math.floor(seconds / 3600) + "h",
    (Math.floor(seconds / 60) % 60) + "m",
    (seconds % 60) + "s",
  ]
    .filter((part) => !part.startsWith("0"))
    .join(" ");
}

export function incidentEmail(
  { name, startedAt, endedAt, check = {}, failures },
  recovered,
  origin,
) {
  const { monitorId, statusCode, responseTimeMs, failureCode } = check;
  const rows = [
    ["Current status", recovered ? "UP" : "DOWN"],
    ["Started", utc(startedAt)],
  ];
  if (recovered)
    rows.push(
      ["Recovered", utc(endedAt)],
      ["Total downtime", duration(endedAt - startedAt)],
    );
  if (statusCode != null)
    rows.push([
      "HTTP status",
      [statusCode, STATUS_CODES[statusCode]].filter(Boolean).join(" "),
    ]);
  if (responseTimeMs != null)
    rows.push(["Response time", responseTimeMs + " ms"]);
  if (!recovered && Object.hasOwn(reasons, failureCode))
    rows.push(["Failure reason", reasons[failureCode]]);
  if (!recovered && failures) rows.push(["Consecutive failures", failures]);
  const url = origin && new URL("/dashboard/incidents", origin);
  if (url && monitorId) url.searchParams.set("monitorId", monitorId);
  const title = name.replace(/[\r\n\u2028\u2029]+/g, " ");
  return layout({
    subject:
      (recovered ? "Recovered: " : "Down: ") + title + " | WolfSense",
    tone: recovered ? "up" : "down",
    badge: recovered ? "Incident resolved" : "Incident detected",
    title,
    rows,
    intro: recovered
      ? "Your site is back up. The latest scheduled check succeeded."
      : "Consecutive scheduled checks failed. WolfSense opened an incident.",
    action: url && {
      url: url.href,
      label: recovered ? "View Incident Report" : "View Incident",
    },
    note: recovered
      ? "The downtime shown covers the first failed check through the successful recovery check."
      : "WolfSense will keep monitoring this site and check for recovery.",
  });
}
