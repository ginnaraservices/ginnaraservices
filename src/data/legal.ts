/**
 * Business details shown on the Terms, Privacy and Cookies pages.
 * `legalName`, `companyNumber` and `address` are shown only once filled in — ask the client for them.
 */
export const LEGAL = {
  tradingName: "Ginnara Cleaning Service",
  /** e.g. "Ginnara Services Ltd" — leave empty if the business trades under its trading name */
  legalName: "",
  /** Companies House number, if it is a limited company */
  companyNumber: "",
  /** Registered or trading address (UK law asks for a geographic address) */
  address: "",
  email: "hello@ginnaraservices.co.uk",
  phone: "+44 7346 739006",
  updated: "9 December 2026",
};

/** "Ginnara Cleaning Service (Ginnara Services Ltd, company no. 123, 1 Street, London)" — only the parts that are filled in */
export function businessLine() {
  const extra = [LEGAL.legalName, LEGAL.companyNumber && `company no. ${LEGAL.companyNumber}`, LEGAL.address].filter(Boolean).join(", ");
  return extra ? `${LEGAL.tradingName} (${extra})` : LEGAL.tradingName;
}
