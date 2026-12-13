// The visual system of every TaxiTeilen e-mail (templates in emails.ts).
//
// One layout for all mails: wordmark, a white card with an optional status
// line, the headline and the content blocks, then a footer that says why the
// person gets the mail. Each block renders twice, as e-mail-safe HTML (tables,
// inline styles, no images, web fonts or scripts) and as plain text, so both
// versions always say the same thing.
//
// Escaping is the default: the `t` template escapes its literal text and every
// plain value for HTML; only the helpers here produce markup (as `Rich`).
// Plain text never contains HTML entities.
//
// Dark mode: the inline colours are the light design. Apple Mail (which honours
// `color-scheme`) switches to the dark palette through the classes below; Gmail
// and Outlook invert the light colours themselves, which the palette survives
// (ink on white, white on ink, no colour-only meaning).
import { siteUrl } from "./config.ts";

export type Rendered = { subject: string; html: string; text: string };

// ---------------------------------------------------------------------------
// Tokens (src/index.css: warm paper, ink, taxi yellow as accent only)
// ---------------------------------------------------------------------------

const C = {
  page: "#F3F1EC",
  card: "#FFFFFF",
  panel: "#FAF8F5",
  note: "#F5F2EB",
  ink: "#181614",
  body: "#2A2724",
  muted: "#6F6A64",
  border: "#E6E2DB",
  perforation: "#D9D4CB",
  dash: "#B9B3A9",
  yellow: "#F5C518",
  onInk: "#FFFFFF",
} as const;

export type Tone = "success" | "warning" | "danger" | "neutral";

const TONE: Record<Tone, { text: string; dot: string }> = {
  success: { text: "#1F7A59", dot: "#1F7A59" },
  warning: { text: "#94560A", dot: "#E0A100" },
  danger: { text: "#B8321F", dot: "#CC3224" },
  neutral: { text: C.muted, dot: C.yellow },
};

const FONT = "-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',Roboto,'Helvetica Neue',Helvetica,Arial,sans-serif";
const MONO = "ui-monospace,'SF Mono',SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace";

/** Long words (a 40-character first name, a pasted URL as meeting point) must not widen the mail. */
const WRAP = "word-break:break-word;overflow-wrap:anywhere;";

// ---------------------------------------------------------------------------
// Escaping and copy
// ---------------------------------------------------------------------------

