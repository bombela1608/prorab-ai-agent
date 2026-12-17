import { emailSenderContract } from "./contract";
import { createFakeEmailSender } from "./fake";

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
    return email && { ...email, attachments: email.attachments?.map((file) => ({ fileName: file.fileName, contentType: file.contentType, size: file.content.length })) };
  },
}));
