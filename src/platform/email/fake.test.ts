import { emailSenderContract } from "./contract";
import { createFakeEmailSender } from "./fake";
import { unsubscribeHeaders } from "./index";

const sender = createFakeEmailSender();
const broken = createFakeEmailSender();

emailSenderContract("fake", () => ({
  sender,
  broken: () => {
    broken.failNext();
    return broken;
  },
  async received(to) {
    const email = sender.sent.find((entry) => entry.to === to);
    return email && { ...email, headers: { "Message-ID": email.messageId, ...unsubscribeHeaders(email) }, attachments: email.attachments?.map((file) => ({ fileName: file.fileName, contentType: file.contentType, size: file.content.length })) };
  },
}));
