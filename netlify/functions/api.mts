import type { Config, Context } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { termsPayload, formatTime, ALLOWED_ROLES, COMPANY, TERMS_VERSION, CHARGES, NOTE, AUTHORITY_STATEMENT, AGREE_STATEMENT, ESIGN_STATEMENT } from "../../src/terms.mts";
import { buildPdf, type AuthRecord } from "../../src/pdf.mts";

const store = () => getStore({ name: "authorizations", consistency: "strong" });
// Deleted records are moved here (not erased), so a mistaken delete can be undone.
const bin = () => getStore({ name: "authorizations-deleted", consistency: "strong" });
// Office settings, such as who the on-call manager is this week.
const settingsStore = () => getStore({ name: "settings", consistency: "strong" });
type Settings = { managerName?: string; managerEmail?: string; updatedAt?: string; updatedFromIp?: string };
const getSettings = async () => ((await settingsStore().get("office", { type: "json" })) ?? {}) as Settings;
const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "cache-control": "no-store" } });
const bad = (msg: string, status = 400) => json({ error: msg }, status);

const newId = () => randomBytes(12).toString("base64url"); // 16 chars, unguessable
const ID_RE = /^[A-Za-z0-9_-]{16}$/;
const clean = (v: unknown, max = 300) => (typeof v === "string" ? v.trim().slice(0, max) : "");

async function load(id: string) {
  if (!ID_RE.test(id)) return null;
  return (await store().get(id, { type: "json" })) as AuthRecord | null;
}

function officeOk(req: Request) {
  const want = Netlify.env.get("OFFICE_PASSCODE");
  const got = req.headers.get("x-office-passcode") ?? "";
  if (!want) return false;
  const a = Buffer.from(want), b = Buffer.from(got);
  return a.length === b.length && timingSafeEqual(a, b);
}

