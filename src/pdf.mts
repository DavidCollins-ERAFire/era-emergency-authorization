import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { LOGO_PNG_BASE64 } from "./logo.mts";
import { formatTime } from "./terms.mts";

export type AuthRecord = {
  id: string;
  status: "pending" | "signed" | "declined";
  createdAt: string;
  techName?: string;
  location?: string;
  issue?: string;
  // Kept even if the customer later changes their mind and approves.
  declined?: { at: string; name?: string; reason?: string; ip?: string; userAgent?: string };
  signed?: {
    at: string;
    name: string;
    role: string;
    company?: string;
    poNumber?: string;
    phone: string;
    email: string;
    serviceAddress: string;
    signatureTyped: string;
    signatureImage?: string; // data:image/png;base64,...
    ip?: string;
    userAgent?: string;
    terms: {
      version: string;
      company: string;
      charges: string[];
      note: string;
      authorityStatement: string;
      agreeStatement: string;
      esignStatement: string;
    };
  };
};

function wrap(text: string, font: PDFFont, size: number, maxWidth: number) {
  const lines: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/)) {
      const test = line ? line + " " + word : word;
      if (font.widthOfTextAtSize(test, size) > maxWidth && line) {
        lines.push(line);
        line = word;
      } else line = test;
    }
    lines.push(line);
  }
  return lines;
}

// pdf-lib's standard fonts only cover WinAnsi; replace anything else.
function safe(s: string | undefined) {
  return (s ?? "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[^\x20-\x7E\xA0-\xFF\n]/g, "?");
}

export async function buildPdf(rec: AuthRecord): Promise<Uint8Array> {
  const s = rec.signed!;
  const doc = await PDFDocument.create();
  doc.setTitle(`Emergency Service Authorization ${rec.id}`);
  doc.setAuthor(s.terms.company);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const logo = await doc.embedPng(LOGO_PNG_BASE64);

  const W = 612, H = 792, M = 54, CW = W - M * 2;
  let page: PDFPage = doc.addPage([W, H]);
  let y = H - M;

  const ensure = (h: number) => {
    if (y - h < M) {
      page = doc.addPage([W, H]);
      y = H - M;
    }
  };
  const text = (t: string, opts: { size?: number; f?: PDFFont; color?: number; gap?: number; indent?: number } = {}) => {
    const size = opts.size ?? 10.5, f = opts.f ?? font, indent = opts.indent ?? 0;
    for (const line of wrap(safe(t), f, size, CW - indent)) {
      ensure(size + 4);
      page.drawText(line, { x: M + indent, y: y - size, size, font: f, color: rgb(opts.color ?? 0.1, opts.color ?? 0.1, opts.color ?? 0.1) });
      y -= size + 4;
    }
    y -= opts.gap ?? 0;
  };
  const rule = () => {
    ensure(14);
    y -= 6;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.75, color: rgb(0.75, 0.75, 0.75) });
    y -= 10;
  };
  const field = (label: string, value: string | undefined) => {
    if (!value) return;
    ensure(14);
    page.drawText(safe(label), { x: M, y: y - 10.5, size: 10.5, font: bold, color: rgb(0.25, 0.25, 0.25) });
    const lines = wrap(safe(value), font, 10.5, CW - 140);
    for (const l of lines) {
      ensure(14);
      page.drawText(l, { x: M + 140, y: y - 10.5, size: 10.5, font, color: rgb(0.1, 0.1, 0.1) });
      y -= 14.5;
    }
  };

  const lw = 220, lh = (logo.height / logo.width) * lw;
  page.drawImage(logo, { x: M, y: y - lh, width: lw, height: lh });
  y -= lh + 18;

  text("Emergency Service Authorization", { size: 18, f: bold, gap: 2 });
  text(`Authorization ID: ${rec.id}`, { size: 9, color: 0.4 });
  text(`Signed: ${formatTime(s.at)}`, { size: 9, color: 0.4, gap: 4 });
  rule();

  text("Service request", { size: 12, f: bold, gap: 4 });
  field("Service location", rec.location);
  field("Issue reported", rec.issue);
  field("Technician", rec.techName);
  y -= 4;
  rule();

  text("Charges agreed to", { size: 12, f: bold, gap: 4 });
  for (const c of s.terms.charges) text("-  " + c, { indent: 6, gap: 2 });
  text(s.terms.note, { size: 9.5, color: 0.35, gap: 4 });
  rule();

  text("Customer", { size: 12, f: bold, gap: 4 });
  field("Name", s.name);
  field("Role", s.role);
  field("Company / property", s.company);
  field("PO number", s.poNumber);
  field("Phone", s.phone);
  field("Email", s.email);
  field("Service address", s.serviceAddress);
  y -= 4;
  rule();

  text("Customer confirmed", { size: 12, f: bold, gap: 4 });
  text("[X]  " + s.terms.authorityStatement, { gap: 2 });
  text("[X]  " + s.terms.agreeStatement, { gap: 2 });
  text(s.terms.esignStatement, { size: 9.5, color: 0.35, gap: 8 });

  if (s.signatureImage?.startsWith("data:image/png;base64,")) {
    try {
      const png = await doc.embedPng(s.signatureImage);
      const sw = 220, sh = Math.min((png.height / png.width) * sw, 90);
      ensure(sh + 10);
      page.drawImage(png, { x: M, y: y - sh, width: (png.width / png.height) * sh, height: sh });
      y -= sh + 4;
    } catch {
      /* ignore a bad image; typed signature still recorded */
    }
  }
  ensure(16);
  page.drawLine({ start: { x: M, y }, end: { x: M + 260, y }, thickness: 0.75, color: rgb(0.3, 0.3, 0.3) });
  y -= 4;
  text(`Signed by: ${s.signatureTyped}`, { f: bold, gap: 10 });
  rule();

  text("Record details", { size: 10, f: bold, gap: 2 });
  text(`Terms version: ${s.terms.version}`, { size: 8.5, color: 0.4 });
  text(`Link created: ${formatTime(rec.createdAt)}`, { size: 8.5, color: 0.4 });
  text(`Signed: ${formatTime(s.at)} (${s.at} UTC)`, { size: 8.5, color: 0.4 });
  if (s.ip) text(`IP address: ${s.ip}`, { size: 8.5, color: 0.4 });
  if (s.userAgent) text(`Device: ${s.userAgent}`, { size: 8.5, color: 0.4 });

  return doc.save();
}
