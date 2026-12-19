import { describe, expect, it } from "vitest";
import { readStackOutputs } from "../scripts/stack-outputs";

const failing = (stderr: string) => () => {
  throw Object.assign(new Error("Command failed: aws cloudformation describe-stacks"), { stderr });
};

describe("readStackOutputs", () => {
  it("reads the outputs of a stack", () => {
    const answer = JSON.stringify({ Stacks: [{ Outputs: [{ OutputKey: "Repository", OutputValue: "repo" }] }] });
    expect(readStackOutputs("Prorab", () => answer)).toEqual({ Repository: "repo" });
  });

  it("knows a stack is missing only when AWS says so", () => {
    expect(readStackOutputs("Prorab", failing("An error occurred (ValidationError) when calling the DescribeStacks operation: Stack with id Prorab does not exist"))).toBeUndefined();
  });

  it("stops on any other failure, so production is never taken for a first release", () => {
    expect(() => readStackOutputs("Prorab", failing("An error occurred (Throttling) when calling the DescribeStacks operation: Rate exceeded"))).toThrow(/could not be read/);
    expect(() => readStackOutputs("Prorab", failing("Could not connect to the endpoint URL"))).toThrow(/could not be read/);
  });

  it("stops on a stack whose first create went back, instead of reading it as no outputs", () => {
    const answer = JSON.stringify({ Stacks: [{ StackStatus: "ROLLBACK_COMPLETE" }] });
    expect(() => readStackOutputs("Prorab", () => answer)).toThrow(/ROLLBACK_COMPLETE/);
  });

  it("reads a stack whose update went back: it keeps its outputs", () => {
    const answer = JSON.stringify({ Stacks: [{ StackStatus: "UPDATE_ROLLBACK_COMPLETE", Outputs: [{ OutputKey: "Repository", OutputValue: "repo" }] }] });
    expect(readStackOutputs("Prorab", () => answer)).toEqual({ Repository: "repo" });
  });
});
