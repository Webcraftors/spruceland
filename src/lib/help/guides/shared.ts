import { affects, example, problems, steps, text, tip, type Guide } from "../types";

/** Printed documents: the same page for staff and clients, so the same guide. */
export const sharedGuides: Guide[] = [
  {
    slug: "print-job-card", title: "Print a job card or save it as a PDF", audience: ["staff", "client"], section: "jobs",
    summary: "Open the official record of a repair and print it, or keep it as a PDF.",
    who: "STGL staff who can see the job, and client users who can see the ticket.",
    covers: [{ route: "/jobcard/$id" }],
    words: "pdf download share record signature",
    body: [
      text("The printable job card is the official record of one visit: the equipment, the fault, the work done, the technician and who signed."),
      steps("Print or save",
        "Open the job or the ticket and press **Printable job card**.",
        "Check the reference and revision at the top.",
        "Press **Print / Save as PDF**.",
        "In the print window, choose your printer, or choose to save as a PDF.",
        "Press **Back** to return."),
      example("Which card to send", "Card JC-0001 has revisions 1 and 2. Revision 1 says “Superseded” on the ticket, so send revision 2."),
      affects(["Anyone you send it to", "Sees the names, employee ID and signature on the card. Send it only to people who should have them."]),
      problems(
        ["The company address or phone number is wrong", "Those come from the company details in the STGL settings. An administrator can correct them."],
        ["The card shows **Awaiting client approval**", "Nobody at the client has approved this repair in their portal yet. The card can still be printed."]),
    ],
  },
  {
    slug: "print-finance-document", title: "Print a quotation or invoice", audience: ["staff", "client"], section: "money",
    summary: "Open a clean copy of a finance document to print or save as a PDF.",
    who: "Staff with a finance permission, and client users who may see their company's documents.",
    covers: [{ route: "/document/$id" }], mentions: [{ route: "/client/app/billing" }, { route: "/financials", tab: "invoices" }], migration: "0014_sales_documents_and_payments.sql",
    words: "pdf download save copy",
    body: [
      steps("Print or save",
        "Open the quotation, invoice or credit note and press **Print / PDF**. It opens in a new tab.",
        "Check the number, the client and the total.",
        "Press **Print / Save as PDF**.",
        "Choose your printer, or choose to save as a PDF.",
        "Close the tab, or press **Back**."),
      example("Naming the file", "Save it under the document's number, such as INV-0001, so you can find it later."),
      affects(["Whoever receives it", "Gets the document as it is now. If it is revised later, send the new one."]),
      problems(
        ["The new tab doesn't open", "Your browser blocked it. Allow pop-ups for this site and press the button again."],
        ["The logo or bank details are missing", "They come from the document template and bank accounts in STGL's finance settings."],
        ["The page prints with a web address at the edge", "Turn off headers and footers in the print window."]),
      tip("On a phone, the print window usually has a share or save button that makes a PDF."),
    ],
  },
];
