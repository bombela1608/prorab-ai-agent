import { afterAll, beforeAll } from "vitest";
import type { StartedTestContainer } from "testcontainers";
import { startMail } from "../../../test/containers";
import { emailSenderContract } from "./contract";
import type { EmailSender } from "./index";
import { createSmtpEmailSender } from "./smtp";

let container: StartedTestContainer;
let api: string;
let sender: EmailSender;
let broken: EmailSender;

const FROM = "no-reply@test.example";

beforeAll(async () => {
  const mail = await startMail();
  container = mail.container;
  api = mail.api;
  sender = createSmtpEmailSender({ host: mail.host, port: mail.smtpPort, secure: false, from: FROM });
  // Port 1 is never an SMTP service, so the send fails at once.
  broken = createSmtpEmailSender({ host: mail.host, port: 1, secure: false, from: FROM });
});

afterAll(async () => {
  await container?.stop();
});

interface MailpitMessage {
  Subject: string;
  Text: string;
  HTML: string;
  ReplyTo: { Address: string }[];
  Attachments: { FileName: string; ContentType: string; Size: number }[];
}

emailSenderContract("smtp with Mailpit", () => ({
  sender,
  broken: () => broken,
  async received(to) {
    const search = await fetch(`${api}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
    const { messages } = (await search.json()) as { messages: { ID: string }[] };
    if (messages.length === 0) return undefined;
    const message = (await (await fetch(`${api}/api/v1/message/${messages[0].ID}`)).json()) as MailpitMessage;
    return {
      subject: message.Subject,
      text: message.Text,
      html: message.HTML,
      replyTo: message.ReplyTo[0]?.Address,
      attachments: message.Attachments.length ? message.Attachments.map((file) => ({ fileName: file.FileName, contentType: file.ContentType, size: file.Size })) : undefined,
    };
  },
}));
