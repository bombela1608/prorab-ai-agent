import { executeCommand, type Command, type CommandResult } from "@/platform/commands";
import type { GraphQLContext } from "@/platform/graphql/context";
import { allowed } from "@/platform/graphql/session";
import { completeTask, saveTask } from "./commands";
import { readTask, readTasks } from "./queries";

type Args = Record<string, unknown>;
type AnyCommand = Command<unknown, { id: string }>;

/** Runs a command and answers with the task as it is now, or the errors with the current task of a refusal. */
function taskMutation(command: AnyCommand) {
  return async (_parent: unknown, args: Args, context: GraphQLContext) => {
    const session = allowed(context, command.permission);
    const result = (await executeCommand(command, session, args, { idempotencyKey: context.idempotencyKey })) as CommandResult<{ id: string }>;
    const id = result.ok ? result.value.id : (result.current as { id?: string } | undefined)?.id;
    const task = id ? await readTask(allowed(context, "task.read"), id) : null;
    return { task, errors: result.ok ? [] : result.errors };
  };
}

/** Resolvers of the task operations in docs/api/graphql/staff/02-pilot.graphql. */
export const taskResolvers = {
  tasks: (_parent: unknown, args: Args, context: GraphQLContext) => readTasks(allowed(context, "task.read"), args),
  taskSave: taskMutation(saveTask as AnyCommand),
  taskComplete: taskMutation(completeTask as AnyCommand),
};