/** HTML-escape text (names, meeting points, flight numbers, labels, URLs in attributes). */
export function esc(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

/** A piece of mail copy in both forms: safe HTML and the matching plain text. */
export class Rich {
  constructor(readonly html: string, readonly text: string) {}
}

export type Part = string | number | Rich | null | undefined | false;

const EMPTY = new Rich("", "");

function part(value: Part): Rich {
  if (value instanceof Rich) return value;
  if (value === null || value === undefined || value === false) return EMPTY;
  const s = String(value);
  return new Rich(esc(s), s);
}

/**
 * Mail copy as a template: literal text and plain interpolations are escaped
 * for HTML, `Rich` interpolations (strong(), link(), …) keep their markup.
 */
export function t(strings: TemplateStringsArray, ...values: Part[]): Rich {
  let html = "";
  let text = "";
  strings.forEach((literal, i) => {
    html += esc(literal);
    text += literal;
    if (i < values.length) {
      const r = part(values[i]);
      html += r.html;
      text += r.text;
    }
  });
  return new Rich(html, text);
}

export function strong(value: Part): Rich {
  const r = part(value);
  return new Rich(`<strong style="font-weight:600;">${r.html}</strong>`, r.text);
}

/** An inline link; in plain text "label: url". */
export function link(label: string, url: string): Rich {
  return new Rich(
    `<a href="${esc(url)}" target="_blank" class="tt-link" style="color:${C.ink};text-decoration:underline;text-underline-offset:2px;">${esc(label)}</a>`,
    `${label}: ${url}`,
  );
}

/** Different wording per format ("tipp auf den Button" only makes sense in HTML). */
export function both(html: Rich, text: Rich): Rich {
  return new Rich(html.html, text.text);
}

// ---------------------------------------------------------------------------
// Blocks
// ---------------------------------------------------------------------------

export interface Block {
  html: string;
  text: string;
  /** Space above the block in px (the larger of this and the previous block's `after` wins). */
  before: number;
  after: number;
}

function block(html: string, text: string, before: number, after = before): Block {
  return { html, text, before, after };
}

export function para(copy: Rich): Block {
  return block(
    `<p class="tt-body" style="margin:0;font-size:16px;line-height:26px;color:${C.body};${WRAP}">${copy.html}</p>`,
    copy.text,
    14,
  );
}

/** Secondary information: validity, "ignore this mail", edge cases. */
export function fine(copy: Rich): Block {
  return block(
    `<p class="tt-muted" style="margin:0;font-size:14px;line-height:22px;color:${C.muted};${WRAP}">${copy.html}</p>`,
    copy.text,
    20,
    14,
  );
}

/** A calm callout for rules worth remembering (cancellation, punctuality). */
export function note(copy: Rich, opts: { label?: string; tone?: Tone } = {}): Block {
  const tone = opts.tone ?? "neutral";
  // A neutral label is ink; a toned one ("Strike vermerkt") takes the tone colour
  const labelClass = tone === "neutral" ? "tt-ink" : `tt-tone-${tone}`;
  const labelColor = tone === "neutral" ? C.ink : TONE[tone].text;
  const label = opts.label
    ? `<p class="${labelClass}" style="margin:0 0 4px;font-size:13px;line-height:18px;font-weight:600;color:${labelColor};">${esc(opts.label)}</p>`
    : "";
  return block(
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;"><tr>` +
      `<td class="tt-note" style="background:${C.note};border-radius:14px;padding:14px 16px;">` +
      label +
      `<p class="tt-body" style="margin:0;font-size:15px;line-height:23px;color:${C.body};${WRAP}">${copy.html}</p>` +
      `</td></tr></table>`,
    // "Stimmt das nicht? Dann …" needs no colon; "Nächster Schritt: …" does
    opts.label ? `${opts.label}${/[?!.:]$/.test(opts.label) ? "" : ":"} ${copy.text}` : copy.text,
    20,
  );
}

export interface Fact {
  label: string;
  value: Part;
  /** Takes the full width of the card (long free text such as a meeting point). */
  wide?: boolean;
  /** Larger value, for the one amount a mail is about. */
  big?: boolean;
}

// The left column is wider: it holds the date ("Mi., 30. September"), the right one the time.
const COL_LEFT = "58%";
const COL_RIGHT = "42%";

function factCell(f: Fact, colspan: number, padTop: number, padRight: number, width = COL_LEFT): string {
  const v = part(f.value);
  const size = f.big ? "font-size:24px;line-height:30px;font-weight:700;letter-spacing:-0.4px;" : "font-size:16px;line-height:22px;font-weight:600;";
  return `<td valign="top"${colspan > 1 ? ` colspan="${colspan}"` : ` width="${width}"`} style="padding:${padTop}px ${padRight}px 0 0;">` +
    `<p class="tt-muted" style="margin:0 0 3px;font-size:11px;line-height:16px;font-weight:600;letter-spacing:0.6px;text-transform:uppercase;color:${C.muted};">${esc(f.label)}</p>` +
    `<p class="tt-ink" style="margin:0;${size}color:${C.ink};${WRAP}">${v.html}</p>` +
    `</td>`;
}

function routeStops(route: string): string {
  const stops = route.split(" → ");
  const name = (s: string, padBottom: number, padLeft: number) =>
    `<td class="tt-ink" style="padding:0 0 ${padBottom}px ${padLeft}px;font-size:19px;line-height:26px;font-weight:700;letter-spacing:-0.3px;color:${C.ink};${WRAP}">${esc(s)}</td>`;
  const table = (rows: string) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table>`;
  if (stops.length !== 2 || !stops[0].trim() || !stops[1].trim()) return table(`<tr>${name(route, 0, 0)}</tr>`);
  // Filled origin dot, dotted line, ringed destination: the RoutePath motif of the app.
  return table(
    `<tr><td width="10" valign="top" style="width:10px;padding-top:9px;">` +
      `<div class="tt-dot" style="width:8px;height:8px;margin-left:1px;border-radius:4px;background:${C.ink};font-size:0;line-height:0;">&nbsp;</div>` +
      `<div class="tt-dash" style="width:0;height:18px;margin:4px 0 0 4px;border-left:2px dotted ${C.dash};font-size:0;line-height:0;">&nbsp;</div>` +
      `</td>${name(stops[0], 8, 12)}</tr>` +
      `<tr><td width="10" valign="top" style="width:10px;padding-top:8px;">` +
      `<div class="tt-ring" style="width:6px;height:6px;border:2px solid ${C.ink};border-radius:5px;font-size:0;line-height:0;">&nbsp;</div>` +
      `</td>${name(stops[1], 0, 12)}</tr>`,
  );
}

/**
 * The ride at a glance, styled like a calm boarding pass: route, date and
 * time, then whatever else the mail is about (amount, meeting point, seats).
 * `departure` is departureLabel() output ("Mo., 14. Juli um 06:30 Uhr");
 * anything else is shown as one value.
 */
export function tripCard(route: string, departure: string, extra: Fact[] = []): Block {
  // ICU writes "Mo., 14. Juli, 06:30" or (newer) "Mo., 14. Juli um 06:30"
  const split = departure.match(/^(.+?)(?:,| um)\s+(\d{1,2}:\d{2}(?:\s*Uhr)?)$/);
  const facts: Fact[] = split
    ? [{ label: "Datum", value: split[1] }, { label: "Abfahrt", value: split[2] }, ...extra]
    : [{ label: "Abfahrt", value: departure, wide: true }, ...extra];

  // Two facts per row; wide facts get a row of their own.
  const rows: string[] = [];
  let pending: Fact | null = null;
  const pad = () => (rows.length === 0 ? 0 : 14);
  const flush = () => {
    if (pending) rows.push(`<tr>${factCell(pending, 1, pad(), 12)}<td width="${COL_RIGHT}"></td></tr>`);
    pending = null;
  };
  for (const f of facts) {
    if (f.wide) {
      flush();
      rows.push(`<tr>${factCell(f, 2, pad(), 0)}</tr>`);
    } else if (pending) {
      rows.push(`<tr>${factCell(pending, 1, pad(), 12)}${factCell(f, 1, pad(), 0, COL_RIGHT)}</tr>`);
      pending = null;
    } else {
      pending = f;
    }
  }
  flush();

  const table = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"`;
  const html =
    `${table} style="border-collapse:separate;"><tr>` +
    `<td class="tt-panel" style="background:${C.panel};border:1px solid ${C.border};border-radius:16px;padding:18px 18px 20px;">` +
    routeStops(route) +
    // Perforation between route and details
    `${table} style="margin-top:16px;"><tr><td class="tt-perf" style="height:1px;border-top:1px dashed ${C.perforation};font-size:0;line-height:0;">&nbsp;</td></tr></table>` +
    `${table} style="margin-top:14px;">${rows.join("")}</table>` +
    `</td></tr></table>`;

  const text = [`Strecke: ${route}`, `Abfahrt: ${departure}`, ...extra.map((f) => `${f.label}: ${part(f.value).text}`)].join("\n");
  return block(html, text, 22);
}

/**
 * The one-time code of an account mail. One unbroken string (copying gives the
 * bare code; letter-spacing is only visual) right after the "Dein Code:"
 * label, so iOS offers it as one-time-code AutoFill.
 *
 * On a 320 px phone the code has 228 px (outer, card and panel padding). Up
 * to 8 digits fit at 34 px; the longer codes a project can be set to (9–10
 * digits) are set smaller, inline, so it also holds where media queries are
 * ignored. The mail then never scrolls sideways.
 */
export function codeBox(code: string): Block {
  const [size, lineHeight, spacing] = code.length > 8 ? [28, 36, 4] : [34, 42, 6];
  return block(
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;"><tr>` +
      `<td class="tt-panel" align="center" style="background:${C.panel};border:1px solid ${C.border};border-radius:16px;padding:18px 12px 20px;text-align:center;">` +
      `<p class="tt-muted" style="margin:0 0 6px;font-size:13px;line-height:18px;font-weight:600;color:${C.muted};">Dein Code:</p>` +
      // padding-left balances the letter-spacing after the last digit
      `<div class="tt-ink tt-code" style="margin:0;padding-left:${spacing}px;font-family:${MONO};font-size:${size}px;line-height:${lineHeight}px;font-weight:700;letter-spacing:${spacing}px;color:${C.ink};-webkit-user-select:all;user-select:all;">${esc(code)}</div>` +
      `</td></tr></table>`,
    `Dein Code: ${code}`,
    20,
  );
}

/** The one primary action: a bulletproof black pill (full width on phones). */
export function button(label: string, url: string): Block {
  return block(
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" class="tt-btn-t" style="border-collapse:separate;"><tr>` +
      `<td class="tt-btn" align="center" bgcolor="${C.ink}" style="background:${C.ink};border-radius:999px;mso-padding-alt:15px 30px;">` +
      `<a class="tt-btn-a" href="${esc(url)}" target="_blank" style="display:inline-block;padding:15px 30px;font-family:${FONT};font-size:16px;line-height:20px;font-weight:600;color:${C.onInk};text-decoration:none;border-radius:999px;">${esc(label)}</a>` +
      `</td></tr></table>`,
    `${label}:\n${url}`,
    26,
    18,
  );
}

/** A quiet secondary action under the button ("Passwort vergessen? …"). */
export function linkLine(copy: Rich): Block {
  return block(
    `<p class="tt-body" style="margin:0;font-size:15px;line-height:24px;color:${C.body};${WRAP}">${copy.html}</p>`,
    copy.text,
    16,
  );
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

export interface MailSpec {
  /** Plain text; escaped where it appears in HTML. */
  subject: string;
  /** The line inbox lists show under the subject. */
  preheader: string;
  /** Short status line above the headline. */
  kicker?: { label: string; tone: Tone };
  headline: string;
  blocks: Block[];
  /** Why the person gets this mail (footer). */
  reason: string;
}

const STYLE_BASE = `
:root{color-scheme:light dark;supported-color-schemes:light dark;}
body{margin:0!important;padding:0!important;width:100%!important;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;}
table{border-collapse:collapse;mso-table-lspace:0pt;mso-table-rspace:0pt;}
a[x-apple-data-detectors]{color:inherit!important;text-decoration:none!important;font-size:inherit!important;font-family:inherit!important;font-weight:inherit!important;line-height:inherit!important;}
@media only screen and (max-width:480px){
.tt-outer{padding:12px 12px 28px!important;}
.tt-cardpad{padding:28px 20px 26px!important;}
.tt-h1{font-size:24px!important;line-height:30px!important;}
.tt-btn-t{width:100%!important;}
.tt-btn-a{display:block!important;padding:15px 18px!important;}
}`;

// Kept in its own <style>: a client that rejects one block keeps the other.
const STYLE_DARK = `
@media (prefers-color-scheme:dark){
body,.tt-page{background:#121110!important;}
.tt-card{background:#1C1B19!important;border-color:#2E2B28!important;}
.tt-panel{background:#242220!important;border-color:#383430!important;}
.tt-note{background:#272421!important;}
.tt-ink,.tt-h1,.tt-word{color:#F4F2ED!important;}
.tt-body{color:#E4E0D9!important;}
.tt-muted{color:#A7A199!important;}
.tt-link{color:#F4F2ED!important;}
.tt-btn{background:#F4F2ED!important;}
.tt-btn-a{color:#141312!important;}
.tt-dot{background:#F4F2ED!important;}
.tt-ring{border-color:#F4F2ED!important;}
.tt-dash{border-color:#6A655E!important;}
.tt-perf{border-color:#45413C!important;}
.tt-tone-success{color:#5CCB9C!important;}
.tt-tone-warning{color:#F2B84B!important;}
.tt-tone-danger{color:#FF8E7E!important;}
.tt-tone-neutral{color:#A7A199!important;}
}
[data-ogsc] .tt-ink,[data-ogsc] .tt-h1,[data-ogsc] .tt-word,[data-ogsc] .tt-link{color:#F4F2ED!important;}
[data-ogsc] .tt-body{color:#E4E0D9!important;}
[data-ogsc] .tt-muted{color:#A7A199!important;}`;

/** Keeps the inbox preview to the preheader instead of running on into the mail. */
const PREHEADER_FILL = "&#847;&zwnj;&nbsp;".repeat(80);

function wordmark(): string {
  // CSS-only version of the app's LogoMark: yellow tile, filled origin, dotted
  // path, ringed destination (no images in mails).
  const cell = (inner = "", align = "center", valign = "middle") =>
    `<td align="${align}" valign="${valign}" style="width:4px;height:4px;padding:0;font-size:0;line-height:0;">${inner || "&nbsp;"}</td>`;
  const pip = `<div style="width:2px;height:2px;border-radius:1px;background:${C.ink};font-size:0;line-height:0;">&nbsp;</div>`;
  const origin = `<div style="width:5px;height:5px;border-radius:3px;background:${C.ink};font-size:0;line-height:0;">&nbsp;</div>`;
  const dest = `<div style="width:3px;height:3px;border:1.5px solid ${C.ink};border-radius:4px;font-size:0;line-height:0;">&nbsp;</div>`;
  const grid =
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:16px;border-collapse:collapse;">` +
    `<tr>${cell()}${cell()}${cell()}${cell(dest, "right", "top")}</tr>` +
    `<tr>${cell()}${cell()}${cell(pip)}${cell()}</tr>` +
    `<tr>${cell()}${cell(pip)}${cell()}${cell()}</tr>` +
    `<tr>${cell(origin, "left", "bottom")}${cell()}${cell()}${cell()}</tr>` +
    `</table>`;
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;"><tr>` +
    `<td width="26" height="26" align="center" valign="middle" bgcolor="${C.yellow}" style="width:26px;height:26px;padding:0;background:${C.yellow};border-radius:8px;">${grid}</td>` +
    `<td class="tt-word" style="padding-left:10px;font-family:${FONT};font-size:18px;line-height:26px;font-weight:700;letter-spacing:-0.4px;color:${C.ink};">TaxiTeilen</td>` +
    `</tr></table>`;
}

function kickerHtml(k: { label: string; tone: Tone }): string {
  const tone = TONE[k.tone];
  return `<tr><td style="padding:0 0 10px;">` +
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;"><tr>` +
    `<td valign="middle" style="padding:0 8px 0 0;font-size:0;line-height:0;">` +
    `<div style="width:8px;height:8px;border-radius:4px;background:${tone.dot};font-size:0;line-height:0;">&nbsp;</div></td>` +
    `<td valign="middle" class="tt-tone-${k.tone}" style="font-size:14px;line-height:20px;font-weight:600;color:${tone.text};">${esc(k.label)}</td>` +
    `</tr></table></td></tr>`;
}

function footerHtml(reason: string): string {
  const site = siteUrl();
  const host = site.replace(/^https?:\/\//, "");
  const a = (label: string, url: string) =>
    `<a href="${esc(url)}" target="_blank" class="tt-muted" style="color:${C.muted};text-decoration:underline;">${esc(label)}</a>`;
  return `<p class="tt-muted" style="margin:0 0 8px;font-size:13px;line-height:20px;color:${C.muted};">${esc(reason)}</p>` +
    `<p class="tt-muted" style="margin:0;font-size:13px;line-height:20px;color:${C.muted};">` +
    `TaxiTeilen · Taxi teilen, Kosten sparen<br>` +
    `${a(host, site)} &nbsp;·&nbsp; ${a("Impressum", `${site}/impressum`)} &nbsp;·&nbsp; ${a("Datenschutz", `${site}/datenschutz`)}</p>`;
}

export function renderMail(spec: MailSpec): Rendered {
  const rows: string[] = [];
  spec.blocks.forEach((b, i) => {
    const gap = i === 0 ? 16 : Math.max(b.before, spec.blocks[i - 1].after);
    rows.push(`<tr><td style="padding-top:${gap}px;">${b.html}</td></tr>`);
  });

  const html = `<!doctype html>
<html lang="de" dir="ltr" xmlns="http://www.w3.org/1999/xhtml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no,date=no,address=no,email=no,url=no">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${esc(spec.headline)}</title>
<style>${STYLE_BASE}</style>
<style>${STYLE_DARK}</style>
<!--[if mso]><style>body,table,td,p,a{font-family:Arial,Helvetica,sans-serif!important;}.tt-code{font-family:Consolas,'Courier New',monospace!important;}</style><![endif]-->
</head>
<body class="tt-page" style="margin:0;padding:0;background:${C.page};font-family:${FONT};-webkit-font-smoothing:antialiased;">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${esc(spec.preheader)}${PREHEADER_FILL}</div>
<table role="presentation" class="tt-page" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.page}" style="background:${C.page};">
<tr><td class="tt-outer" align="center" style="padding:28px 16px 40px;">
<!--[if mso]><table role="presentation" width="560" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;border-collapse:separate;font-family:${FONT};">
<tr><td style="padding:0 4px 16px;">${wordmark()}</td></tr>
<tr><td class="tt-card tt-cardpad" bgcolor="${C.card}" style="background:${C.card};border:1px solid ${C.border};border-radius:20px;padding:34px 32px 32px;font-family:${FONT};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
${spec.kicker ? kickerHtml(spec.kicker) : ""}<tr><td><h1 class="tt-h1" style="margin:0;font-size:26px;line-height:32px;font-weight:700;letter-spacing:-0.5px;color:${C.ink};${WRAP}">${esc(spec.headline)}</h1></td></tr>
${rows.join("\n")}
</table>
</td></tr>
<tr><td style="padding:20px 8px 0;font-family:${FONT};">${footerHtml(spec.reason)}</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;

  const text = [spec.headline, ...spec.blocks.map((b) => b.text)].join("\n\n") +
    // "-- " is the plain-text signature delimiter (RFC 3676); no em dash in mail text.
    `\n\n-- \n${spec.reason}\nTaxiTeilen · Taxi teilen, Kosten sparen\n${siteUrl()}\n`;

  return { subject: spec.subject, html, text };
}
