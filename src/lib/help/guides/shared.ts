import { affects, example, fields, problems, steps, text, tip, warning, type Guide } from "../types";

/** The same two screens in each portal, so the same words, on that portal's own addresses. */
const askGuide = (slug: string, audience: "staff" | "client", base: "/help" | "/client/app/help"): Guide => ({
  slug, title: "Ask the support team a question", audience: [audience], section: "account",
  summary: "Send a question from inside the app, read the answer and write back.",
  who: "Anybody who is signed in.",
  covers: [{ route: `${base}/ask` }, { route: `${base}/questions/$id` }], migration: "0024_help_and_support.sql",
  words: "help support contact problem question stuck email phone complain",
  body: [
    steps("Ask",
      "Press **Help**, then **Ask for help**.",
      "Under **What is it about?**, choose the closest subject.",
      "Type a **Short title**, then write what happened under **Your question**.",
      "Press **Send question**."),
    steps("Read the answer",
      "A number on the help button means there is an answer you haven't read.",
      "Open **Ask for help**. Your question says **New answer** under **Your questions**.",
      "Open it to read the answer. To reply, type under **Add a message** and press **Send message**.",
      "Press **Close question** when you are done. Writing in it again opens it again."),
    fields("The question form",
      ["What is it about?", "needed", "Sends it to somebody who knows the subject."],
      ["Short title", "needed", "A few words, up to 120 letters."],
      ["Your question", "needed", "What you were doing, what you expected and what you saw."]),
    example("A question that gets a quick answer", "Title: “I can't save a photo”. Question: “I pressed Add and chose a photo from my phone. It loads, then nothing appears. It started this morning.”"),
    affects(["Your colleagues", "Can't read your question, and neither can your manager. Only you and the support team can."]),
    problems(
      ["“Asking for help isn't switched on yet.”", "This part isn't running yet. Write to the email address on that page for now."],
      ["It says I have 5 questions waiting", "You can have 5 open at once. Add to one of them, or close one you no longer need."],
      ["It says I reached the limit", "You can ask 10 questions a day. Add a message to one you already asked, or try again later."]),
    warning("Never write a password, PIN or code in a question. Support never needs them."),
  ],
});

/** Printed documents: the same page for staff and clients, so the same guide. */
export const sharedGuides: Guide[] = [
  askGuide("ask-support", "staff", "/help"),
  askGuide("ask-spruceland", "client", "/client/app/help"),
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
