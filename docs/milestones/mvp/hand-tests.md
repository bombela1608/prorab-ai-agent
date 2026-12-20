# MVP: Hand tests

Two checks of the MVP are done by hand by the owner:
- [MVP-F3](frontend.md#mvp-f3-company-setup) "Done when" 1: a person who has never seen the product finishes the setup in 10 minutes without help. Test it with three people.
- [MVP-F6](frontend.md#mvp-f6-customers-and-orders) "Done when" 3: an order for a new customer takes less than 90 seconds.

`e2e/hand-flows.spec.ts` counts the clicks and typed fields of both flows on every build. A build that adds steps fails, so the result of a hand test stays valid.

## Before the test

1. Choose three people who have never seen ProRab. They need a laptop with Chrome, Safari or Edge, and their own email address.
2. Check that the confirmation email can reach them. Until SES production access is granted, email goes only to verified addresses: verify each address in SES first, as for the QA login.
3. If sign-up is closed, each person needs the sign-up code. Ask the owner for the code. Give it to the person by voice or in a private message, never in a shared document.
4. Give each person only this:
   - the link `https://app.prorabagent.com/account/sign-up`;
   - the task: "Create a company for a cleaning business. Then set it up so that you could book your first visit."
5. Have a stopwatch ready. A phone is enough.

## MVP-F3: setup in 10 minutes

1. Let the person sign up, confirm the email and create the company. This part is not timed.
2. Start the stopwatch when the page "Get started" opens.
3. Stop it when the person closes the list and the page shows "Today".
4. Write the time, and each moment the person stopped for more than 10 seconds, with the page where it happened.

The check passes when all three people finish in 10 minutes or less, without help.

## MVP-F6: an order for a new customer in 90 seconds

The owner does this himself, in a company that is set up.

1. Think of a new customer, with a name, a phone and a home address.
2. Open the list of orders.
3. Start the stopwatch, and press "New order".
4. Create the customer from the customer field, with name, phone and address. Then choose one service and the first free time, and press "Create and confirm".
5. Stop the stopwatch when the order page shows "Confirmed".

Do it 3 times, with a different customer each time. The check passes when each run takes less than 90 seconds.

## What counts as "without help"

- **Allowed:** you watch without speaking. You may say "go on" if the person asks whether they are done.
- **Not allowed:** pointing at the screen, naming a button or a menu, answering a question about the product, or touching the laptop.
- If the person asks for help, give it, and mark the run "with help". The run does not count for the check. Also write the question down: it shows where the product is unclear.
- A wrong path that the person corrects alone is fine. It counts in the time.

## Where to write the result

Send the filled table to Саша, the team coordinator, in the team chat. The team writes the results into the Status of MVP-F3 and MVP-F6, and opens an issue for each place where a person stopped.

| Check | Person or run | Date | Time | Without help? | Where they stopped, and why |
|---|---|---|---|---|---|
| F3 | 1 | | | | |
| F3 | 2 | | | | |
| F3 | 3 | | | | |
| F6 | Run 1 | | | | |
| F6 | Run 2 | | | | |
| F6 | Run 3 | | | | |
