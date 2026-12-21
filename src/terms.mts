// Single source of truth for the wording customers agree to.
// When the wording changes, bump TERMS_VERSION so every record shows
// exactly which version the customer saw.
export const COMPANY = "Emergency Response Associates";
export const TERMS_VERSION = "2026-12-17";

export const CHARGES = [
  "Emergency service call rate: $395.00. This includes up to 1 hour of total travel and 1 hour of service.",
  "Each additional hour will be billed at $150.00.",
  "Parts are not included in these prices.",
];

export const NOTE =
  "Questions about warranty or coverage will be reviewed by our office the next business day. This authorization is required before a technician can be dispatched.";

export const AUTHORITY_STATEMENT =
  "I am authorized to request this emergency service for this property, and I am responsible for, or authorized to approve, these charges.";

export const AGREE_STATEMENT = "I agree to the emergency service charges listed above.";

export const ESIGN_STATEMENT =
  "By signing below, I agree that my electronic signature is the legal equivalent of my handwritten signature.";

// Roles that may approve charges. Tenants and inspectors may not (per ERA On Call Procedure).
export const ALLOWED_ROLES = [
  "Owner",
  "Property manager",
  "Maintenance / facilities",
  "Other authorized representative",
];
export const BLOCKED_ROLES = ["Tenant", "Inspector / L&I"];

export const TIME_ZONE = "America/New_York";

export function termsPayload() {
  return {
    company: COMPANY,
    version: TERMS_VERSION,
    charges: CHARGES,
    note: NOTE,
    authorityStatement: AUTHORITY_STATEMENT,
    agreeStatement: AGREE_STATEMENT,
    esignStatement: ESIGN_STATEMENT,
    allowedRoles: ALLOWED_ROLES,
    blockedRoles: BLOCKED_ROLES,
  };
}

export function formatTime(iso: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    dateStyle: "medium",
    timeStyle: "long",
  }).format(new Date(iso));
}
