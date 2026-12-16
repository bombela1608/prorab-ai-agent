# Open questions

Each question has an assumption that the specs use until there is an answer. When a question is answered, write the answer in the story and remove the question here.

## Tax on a deposit

**Question:** Does a deposit invoice carry tax, or is the whole tax on the final invoice?

**Who answers:** An accountant, for each country and state of the pilot companies.

**Needed before:** [PILOT-B5](milestones/pilot/backend.md#pilot-b5-card-payments)

**Assumption:** A deposit carries no tax. The whole tax is on the final invoice. An order of $1,000 with a paid deposit of $300 gives a final invoice with the balance $700 plus tax.

**If the answer is different:** The deposit invoice gets its share of the tax, and the final invoice subtracts the deposit with its tax. If the rule differs between places, it becomes a setting of the company. This changes the deposit rules, check 6 of PILOT-B5 and the [deposit wireframe](wireframes/deposit.svg).
