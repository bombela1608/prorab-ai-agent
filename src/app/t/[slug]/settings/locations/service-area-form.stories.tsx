import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, fn, screen, userEvent, waitFor, within } from "storybook/test";
import type { Outcome } from "@/ui/data/outcome";
import { ServiceAreaForm } from "./service-area-form";

// The postal codes of a location (PILOT-F8.3, #454) in their states, checked with axe by `npm run test:stories`.

const north = { id: "north", name: "North" };
const area = { id: "a1", version: 3, name: "North", location: north, postalCodes: ["98101", "98102"] };

const meta = {
  title: "Settings/Locations/Postal codes",
  component: ServiceAreaForm,
  args: {
    location: north,
    country: "US",
    area,
    takenBy: new Map([["98104", "South"]]),
    save: fn(async (): Promise<Outcome<unknown>> => ({ kind: "ok", value: area })),
    onSaved: fn(),
  },
} satisfies Meta<typeof ServiceAreaForm>;
export default meta;
type Story = StoryObj<typeof meta>;

const field = () => screen.findByLabelText(/^Postal codes/, { selector: "textarea" });
const shown = () => within(screen.getByRole("list", { name: "Postal codes to save" }));
/** The code of the list whose text, with its mark, matches. */
const marked = (text: RegExp) => shown().getByText((_content, element) => element?.tagName === "LI" && text.test(element.textContent ?? ""));

/** The saved codes, one per line, each shown as it will be saved. */
export const Data: Story = {
  play: async () => {
    await expect(await field()).toHaveValue("98101\n98102");
    await expect(shown().getAllByRole("listitem").map((item) => item.textContent)).toEqual(["98101", "98102"]);
    await expect(screen.getByText("Postal codes: 2.")).toBeVisible();
  },
};

/** A pasted list marks each wrong code with the reason, and saving asks to correct them first. */
export const WrongMarked: Story = {
  play: async ({ args }) => {
    const input = await field();
    await userEvent.clear(input);
    await userEvent.click(input);
    await userEvent.paste("98101, 98103 9810\n98104;98105-1234");
    await expect(marked(/^9810 is not a ZIP code/)).toBeVisible();
    await expect(marked(/^98104 is listed by South already/)).toBeVisible();
    await expect(marked(/^98105-1234 lists one block only. Use the five digits: 98105/)).toBeVisible();
    await expect(screen.getByText("Postal codes: 5. Marked: 3.")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Save postal codes" }));
    await expect(await screen.findByText("Correct or remove the marked postal codes.")).toBeVisible();
    await expect(args.save).not.toHaveBeenCalled();

    await userEvent.clear(input);
    await userEvent.click(input);
    await userEvent.paste("98101, 98103 98105");
    await userEvent.click(screen.getByRole("button", { name: "Save postal codes" }));
    await waitFor(() => expect(args.save).toHaveBeenCalled());
    await expect(args.save).toHaveBeenCalledWith({ id: "a1", name: "North", locationId: "north", postalCodes: ["98101", "98103", "98105"], version: 3 }, expect.any(String));
  },
};

/** A location without codes yet; an empty list can be saved, and a new area takes the name of the location. */
export const Empty: Story = {
  args: { area: null },
  play: async ({ args }) => {
    await expect(await screen.findByText("No postal codes listed.")).toBeVisible();
    await userEvent.type(await field(), "98106");
    await userEvent.click(screen.getByRole("button", { name: "Save postal codes" }));
    await waitFor(() => expect(args.save).toHaveBeenCalledWith({ id: null, name: "North", locationId: "north", postalCodes: ["98106"], version: null }, expect.any(String)));
  },
};

/** Another location took a code in the meantime: the refusal shows at the field. */
export const TakenMeanwhile: Story = {
  args: {
    save: fn(async (): Promise<Outcome<unknown>> => ({
      kind: "refused",
      errors: [{ code: "VALIDATION", reason: "postal_code_taken", message: "Another location lists these postal codes.", field: ["postalCodes"], details: { postalCodes: ["98102"] } }],
      current: area,
    })),
  },
  play: async () => {
    await field();
    await userEvent.click(screen.getByRole("button", { name: "Save postal codes" }));
    await expect(await screen.findByText("Another location lists some of these postal codes. Remove them there or here.")).toBeVisible();
  },
};

/** On a phone a long marked code wraps inside the page. */
export const Phone: Story = {
  globals: { viewport: { value: "phone" } },
  play: async ({ canvasElement }) => {
    const input = await field();
    await userEvent.click(input);
    await userEvent.paste("\nABCDEFGHIJKLMNOPQRSTUVWXYZABCDEFGHIJKLMNOPQRSTUVWXYZ");
    await expect(marked(/is too long for a postal code/)).toBeVisible();
    const section = canvasElement.querySelector("section")!;
    await expect(section.scrollWidth).toBeLessThanOrEqual(section.clientWidth);
  },
};
