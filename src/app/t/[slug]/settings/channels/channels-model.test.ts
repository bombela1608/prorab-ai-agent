import { describe, expect, it } from "vitest";
import { examplesOf, remindersOf, sendersOf } from "./channels-model";

// PILOT-F7, Messages: the number shows where its registration stands and what is missing, and until then messages go
// by email; reminders are switched separately; each message is shown with example data in both languages.

const sms = { kind: "SMS", address: "+1 415 555 0199", registration: "PENDING", missing: ["tax_number", "website"], active: true };
const email = { kind: "EMAIL", address: "hello@bright-home.example", registration: "NONE", missing: [], active: true };

describe("sendersOf", () => {
  it("shows the number with its registration and what the carriers still ask for, and sends by email until then", () => {
    expect(sendersOf([sms, email])).toEqual({
      sms: { address: "+1 415 555 0199", status: "Registration pending", missing: "The carriers still ask for: the tax number, the website." },
      email: { address: "hello@bright-home.example" },
      byEmail: true,
    });
  });

  it("stops saying email once the number is registered, and leaves out inactive channels", () => {
    expect(sendersOf([{ ...sms, registration: "APPROVED", missing: [] }]).byEmail).toBe(false);
    expect(sendersOf([{ ...sms, active: false }, { ...email, active: false }])).toEqual({ sms: null, email: null, byEmail: true });
  });
});

describe("remindersOf", () => {
  it("counts a reminder as on unless it was switched off", () => {
    expect(remindersOf([])).toEqual({ visits: true, invoices: true });
    expect(remindersOf([{ key: "reminders.invoices", value: false }, { key: "reminders.visits", value: true }])).toEqual({ visits: true, invoices: false });
  });
});

describe("examplesOf", () => {
  it("fills each message with example data and the company's name, in English and Spanish", () => {
    expect(examplesOf("visits", "Bright Home")).toEqual([
      { language: "English", text: "Hi Maria, this is Bright Home. Reminder: your visit is on Tuesday, March 4 at 9:00 AM. Reply to change it." },
      { language: "Spanish", text: "Hola Maria, le escribe Bright Home. Recordatorio: su visita es el martes 4 de marzo a las 9:00 AM. Responda para cambiarla." },
    ]);
    expect(examplesOf("invoices", "Bright Home").map((example) => example.text)).toEqual([
      "Hi Maria, this is Bright Home. Invoice INV-1042 for $180.00 is due on March 10. Pay online: pay.example/inv-1042",
      "Hola Maria, le escribe Bright Home. La factura INV-1042 por $180.00 vence el 10 de marzo. Pague en línea: pay.example/inv-1042",
    ]);
  });
});
