// Reading the outputs of a CloudFormation stack for `npm run release`. Kept apart so a test can give it AWS answers.

export type Outputs = Record<string, string>;

/** The answer of AWS when a stack is not there. Any other failure is not taken for a missing stack. */
const MISSING_STACK = /Stack with id .+ does not exist/;

/**
 * The outputs of a stack, or undefined only when AWS says the stack does not exist. Any other failure (throttling, the
 * network, the login) is thrown: taken for a missing stack, it would make the release treat production as its first
 * release and start the services without tasks.
 */
export function readStackOutputs(stack: string, describe: (stack: string) => string): Outputs | undefined {
  let answer: string;
  try {
    answer = describe(stack);
  } catch (error) {
    const text = `${(error as { stderr?: unknown }).stderr ?? ""} ${error instanceof Error ? error.message : String(error)}`;
    if (MISSING_STACK.test(text)) return undefined;
    throw new Error(`The stack ${stack} could not be read, so the release stops.`, { cause: error });
  }
  const { Stacks } = JSON.parse(answer) as { Stacks: { Outputs?: { OutputKey: string; OutputValue: string }[] }[] };
  return Object.fromEntries((Stacks[0].Outputs ?? []).map((item) => [item.OutputKey, item.OutputValue]));
}
