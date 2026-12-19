import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { useState } from "react";
import { expect, userEvent } from "storybook/test";
import { Button } from "../button";
import { clearOffline, offlineStore } from "./offline-store";

// #172: the store of changes that wait on the device, in IndexedDB of a real browser.

function TwoQuickAdds() {
  const [seqs, setSeqs] = useState<number[] | null>(null);
  const add = async () => {
    const member = `story-${crypto.randomUUID()}`;
    const store = offlineStore<string>(member);
    // Two taps at once, as a double tap on a step of a visit.
    const saved = await Promise.all([store.add({ key: crypto.randomUUID(), group: "visit", payload: "a" }), store.add({ key: crypto.randomUUID(), group: "visit", payload: "b" })]);
    setSeqs(saved.map((change) => change.seq).sort());
    await clearOffline(member);
  };
  return (
    <div>
      <Button onClick={() => void add()}>Add two</Button>
      {seqs && <p>Order numbers {seqs.join(" and ")}</p>}
    </div>
  );
}

const meta = { component: TwoQuickAdds } satisfies Meta<typeof TwoQuickAdds>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Two changes added at once get different order numbers, so neither is sent out of turn. */
export const TwoAddsAtOnce: Story = {
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Add two" }));
    await expect(await canvas.findByText("Order numbers 1 and 2")).toBeVisible();
  },
};
