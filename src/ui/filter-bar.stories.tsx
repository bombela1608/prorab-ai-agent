import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { getRouter } from "@storybook/nextjs-vite/navigation.mock";
import { expect, screen, userEvent, waitFor } from "storybook/test";
import { FilterBar, searchFilter, useUrlFilters } from "./filter-bar";

const FILTERS = [searchFilter("search", "Search employees", "Name or position")];

function Demo() {
  return <FilterBar state={useUrlFilters(FILTERS)} />;
}

const meta = { component: Demo } satisfies Meta<typeof Demo>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Empty: Story = {};
export const Active: Story = { parameters: { nextjs: { navigation: { pathname: "/t/alpha/team/employees", query: { search: "dina" } } } } };

/** A page parameter beside the filters, as "Show archived" of the services. */
function WithToggle() {
  const state = useUrlFilters(FILTERS);
  return (
    <>
      <FilterBar state={state} />
      <label>
        <input type="checkbox" onChange={(event) => state.setParam("archived", event.target.checked ? "1" : "")} />
        Show archived
      </label>
    </>
  );
}

/** #167: a toggle right after typing keeps the search that still waited for its pause, and does not scroll up. */
export const ToggleAfterTyping: Story = {
  render: () => <WithToggle />,
  parameters: { nextjs: { navigation: { pathname: "/t/alpha/services" } } },
  play: async () => {
    await userEvent.type(screen.getByRole("searchbox"), "pipe");
    await userEvent.click(screen.getByRole("checkbox", { name: "Show archived" }));
    await waitFor(() => expect(getRouter().replace).toHaveBeenCalled());
    const [url, options] = getRouter().replace.mock.calls.at(-1)!;
    const params = new URL(String(url), "http://localhost").searchParams;
    await expect(params.get("search")).toBe("pipe");
    await expect(params.get("archived")).toBe("1");
    await expect(options).toEqual({ scroll: false });
  },
};
