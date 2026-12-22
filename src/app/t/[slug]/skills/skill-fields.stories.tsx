import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { expect, userEvent } from "storybook/test";
import { z } from "zod";
import { Form } from "@/ui/form";
import { EmployeeSkillsField, ServiceNeedsField, type Need, type Skill } from "./skill-fields";

// The skills of an employee and of a service (PILOT-F8.2) in their states, checked with axe by `npm run test:stories`.
// Creating a skill needs the API, so the e2e tests cover it (e2e/skills.spec.ts).

const skills: Skill[] = ["Plumbing", "Gas fitting", "Electrical", "Heavy lifting"].map((name, index) => ({ id: `s${index}`, name }));

const schema = z.object({
  skillIds: z.array(z.string()),
  needs: z.array(z.object({ skillId: z.string(), quantity: z.string().regex(/^[1-9]\d*$/, "Enter a whole number of people, at least 1.") })),
});

function Fields({ skillIds, needs, list = skills }: { skillIds: string[]; needs: Need[]; list?: Skill[] }) {
  return (
    <Form id="skills" schema={schema} defaultValues={{ skillIds, needs }} submit={async () => ({ kind: "ok", value: null })}>
      <EmployeeSkillsField name="skillIds" skills={list} canCreate={false} />
      <ServiceNeedsField name="needs" skills={list} canCreate={false} />
    </Form>
  );
}

const meta = { title: "Skills/Fields", component: Fields, args: { skillIds: ["s0", "s1"], needs: [{ skillId: "s2", quantity: "1" }] } } satisfies Meta<typeof Fields>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Skills by name; a needed skill shows its number of people. */
export const Chosen: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getAllByRole("checkbox", { name: "Plumbing" })[0]).toBeChecked();
    await expect(canvas.getByRole("textbox", { name: "People with Electrical" })).toHaveValue("1");
    await userEvent.click(canvas.getAllByRole("checkbox", { name: "Heavy lifting" })[1]);
    await expect(canvas.getByRole("textbox", { name: "People with Heavy lifting" })).toHaveValue("1");
  },
};
export const NoSkillsYet: Story = { args: { list: [], skillIds: [], needs: [] } };
/** A number of people that is not whole is named at the skill after saving. */
export const WrongPeople: Story = {
  args: { needs: [{ skillId: "s2", quantity: "0" }] },
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole("button", { name: "Save" }));
    await expect(await canvas.findAllByText("Enter a whole number of people, at least 1.")).not.toHaveLength(0);
  },
};
