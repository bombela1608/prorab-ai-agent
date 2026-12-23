import { describe, expect, it } from "vitest";
import { newId } from "@/platform/ids";
import { EmailNotSentError, type Email, type EmailSender } from "./index";

export interface EmailSenderHarness {
  sender: EmailSender;
  /** Returns the email that arrived for this address, or undefined. */
  received(to: string): Promise<
    | {
        subject: string;
        fromName?: string;
        text: string;
        html?: string;
        replyTo?: string;
        attachments?: { fileName: string; contentType: string; size: number }[];
        /** The headers Message-ID, List-Unsubscribe and List-Unsubscribe-Post, when the test asks for them. */
        headers?: Record<string, string>;
      }
    | undefined
  >;
  /** A sender that cannot reach its service. */
  broken(): EmailSender;
}

/** Tests that every EmailSender adapter must pass. */
export function emailSenderContract(name: string, harness: () => EmailSenderHarness) {
  describe(`EmailSender contract: ${name}`, () => {
    const email = (to: string): Email => ({
      to,
      subject: "Your invoice 1001",
      text: "The invoice is attached.",
      html: "<p>The invoice is attached.</p>",
      replyTo: "office@alpha.example",
    });

    it("delivers subject, text, HTML and reply address", async () => {
      const to = `${newId()}@customer.example`;
      const { sender, received } = harness();
      const { messageId } = await sender.send(email(to));
      expect(messageId).toBeTruthy();
      const arrived = await received(to);
      expect(arrived).toMatchObject({
        subject: "Your invoice 1001",
        text: expect.stringContaining("The invoice is attached."),
        html: expect.stringContaining("<p>The invoice is attached.</p>"),
        replyTo: "office@alpha.example",
      });
    });

    it("delivers attached files with their name, type and size", async () => {
      const to = `${newId()}@customer.example`;
      const { sender, received } = harness();
      const content = new TextEncoder().encode("%PDF-1.7 invoice");
      await sender.send({ ...email(to), attachments: [{ fileName: "INV-1001.pdf", contentType: "application/pdf", content }] });
      expect((await received(to))?.attachments).toEqual([{ fileName: "INV-1001.pdf", contentType: "application/pdf", size: content.length }]);
    });

    // #418: the name of a company goes into the subject and the sender name; a line break there would add a header.
    it("puts the subject and the sender name on one line", async () => {
      const to = `${newId()}@customer.example`;
      const { sender, received } = harness();
      await sender.send({ ...email(to), subject: "Quote Q-1 from Alpha\r\nBcc: other@evil.example", fromName: "Alpha\r\nBcc: other@evil.example" });
      expect(await received(to)).toMatchObject({ subject: "Quote Q-1 from Alpha Bcc: other@evil.example", fromName: "Alpha Bcc: other@evil.example" });
    });

    // PILOT-B8: a repeated email keeps its Message-ID, and a reminder can be ended from the mail program.
    it("sends the given Message-ID and the headers of a one-click unsubscribe", async () => {
      const to = `${newId()}@customer.example`;
      const { sender, received } = harness();
      const messageId = `<${newId()}@alpha.example>`;
      const sent = await sender.send({ ...email(to), messageId, unsubscribeUrl: "https://alpha.example/unsubscribe/abc.def" });
      expect(sent.messageId).toBe(messageId);
      expect((await received(to))?.headers).toMatchObject({
        "Message-ID": messageId,
        "List-Unsubscribe": "<https://alpha.example/unsubscribe/abc.def>",
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      });
    });

    it("reports a failure with EmailNotSentError, without the address", async () => {
      const to = `${newId()}@customer.example`;
      const failure = await harness().broken().send(email(to)).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(EmailNotSentError);
      // The message goes to logs, error reports and last_error, which never hold personal data.
      expect((failure as Error).message).not.toContain(to);
    });
  });
}
