import { smsSenderContract } from "./contract";
import { createFakeSmsSender } from "./fake";

const sender = createFakeSmsSender();
const broken = createFakeSmsSender();

smsSenderContract("fake", () => ({
  sender,
  broken: () => {
    broken.failNext();
    return broken;
  },
  async received(to) {
    return sender.sent.findLast((entry) => entry.to === to);
  },
}));
