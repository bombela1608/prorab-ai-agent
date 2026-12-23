import { createServer, type AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { StartedTestContainer } from "testcontainers";
import { startMail } from "../../../test/containers";
import { emailSenderContract } from "./contract";
import type { EmailSender } from "./index";
import { EmailNotSentError } from "./index";
import { createSmtpEmailSender, isLoopbackHost } from "./smtp";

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
  From: { Name: string; Address: string };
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
    const raw = (await (await fetch(`${api}/api/v1/message/${messages[0].ID}/headers`)).json()) as Record<string, string[]>;
    const header = (name: string) => Object.entries(raw).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1][0];
    return {
      subject: message.Subject,
      fromName: message.From.Name || undefined,
      text: message.Text,
      html: message.HTML,
      replyTo: message.ReplyTo[0]?.Address,
      attachments: message.Attachments.length ? message.Attachments.map((file) => ({ fileName: file.FileName, contentType: file.ContentType, size: file.Size })) : undefined,
      headers: Object.fromEntries(
        ["Message-ID", "List-Unsubscribe", "List-Unsubscribe-Post"].flatMap((name) => {
          const value = header(name);
          return value === undefined ? [] : [[name, value]];
        }),
      ),
    };
  },
}));

// #148: each email used to open a new connection and sign in again.
describe("smtp sender", () => {
  it("sends several emails over one connection, and closes it on close", async () => {
    const { server, connections, open } = await countingSmtpServer();
    const pooled = createSmtpEmailSender({ host: "127.0.0.1", port: (server.address() as AddressInfo).port, secure: false, from: FROM });
    try {
      for (let index = 0; index < 3; index += 1) await pooled.send({ to: `${index}@customer.example`, subject: "Your invoice", text: "Attached." });
      expect(connections()).toBe(1);
      await pooled.close();
      await expect.poll(open).toBe(0);
    } finally {
      server.close();
    }
  });

  // #148 item 3, owner decided 2026-12-19: on port 587 nodemailer fell back to plain text when STARTTLS was not offered,
  // so a man in the middle could read the sign-in and the invoice PDFs.
  it("refuses to send in plain text when the service offers no STARTTLS", async () => {
    const { server, commands } = await countingSmtpServer();
    const strict = createSmtpEmailSender({ host: "127.0.0.1", port: (server.address() as AddressInfo).port, secure: false, user: "smtp-user", password: "smtp-password", plainTextAllowed: false, from: FROM });
    try {
      await expect(strict.send({ to: "a@customer.example", subject: "Your invoice", text: "Attached." })).rejects.toBeInstanceOf(EmailNotSentError);
      expect(commands().some((line) => /^(AUTH|MAIL)/i.test(line))).toBe(false);
    } finally {
      await strict.close();
      server.close();
    }
  });

  it("allows plain text by default only to a service on this machine", () => {
    expect(["localhost", "127.0.0.1", "::1", "[::1]"].every(isLoopbackHost)).toBe(true);
    expect(["email-smtp.us-east-1.amazonaws.com", "mailpit", "10.0.0.5", "localhost.example.com"].some(isLoopbackHost)).toBe(false);
  });
});

/** An SMTP service without TLS that answers every other command of nodemailer with success, and counts its connections. */
async function countingSmtpServer() {
  let connections = 0;
  let open = 0;
  const lines: string[] = [];
  const server = createServer((socket) => {
    connections += 1;
    open += 1;
    socket.on("close", () => (open -= 1));
    socket.write("220 test.example ESMTP\r\n");
    let data = false;
    let buffer = "";
    socket.on("data", (part: Buffer) => {
      buffer += part.toString();
      for (let end = buffer.indexOf("\r\n"); end >= 0; end = buffer.indexOf("\r\n")) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (!data) lines.push(line);
        if (data) {
          if (line === ".") {
            data = false;
            socket.write("250 Queued\r\n");
          }
        } else if (/^DATA/i.test(line)) {
          data = true;
          socket.write("354 Go on\r\n");
        } else if (/^STARTTLS/i.test(line)) {
          socket.write("502 Not offered\r\n");
        } else if (/^QUIT/i.test(line)) {
          socket.end("221 Bye\r\n");
        } else {
          socket.write("250 OK\r\n");
        }
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, connections: () => connections, open: () => open, commands: () => lines };
}
