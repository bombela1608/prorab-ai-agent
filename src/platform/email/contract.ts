import { describe, expect, it } from "vitest";
import { newId } from "@/platform/ids";
import { EmailNotSentError, type Email, type EmailSender } from "./index";

export interface EmailSenderHarness {
  sender: EmailSender;
  /** Returns the email that arrived for this address, or undefined. */
  received(to: string): Promise<{ subject: string; text: string; html?: string; replyTo?: string } | undefined>;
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

    it("reports a failure with EmailNotSentError", async () => {
      await expect(harness().broken().send(email(`${newId()}@customer.example`))).rejects.toBeInstanceOf(
        EmailNotSentError,
      );
    });
  });
}
