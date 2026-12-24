import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { AlarmClock, FilePen } from "lucide-react";
import { Avatar, AvatarName } from "./avatar";
import { RowIcon } from "./row-icon";

const meta = { component: Avatar, args: { name: "Dina Roy" } } satisfies Meta<typeof Avatar>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
/** Each name keeps its tone; the name is always next to the circle. */
export const Names: Story = {
  render: () => (
    <ul className="flex flex-col gap-2">
      {["Dina Roy", "Lee Chan", "Maria Perez", "Alex Cruz"].map((name) => (
        <li key={name} className="flex items-center gap-3">
          <Avatar name={name} />
          <span>{name}</span>
        </li>
      ))}
    </ul>
  ),
};
/** The icon tile at the start of a row, in its tones. */
export const RowIcons: Story = {
  render: () => (
    <div className="flex gap-2">
      <RowIcon>
        <FilePen size={18} />
      </RowIcon>
      <RowIcon tone="warning">
        <AlarmClock size={18} />
      </RowIcon>
      <RowIcon tone="danger">
        <AlarmClock size={18} />
      </RowIcon>
      <RowIcon tone="success">
        <FilePen size={18} />
      </RowIcon>
    </div>
  ),
};
/** The smaller circle before the name of a customer or lead in a list; a long name wraps beside it. */
export const InList: Story = {
  render: () => (
    <div className="flex w-56 flex-col gap-2">
      <AvatarName name="Lakeside Property Management Group" />
      <AvatarName name="Dina Roy" />
    </div>
  ),
};
