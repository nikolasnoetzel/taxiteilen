// Account e-mails (supabase/functions/_shared/emails.ts): every one carries
// the one-time code next to the link, and falls back to the link-only version
// when generateLink returned no usable code.
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { Rendered } from "../../supabase/functions/_shared/emails";

type Templates = typeof import("../../supabase/functions/_shared/emails").templates;
let templates: Templates;

beforeAll(async () => {
  // authLinkValidity() reads Deno.env; siteUrl() falls back to its default
  vi.stubGlobal("Deno", { env: { get: () => undefined } });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  ({ templates } = await import("../../supabase/functions/_shared/emails"));
});

const LINK = "https://taxi-teilen.de/auth/confirm?token_hash=abc&type=signup";
// In HTML the link sits in an attribute, so "&" is written as "&amp;"
const LINK_HTML = LINK.replace(/&/g, "&amp;");
const CODE = "482913";

const cases: [string, (code?: string | null) => Rendered, string][] = [
  ["confirm_signup", (code) => templates.confirm_signup("Anna", LINK, code), "Bitte bestätige deine E-Mail-Adresse"],
  ["confirm_signup_set_password", (code) => templates.confirm_signup_set_password("Anna", LINK, code), "Bitte bestätige deine E-Mail-Adresse"],
  ["reset_password", (code) => templates.reset_password(LINK, false, code), "Passwort zurücksetzen"],
  ["reset_password (pending signup)", (code) => templates.reset_password(LINK, true, code), "Passwort zurücksetzen"],
  ["account_exists", (code) => templates.account_exists(LINK, code), "Du hast bereits ein Konto"],
];

describe.each(cases)("%s", (_name, render, linkOnlySubject) => {
  it("leads with the code: subject, a code block near the top, plain text", () => {
    const mail = render(CODE);
    expect(mail.subject.startsWith(`${CODE} `)).toBe(true);
    expect(mail.html).toContain("Dein Code:");
    // The code as one unbroken string (copyable), before the button
    expect(mail.html.indexOf(`>${CODE}</div>`)).toBeGreaterThan(-1);
    expect(mail.html.indexOf(CODE)).toBeLessThan(mail.html.indexOf(LINK_HTML));
    expect(mail.html).toMatch(/App/);
    expect(mail.html).toContain(`href="${LINK_HTML}"`);
    expect(mail.text).toContain(`Dein Code: ${CODE}`);
    expect(mail.text).toContain(LINK);
    expect(mail.text).toMatch(/Teile den Code mit niemandem/);
  });

  it("keeps the heading free of the code", () => {
    const h1 = render(CODE).html.match(/<h1[^>]*>([^<]*)<\/h1>/);
    expect(h1?.[1]).toBe(linkOnlySubject);
  });

  it.each([undefined, null, "", "12345", "12345678901", "12a456", "<b>1</b>"])("falls back to the link-only mail for code %j", (code) => {
    const mail = render(code);
    expect(mail.subject).toBe(linkOnlySubject);
    expect(mail.html).not.toContain("Dein Code");
    expect(mail.text).not.toContain("Code");
    expect(mail.html).toContain(`href="${LINK_HTML}"`);
    expect(mail.text).toContain(LINK);
  });
});

it("accepts the longer codes a project can be configured for", () => {
  expect(templates.confirm_signup("", LINK, "1234567890").subject).toBe("1234567890 ist dein Bestätigungscode für TaxiTeilen");
});

it("sets 9–10 digit codes smaller so they fit a 320 px phone, still as one string", () => {
  const codeStyle = (code: string) => templates.confirm_signup("Anna", LINK, code).html.match(/<div class="tt-ink tt-code" style="([^"]*)">([^<]*)<\/div>/);
  for (const code of ["482913", "48291305"]) {
    expect(codeStyle(code)?.[1]).toContain("font-size:34px;");
    expect(codeStyle(code)?.[1]).toContain("letter-spacing:6px;");
  }
  for (const code of ["482913051", "4829130517"]) {
    const [, style, text] = codeStyle(code) ?? [];
    expect(text).toBe(code);
    expect(style).toContain("font-size:28px;");
    expect(style).toContain("letter-spacing:4px;");
    expect(style).toContain("padding-left:4px;");
  }
});
