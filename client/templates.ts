import { draftSchema } from "../shared/model";
const briefs = [
  [
    "Professional services",
    "Services agreement",
    "Scope of work",
    "{{provider}} will deliver the services described below to {{client}}. Changes to scope require written approval from both parties.",
    "Fees and expenses",
    "Invoices are due within {{days}} days of receipt. Expenses require the client’s written approval before they are incurred.",
  ],
  [
    "Legal",
    "Mutual non-disclosure agreement",
    "Permitted purpose",
    "{{provider}} and {{client}} may exchange confidential information to evaluate a potential partnership. Each party will use that information only for this purpose.",
    "Safeguards",
    "Each party will limit access to people who need the information and are bound by confidentiality duties. These duties exclude information already public through lawful means.",
  ],
  [
    "Sales",
    "Project proposal",
    "The opportunity",
    "{{provider}} proposes the following work for {{client}}. The project begins once the parties confirm the scope and timetable.",
    "Deliverables",
    "The team will share a first draft for review, incorporate one round of consolidated feedback and deliver final files to the agreed contact.",
  ],
  [
    "People",
    "Offer of employment",
    "Appointment",
    "{{provider}} offers {{client}} the position of {{position}}. The proposed start date is {{start}}.",
    "Before you start",
    "Please review the enclosed employment terms and confirm the proposed start date in writing.",
  ],
  [
    "Procurement",
    "Purchase order",
    "Supply",
    "{{provider}} will supply the items listed below to {{client}} by {{delivery}}.",
    "Inspection",
    "The buyer will inspect the goods on arrival and report defects in writing within {{days}} days.",
  ],
  [
    "Property",
    "Property inspection record",
    "Premises",
    "{{provider}} and {{client}} record the condition of {{address}} as at {{date}}.",
    "Inspection notes",
    "| Area | Condition | Agreed action |\n| Entrance | {{condition}} | {{action}} |",
  ],
  [
    "Construction",
    "Variation order",
    "Change to works",
    "At the request of {{client}}, {{provider}} will vary the works at {{site}} as follows.\n\n{{variation}}",
    "Programme",
    "The revised completion date is {{date}}. Other terms of the original contract remain unchanged.",
  ],
  [
    "Recruitment",
    "Recruitment assignment",
    "Search brief",
    "{{client}} appoints {{provider}} to recruit a {{position}}. The recruiter will assess candidates against {{criteria}} and provide a shortlist by {{delivery}}.",
    "Introductions and fees",
    "The recruiter will confirm permission before sharing a candidate profile. The client will restrict access to its hiring team and report any prior introduction before interview.\n\nThe placement fee becomes due when the selected candidate starts work. The client will pay within {{days}} days of receiving an invoice.",
  ],
  [
    "Consulting",
    "Statement of work",
    "Project and scope",
    "This statement of work supplements {{reference}} between {{provider}} and {{client}}. Work begins on {{start}}.",
    "Delivery and review",
    "The provider will deliver the work by {{delivery}}. The client will confirm acceptance or identify gaps against the following criteria within {{reviewDays}} days.\n\n{{criteria}}\n\n## Changes and payment\nBoth parties must approve any change to scope, dates or price in writing. The provider may invoice on acceptance. Payment is due within {{days}} days.",
  ],
  [
    "Commercial",
    "Commercial order form",
    "Order {{reference}}",
    "{{client}} orders the following from {{provider}} under {{agreement}}.",
    "Fulfilment",
    "Deliver to {{address}} by {{delivery}}. Include the order reference on each delivery note and invoice. Report any expected delay to {{contact}} before dispatch.\n\n## Charges\nThe buyer will pay the agreed total within {{days}} days of receipt of a correct invoice. Additional charges require prior written authorisation.",
  ],
  [
    "Agency",
    "Creative agency agreement",
    "Campaign brief",
    "{{client}} commissions {{provider}} to deliver {{campaign}} by {{delivery}}.",
    "Creative review",
    "The client will appoint {{contact}} to return consolidated feedback within {{reviewDays}} days of each submission. The agency will obtain written clearance before publication or third-party spending.\n\n## Rights and material\nThe agreed usage rights are as follows.\n\n{{rights}}\n\nThe agency will identify third-party licences and restrictions before handing over the final assets.",
  ],
  [
    "Commercial",
    "Contract amendment",
    "Agreement being amended",
    "{{provider}} and {{client}} agree to amend {{reference}} with effect from {{start}}.",
    "Revised wording",
    "The parties replace {{section}} in full with the following wording.\n\n{{replacement}}\n\n## Continuing terms\nThis amendment governs the change described above. All unaffected terms of the original agreement continue to apply.",
  ],
  [
    "Commercial",
    "Renewal agreement",
    "New term",
    "{{provider}} and {{client}} renew {{reference}} for the period from {{start}} to {{end}} inclusive.",
    "Charges and notice",
    "The charges for the renewed term are {{charges}}. The parties will review the next term at least {{notice}} days before the end date. Notices must be sent to {{contact}}.\n\n## Continuing terms\nThe existing agreement continues for this term except for the changes set out here. Any further extension requires written agreement.",
  ],
  [
    "Sales",
    "Quotation",
    "Quoted work",
    "{{provider}} offers the following work to {{client}} under quotation {{reference}}. This quotation is open for acceptance until {{validUntil}} inclusive.",
    "Delivery and payment",
    "The provider will complete the work by {{delivery}}. The quoted total covers only the work described above. Changes require a revised price agreed in writing.\n\nThe provider will invoice on completion. Payment is due within {{days}} days of receipt.",
  ],
  [
    "Procurement",
    "Supplier agreement",
    "Goods and specification",
    "{{provider}} will supply {{client}} with {{goods}} in accordance with {{specification}}. The first delivery to {{address}} is due by {{delivery}}.",
    "Quality and remedies",
    "The client will inspect each delivery within {{reviewDays}} days. The supplier will collect and replace any agreed nonconforming items at its expense.\n\n## Orders and invoicing\nThe parties will confirm quantities and prices in writing before dispatch. Each invoice must identify the accepted purchase order. Payment is due within {{days}} days of receipt.",
  ],
];

export const pricing: Record<
  string,
  { label: string; scope?: string; required?: boolean }
> = {
  "Services agreement": { label: "Project fee", scope: "Project scope" },
  "Project proposal": { label: "Project fee", scope: "Project scope" },
  "Recruitment assignment": { label: "Placement fee", required: true },
  "Statement of work": {
    label: "Project fee",
    scope: "Project scope",
    required: true,
  },
  "Commercial order form": {
    label: "Order total",
    scope: "Items and quantities",
    required: true,
  },
  "Creative agency agreement": {
    label: "Agency fee",
    scope: "Deliverables and revisions",
    required: true,
  },
  Quotation: {
    label: "Quoted price",
    scope: "Description of work",
    required: true,
  },
};
export const templates = briefs.map(([kind, title, a, b, c, d]) =>
  draftSchema.parse({
    title,
    header: kind,
    body:
      "## " +
      a +
      "\n" +
      b +
      "\n\n## " +
      c +
      "\n" +
      d +
      "\n\n## Acceptance\nThe parties confirm their agreement by signing this document.",
    terms: { ...draftSchema.parse({ title }).terms, kind },
  }),
);
