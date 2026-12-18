# Open questions

Each question has an assumption that the specs use until there is an answer. When a question is answered, write the answer in the story and remove the question here.

## Tax on a deposit

**Question:** Does a deposit invoice carry tax, or is the whole tax on the final invoice?

**Who answers:** An accountant, for each country and state of the pilot companies.

**Needed before:** [PILOT-B5](milestones/pilot/backend.md#pilot-b5-card-payments)

**Assumption:** A deposit carries no tax. The whole tax is on the final invoice. An order of $1,000 with a paid deposit of $300 gives a final invoice with the balance $700 plus tax.

**If the answer is different:** The deposit invoice gets its share of the tax, and the final invoice subtracts the deposit with its tax. If the rule differs between places, it becomes a setting of the company. This changes the deposit rules, check 6 of PILOT-B5 and the [deposit wireframe](wireframes/deposit.svg).

## Prices of the plans

**Question:** What do Basic and Professional cost, monthly and yearly?

**Who answers:** The owner of the product, after the measured cost of AI in [PILOT-I5](milestones/pilot/integration.md#pilot-i5-first-companies).

**Needed before:** [V1-F1](milestones/v1.0/frontend.md#v1-f1-plans-and-billing). The code of V1-B1 can start without them.

**Assumption:** Tests use $49 and $149 a month, and the price of ten months for a year. These numbers are invented and are never shown online.

**If the answer is different:** Other rows in `plan`. No code changes.

## Professional at the launch

**Question:** Is Professional sold at the launch without analytics, routes and BI export, or does it wait until they exist?

**Who answers:** The owner of the product.

**Needed before:** [V1-I5](milestones/v1.0/integration.md#v1-i5-launch)

**Assumption:** It is sold with what works: 15 users, 5 integrations, 3 lead sources, unlimited requests and the workflow editor. The website names only these, and the trial promises nothing else.

**If the answer is different:** Only Basic has a price at the launch. The trial keeps its features, and the plan page says that Professional follows.

## Companies of the pilot

**Question:** How long do the companies of the pilot use the product without paying after the launch, and do they get a special price?

**Who answers:** The owner of the product.

**Needed before:** [V1-I5](milestones/v1.0/integration.md#v1-i5-launch)

**Assumption:** A contract without limits for 90 days after the launch. Then they choose a plan at its normal price.

**If the answer is different:** Another date in the contract, or a longer contract. No code changes.

## Sales tax on our plans

**Question:** Must we charge sales tax on our plans, and in which states and countries?

**Who answers:** Our accountant.

**Needed before:** [V1-I5](milestones/v1.0/integration.md#v1-i5-launch)

**Assumption:** Yes, where Stripe Tax says so. It is switched on at Stripe, and prices are shown without tax.

**If the answer is different:** Stripe Tax stays off, or prices include tax. The texts of the plan page and the website change.

## Refunds in QuickBooks

**Question:** How should refunds, disputes, write-offs and credit of customers appear in QuickBooks?

**Who answers:** A bookkeeper of one pilot company.

**Needed before:** [V1-B3](milestones/v1.0/backend.md#v1-b3-quickbooks-and-slack)

**Assumption:** They are not sent. A list shows them, and the bookkeeper enters them by hand.

**If the answer is different:** V1-B3 gets rows for them in its table, with a check for each.

## Companies outside the USA

**Question:** Do we serve companies whose data must stay outside the USA, for example in the European Union, and what do the terms and the privacy policy say about it?

**Who answers:** The owner of the product, with a lawyer.

**Needed before:** [V1-I5](milestones/v1.0/integration.md#v1-i5-launch)

**Assumption:** The pilot and the launch serve only companies in the USA. The privacy policy names the providers of [data location](data-location.md) and says that all data is stored and processed in the USA.

**If the answer is different:** A data processing agreement with standard contractual clauses for each provider, a region per company through `tenant_placement.region`, and an AI model that runs in that region.