export default async (req: Request, context: Context) => {
  const url = new URL(req.url);
  const parts = url.pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean);
  const method = req.method;

  try {
    // GET /api/terms
    if (parts[0] === "terms" && method === "GET") return json({ ...termsPayload(), yourIp: context.ip ?? "" });

    // POST /api/requests  (tech creates a link)
    if (parts[0] === "requests" && parts.length === 1 && method === "POST") {
      const body = await req.json().catch(() => ({}));
      const rec: AuthRecord = {
        id: newId(),
        status: "pending",
        createdAt: new Date().toISOString(),
        techName: clean(body.techName, 80) || undefined,
        location: clean(body.location, 300) || undefined,
        issue: clean(body.issue, 1000) || undefined,
      };
      await store().setJSON(rec.id, rec, { onlyIfNew: true });
      return json({ id: rec.id });
    }

    // GET /api/statuses?ids=a,b,c  (tech page: status icons for recent links)
    if (parts[0] === "statuses" && method === "GET") {
      const ids = (url.searchParams.get("ids") ?? "").split(",").filter((x) => ID_RE.test(x)).slice(0, 30);
      const recs = await Promise.all(ids.map((x) => load(x)));
      const statuses: Record<string, string> = {};
      ids.forEach((x, i) => (statuses[x] = recs[i]?.status ?? "missing"));
      return json({ statuses });
    }

    if (parts[0] === "requests" && parts[1]) {
      const id = parts[1];
      const action = parts[2];

      // POST /api/requests/new/sign  (customer used the plain link with no tech details)
      if (id === "new" && action === "sign" && method === "POST") {
        const rec: AuthRecord = { id: newId(), status: "pending", createdAt: new Date().toISOString() };
        return sign(rec, req, context, true);
      }

      const rec = await load(id);
      if (!rec) return bad("This authorization link was not found.", 404);

      // GET /api/requests/:id  (customer page loads details)
      if (!action && method === "GET") {
        return json({
          id: rec.id,
          status: rec.status,
          location: rec.location ?? "",
          issue: rec.issue ?? "",
          techName: rec.techName ?? "",
          signedAt: rec.signed?.at,
          signedName: rec.signed?.name,
          declinedAt: rec.declined?.at,
          terms: termsPayload(),
          yourIp: context.ip ?? "",
        });
      }

      // GET /api/requests/:id/status  (tech page polls)
      if (action === "status" && method === "GET") {
        return json({
          status: rec.status,
          signedAt: rec.signed?.at,
          name: rec.signed?.name,
          role: rec.signed?.role,
          company: rec.signed?.company,
          declinedAt: rec.declined?.at,
          declinedName: rec.declined?.name,
          declineReason: rec.declined?.reason,
        });
      }

      // POST /api/requests/:id/decline  (customer does not approve)
      if (action === "decline" && method === "POST") {
        if (rec.status === "signed") return bad("This authorization has already been approved.", 409);
        const b = await req.json().catch(() => ({}));
        rec.status = "declined";
        rec.declined = {
          at: new Date().toISOString(),
          name: clean(b.name, 120) || undefined,
          reason: clean(b.reason, 500) || undefined,
          ip: context.ip,
          userAgent: (req.headers.get("user-agent") ?? "").slice(0, 300),
        };
        await store().setJSON(rec.id, rec);
        return json({ ok: true, declinedAt: rec.declined.at });
      }

      // POST /api/requests/:id/sign
      if (action === "sign" && method === "POST") {
        if (rec.status === "signed") return bad("This authorization has already been signed.", 409);
        return sign(rec, req, context, false);
      }

      // GET /api/requests/:id/pdf
      if (action === "pdf" && method === "GET") {
        if (rec.status !== "signed") return bad("Not signed yet.", 409);
        const bytes = await buildPdf(rec);
        const safeName = (rec.signed?.name ?? "customer").replace(/[^A-Za-z0-9]+/g, "-").slice(0, 40);
        const date = rec.signed!.at.slice(0, 10);
        return new Response(bytes, {
          headers: {
            "content-type": "application/pdf",
            "content-disposition": `inline; filename="ERA-Emergency-Authorization-${date}-${safeName}.pdf"`,
            "cache-control": "no-store",
          },
        });
      }
    }

    // GET /api/office/list
    if (parts[0] === "office" && parts[1] === "list" && method === "GET") {
      if (!officeOk(req)) return bad("Wrong passcode.", 401);
      const rows = (await loadAll()).map((r) => ({
        id: r.id,
        status: r.status,
        createdAt: r.createdAt,
        signedAt: r.signed?.at,
        techName: r.techName,
        location: r.location,
        issue: r.issue,
        name: r.signed?.name,
        role: r.signed?.role,
        company: r.signed?.company,
        poNumber: r.signed?.poNumber,
        phone: r.signed?.phone,
        email: r.signed?.email,
        serviceAddress: r.signed?.serviceAddress,
        ip: r.signed?.ip ?? r.declined?.ip,
        declinedAt: r.declined?.at,
        declinedName: r.declined?.name,
        declineReason: r.declined?.reason,
      }));
      return json({ rows });
    }

    // GET/POST /api/office/settings  (on-call manager who is emailed on each approval)
    if (parts[0] === "office" && parts[1] === "settings") {
      if (!officeOk(req)) return bad("Wrong passcode.", 401);
      if (method === "GET") {
        const s = await getSettings();
        return json({ managerName: s.managerName ?? "", managerEmail: s.managerEmail ?? "", updatedAt: s.updatedAt });
      }
      if (method === "POST") {
        const b = await req.json().catch(() => ({}));
        const emails = clean(b.managerEmail, 400).split(/[,;\s]+/).filter(Boolean);
        if (emails.length === 0) return bad("Enter at least one email address.");
        if (emails.length > 5) return bad("Enter at most 5 email addresses.");
        const badOne = emails.find((e) => !EMAIL_RE.test(e));
        if (badOne) return bad(`"${badOne}" is not a valid email address.`);
        const s: Settings = {
          managerName: clean(b.managerName, 120) || undefined,
          managerEmail: emails.join(", "),
          updatedAt: new Date().toISOString(),
          updatedFromIp: context.ip,
        };
        await settingsStore().setJSON("office", s);
        return json({ ok: true, ...s });
      }
    }

    // POST /api/office/delete  { id }  -> moves the record to the recycle bin
    if (parts[0] === "office" && parts[1] === "delete" && method === "POST") {
      if (!officeOk(req)) return bad("Wrong passcode.", 401);
      const { id } = await req.json().catch(() => ({}));
      const rec = await load(String(id ?? ""));
      if (!rec) return bad("Record not found.", 404);
      await bin().setJSON(rec.id, { ...rec, deletedAt: new Date().toISOString(), deletedFromIp: context.ip });
      await store().delete(rec.id);
      return json({ ok: true });
    }

    // GET /api/office/export  (CSV download)
    if (parts[0] === "office" && parts[1] === "export" && method === "GET") {
      if (!officeOk(req)) return bad("Wrong passcode.", 401);
      const origin = url.origin;
      const header = ["Status", "Signed At", "Customer Name", "Role", "Company / Property", "PO Number", "Phone", "Email",
        "Service Address", "Issue", "Technician", "Link Created", "IP Address", "Terms Version", "Authorization ID", "PDF Link"];
      const lines = (await loadAll()).map((r) => [
        r.status === "signed" ? "Signed"
          : r.status === "declined"
            ? `Declined ${formatTime(r.declined!.at)}` + (r.declined!.name ? ` by ${r.declined!.name}` : "") + (r.declined!.reason ? ` (reason: ${r.declined!.reason})` : "")
            : "Waiting",
        r.signed ? formatTime(r.signed.at) : "",
        r.signed?.name, r.signed?.role, r.signed?.company, r.signed?.poNumber, r.signed?.phone, r.signed?.email,
        r.signed?.serviceAddress ?? r.location, r.issue, r.techName,
        formatTime(r.createdAt), r.signed?.ip ?? r.declined?.ip, r.signed?.terms.version, r.id,
        r.status === "signed" ? `${origin}/api/requests/${r.id}/pdf` : "",
      ]);
      const csv = "\uFEFF" + [header, ...lines].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
      const today = new Date().toISOString().slice(0, 10);
      return new Response(csv, {
        headers: {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="ERA-Emergency-Authorizations-${today}.csv"`,
          "cache-control": "no-store",
        },
      });
    }

    return bad("Not found.", 404);
  } catch (err) {
    console.error("api error", url.pathname, err);
    const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return json({ error: "Something went wrong. Please try again.", detail }, 500);
  }
};

async function loadAll() {
  const s = store();
  const { blobs } = await s.list();
  const recs = (await Promise.all(blobs.map((b) => s.get(b.key, { type: "json" })))) as (AuthRecord | null)[];
  return recs
    .filter((r): r is AuthRecord => !!r)
    .sort((a, b) => (b.signed?.at ?? b.declined?.at ?? b.createdAt).localeCompare(a.signed?.at ?? a.declined?.at ?? a.createdAt));
}

function csvCell(v: unknown) {
  let t = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; // keep spreadsheet apps from treating text as a formula
  return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

// Send each newly signed authorization to the live Google Sheet (via Zapier).
async function sendToSheet(rec: AuthRecord, origin: string) {
  const hook = Netlify.env.get("SHEET_WEBHOOK_URL");
  if (!hook || !rec.signed) return;
  const s = rec.signed;
  const managerEmail = (await getSettings().catch(() => ({}) as Settings)).managerEmail ?? "";
  const payload = {
    managerEmail,
    signedAt: formatTime(s.at),
    name: s.name,
    role: s.role,
    company: s.company ?? "",
    poNumber: s.poNumber ?? "",
    phone: s.phone,
    email: s.email,
    serviceAddress: s.serviceAddress,
    issue: rec.issue ?? "",
    techName: rec.techName ?? "",
    createdAt: formatTime(rec.createdAt),
    ip: s.ip ?? "",
    termsVersion: s.terms.version,
    id: rec.id,
    pdfUrl: `${origin}/api/requests/${rec.id}/pdf`,
  };
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(hook, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
      if (res.ok) return;
      console.error("sheet webhook failed", res.status, await res.text());
    } catch (err) {
      console.error("sheet webhook error", err);
    }
    await new Promise((r) => setTimeout(r, 1000 * attempt));
  }
}

async function sign(rec: AuthRecord, req: Request, context: Context, isNew: boolean) {
  const b = await req.json().catch(() => ({}));
  const name = clean(b.name, 120);
  const role = clean(b.role, 60);
  const company = clean(b.company, 160);
  const poNumber = clean(b.poNumber, 80);
  const phone = clean(b.phone, 40);
  const email = clean(b.email, 160);
  const serviceAddress = clean(b.serviceAddress, 300);
  const signatureTyped = clean(b.signatureTyped, 120);
  const signatureImage = typeof b.signatureImage === "string" && b.signatureImage.length < 400_000 ? b.signatureImage : undefined;

  if (!name || !phone || !email || !serviceAddress || !signatureTyped) return bad("Please fill in every required field.");
  if (!/^\S+@\S+\.\S+$/.test(email)) return bad("Please enter a valid email address.");
  if ((phone.match(/\d/g) ?? []).length < 10) return bad("Please enter a valid phone number.");
  if (!ALLOWED_ROLES.includes(role))
    return bad("Only the owner, property manager or another party responsible for the charges can approve this service.");
  if (b.agreeAuthority !== true || b.agreeCharges !== true) return bad("Please check both boxes to agree.");
  if (signatureImage && !signatureImage.startsWith("data:image/png;base64,")) return bad("Invalid signature image.");

  if (isNew) rec.location = serviceAddress;

  rec.status = "signed";
  rec.signed = {
    at: new Date().toISOString(),
    name, role, company: company || undefined, poNumber: poNumber || undefined, phone, email, serviceAddress, signatureTyped, signatureImage,
    ip: context.ip,
    userAgent: (req.headers.get("user-agent") ?? "").slice(0, 300),
    terms: {
      version: TERMS_VERSION,
      company: COMPANY,
      charges: CHARGES,
      note: NOTE,
      authorityStatement: AUTHORITY_STATEMENT,
      agreeStatement: AGREE_STATEMENT,
      esignStatement: ESIGN_STATEMENT,
    },
  };
  await store().setJSON(rec.id, rec);
  context.waitUntil(sendToSheet(rec, new URL(req.url).origin));
  return json({ ok: true, id: rec.id, signedAt: rec.signed.at });
}

export const config: Config = { path: "/api/*" };
