<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# ProRab AI Agent

ProRab AI Agent is a web service (SaaS) with which small companies run their daily work: requests, customers, orders, calendar, invoices and payments. Later an AI assistant answers their customers and books visits.

## Start here

1. Read the [milestones page](docs/milestones/README.md). It shows the state of the work, the order of the stories, the decisions that apply to all of them, and the terms.
2. Open your story and read its **Read first** links.
3. Read [WRITING.md](WRITING.md) before you write text of any kind.

`src/` holds an early prototype until story MVP-B1 is done. Do not copy its data model, sign-in or AI code.

## Scope of a task

- Do one story, or one named part of it, in one pull request.
- Change only the files that the task needs. If you find other work, write it down as an issue and leave it.
- Do not add features, options or layers that the story does not ask for. The [tech stack](docs/tech-stack.md#not-now) lists what we add later and the sign that tells us when.
- If one place already has a role, use it or link to it. Do not make a second one.
- Do not commit passwords, keys, tokens or local environment files.

## When a task is done

A story is done when the person in it can do the thing, not when its sentences can be ticked off.

- Test the behaviour as the person uses it, through every step that the story names.
- See each new test fail once: break the code, and check that the test reports a clear error.
- A decided rule stays. If you want to drop, weaken or postpone one, ask first. "It is simpler" is a reason to ask, not a decision.
- State what is missing in the pull request. If the missing part belongs to the story, do it.
- If a change runs on every request, name its cost: queries, calls to other services, locks.
- Update the **Status** of the story and the table on the milestones page in the same pull request.

## Tests

- While you work, run the tests of the code that you change.
- Before you open the pull request, run the complete check once. If something fails, fix it and run the complete check again.

## Code rules

**Named values.** A value with a meaning gets a named constant next to the code that owns it: times, limits, retry counts, header names, routes, event names. The name tells the meaning, not the number: `SLOT_HOLD_MINUTES`, not `TEN`. A comment tells why it has this value. Use one constant for one meaning. `0`, `1`, `-1`, the empty string and values in tests can be inline.

**Errors.** Code compares errors by type or code, never by their text. A place that adds context keeps the original error as `cause`. Errors that a person can cause are returned as results with a code from the [API](docs/api/README.md#graphql-conventions). Only defects are thrown.

**Text for people.** Every text that a person sees is in the message files, not in components or commands.

**Companies.** Code reaches company data only through `withTenant`. The company never comes from the content of a request. See [multi-tenancy](docs/multi-tenancy.md).

**Outside parts.** Files, email, events, AI, payments and every other outside part are used only through their [interface](docs/architecture.md#interfaces). Code that a provider needs stays in its adapter. A new adapter passes the contract tests of its interface.

**Changes of data.** Data changes only through commands. A `status` changes only through `transition`.

**Versions.** Every outside file has an exact version: packages with a lock file, container images with a version tag, AI models with their full id. If a source has no versions, store its SHA-256 and check it. Change a version in its own commit.

## Commits and pull requests

- Subject: `<type>: <summary>`, with `feat`, `fix`, `docs`, `refactor`, `test`, `perf` or `chore`. Name the story in the body: `Story: MVP-B3`.
- Do not skip hooks.
- Do not add credit for an AI agent to commits, pull requests or comments. The person who submits the change answers for it.

## Documentation

- A rule has one home. Other documents link to it.
- If code and document disagree, find out which is right and correct the other in the same pull request.
- Change this file only when the owner asks for it.
