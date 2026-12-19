import { embedderContract } from "./contract";
import { createFakeEmbedder } from "./fake";

const embedder = createFakeEmbedder();

embedderContract("fake", () => ({
  embedder,
  broken: () => {
    const broken = createFakeEmbedder();
    broken.stop();
    return broken;
  },
  silent: () => {
    const silent = createFakeEmbedder();
    silent.hang();
    return silent;
  },
}));
