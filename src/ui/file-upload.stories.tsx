import type { Meta, StoryObj } from "@storybook/nextjs-vite";
import { FileUpload, type UploadResult } from "./file-upload";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const meta = {
  component: FileUpload,
  args: {
    label: "Add photo",
    accept: "image/jpeg,image/png,image/heic",
    maxSize: 25 * 1024 * 1024,
    hint: "JPEG, PNG or HEIC, up to 25 MB.",
    upload: async (_file: File, report: (stage: "uploading" | "scanning") => void): Promise<UploadResult> => {
      await wait(500);
      report("scanning");
      await wait(500);
      return { ok: true };
    },
  },
} satisfies Meta<typeof FileUpload>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Refused: Story = { args: { upload: async (): Promise<UploadResult> => ({ ok: false, message: "The content does not match the type of the file." }) } };
