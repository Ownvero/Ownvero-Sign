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
];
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
