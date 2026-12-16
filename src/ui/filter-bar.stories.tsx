import type { Meta, StoryObj } from "@storybook/nextjs-vite";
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
