# Writing rules

For documentation, code comments, commit messages, pull requests and the texts in the product. The aim is text that is short, exact, and easy for people whose first language is not English.

## Words

1. Use one word for one thing, everywhere. The terms are on the [milestones page](docs/milestones/README.md#terms).
2. Choose the common word: use, start, stop, help, before.
3. Let verbs do the work: "validate the input", not "perform a validation of the input".
4. Write names of code, commands, files and settings exactly, in code format.
5. Write out an abbreviation at its first use, unless every developer knows it.
6. Do not use idioms, slang or jokes.
7. Replace vague words with a number, a name or a condition. Not "soon" or "some", but "within 2 seconds" or "3 companies".
8. Remove words that add nothing: simply, just, basically, very, note that. Remove sentences that only talk about the document.

## Sentences

1. One idea in one sentence.
2. At most 20 words in an instruction and 25 in a description.
3. Say who does it: "The server refuses the file."
4. Use the present tense for what the system does.
5. Start an instruction with its verb: "Run the migration."
6. Put the condition first: "If the time is taken, show other times."
7. Say what is, not what is not, unless the absence is a rule.
8. A warning names the danger and its result: "Do not edit an issued invoice. Its number and total are already with the customer."

## Code comments

1. Explain the reason or the limit that the code does not show. Do not repeat the code.
2. Do not write history, such as "changed" or "new". Git keeps it.
3. Start the comment of a function with what it does or returns. Then name conditions, errors and limits.
4. Write a `TODO` with an action and a reason: `TODO: add paging, because companies can have 10,000 customers.`

## Commits

1. The subject is an instruction without a period, at most 72 characters: `fix: refuse a booking outside opening hours`.
2. The body tells why the change is needed, and then what is different for the people who use it.

## Pull requests

1. Start with the problem, then the change.
2. Keep it short. Do not paste test output or a list of files.
3. Name what is not covered.

## Documents

1. One task in one procedure, with numbered steps and one action in each step.
2. Tell what the reader should see after a step, if they must check it.
3. Give every code block a language. Use `text` for output.
4. Headings are short noun phrases or instructions.
5. Leave out empty sections.

## Texts in the product

1. A button names the action: "Send invoice", not "OK".
2. A message says what happened and what to do next.
3. An error never blames the person and never shows internal names.
