import { describe, expect, it } from "vitest";
import { newId } from "@/platform/ids";
import { SMS_MAX_LENGTH, SmsNotSentError, type Sms, type SmsSender } from "./index";

export interface SmsSenderHarness {
  sender: SmsSender;
  /** Returns the SMS that arrived for this number, or undefined. */
  received(to: string): Promise<{ from: string; body: string } | undefined>;
  /** A sender that cannot reach its service. */
  broken(): SmsSender;
}

/** A number of the range that is never given out (555-01xx). */
const testNumber = () => `+1555010${String(Math.floor(Math.random() * 1000)).padStart(3, "0")}${String(Math.floor(Math.random() * 10))}`.slice(0, 12);

/** Tests that every SmsSender adapter must pass. */
export function smsSenderContract(name: string, harness: () => SmsSenderHarness) {
  describe(`SmsSender contract: ${name}`, () => {
    const sms = (to: string): Sms => ({ to, from: "+15550100000", body: "Alpha: your visit is tomorrow at 9:00.", ref: newId() });

    it("delivers the text from the number of the company", async () => {
      const to = testNumber();
      const { sender, received } = harness();
      const { providerRef } = await sender.send(sms(to));
      expect(providerRef).toBeTruthy();
      expect(await received(to)).toMatchObject({ from: "+15550100000", body: "Alpha: your visit is tomorrow at 9:00." });
    });

    it("finds a sent SMS by our ref, and none for a ref that was never sent", async () => {
      const { sender } = harness();
      const message = sms(testNumber());
      const { providerRef } = await sender.send(message);
      expect(await sender.find(message.ref)).toEqual({ providerRef });
      expect(await sender.find(newId())).toBeNull();
    });

    it(`refuses a text longer than ${SMS_MAX_LENGTH} characters`, async () => {
      const { sender } = harness();
      await expect(sender.send({ ...sms(testNumber()), body: "x".repeat(SMS_MAX_LENGTH + 1) })).rejects.toBeInstanceOf(SmsNotSentError);
    });

    it("reports a failure with SmsNotSentError, without the number", async () => {
      const to = testNumber();
      const failure = await harness().broken().send(sms(to)).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(SmsNotSentError);
      expect((failure as Error).message).not.toContain(to);
    });
  });
}
