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
    return sender.sent.find((email) => email.to === to);
  },
}));
