# v1.0: Integration

The path of a stranger: from the website to a paying company, and out again.

Start with the [milestones page](../README.md): decisions for all stories, commands, terms. Where the code goes and which tables a story creates is added before this phase starts, with what we learned until then.

## V1-I1 From visitor to paying company

As an owner, I go from the website to a paid plan without talking to anyone.

**Status:** Not started · **Needs:** V1-F1, F6, V1-B1

**Behaviour**
- Website, sign-up, trial, setup, first booking, plan, payment, invoice.
- Payment accepted, refused, expired and repaired each show the right state.
- Read-only mode is the same on the screen, in the API, in the chat and for automation.

**Done when** the path is tested with simulated time: day 1, 14 and 28, and a failed renewal.

**Needs:** V1-F1, F6, V1-B1

## V1-I2 Automation and integrations from end to end

As an owner, I finish a job, and the invoice appears in QuickBooks and the message in Slack.

**Status:** Not started · **Needs:** V1-F2, F3, V1-B2, B3, B4

**Behaviour**
- A change on the screen starts the workflow, and its result appears on the screen without reloading.
- With QuickBooks switched off for a day, everything arrives afterwards, once.
- The API, the screen and a workflow get the same answer for the same action.

**Needs:** V1-F2, F3, V1-B2 to B4

**Done when** `e2e/automation.spec.ts` covers the path with test accounts of QuickBooks and Slack.

## V1-I3 Leaving

As an owner, I export, close and change my mind.

**Status:** Not started · **Needs:** V1-F5, V1-B5, B6

**Behaviour**
- The export contains every record that the screens show.
- After closing, the team and customers lose access at once. Within 30 days everything comes back.
- After deletion, a search for the company in every store finds nothing except the bills we must keep.

**Needs:** V1-F5, V1-B5, B6

**Done when** the path is tested with a full example company, with simulated time.

## V1-I4 Ready for strangers

As a developer, I know how the system behaves when things go wrong.

**Status:** Not started · **Needs:** V1-I1, I2, I3, V1-F8, V1-B9

**Behaviour**
- It keeps working when one data center fails.
- One very busy company does not slow the others: tested with 100 companies, one 20 times as busy.
- Uploads are checked for malware. Attacks on the site are limited before they reach it.
- An outside security check has no open serious finding.
- Each alarm has been triggered once on purpose, and someone answers it.

**Decided**
- Goal: 95% of requests are answered within 500 ms with 100 busy companies.

**Done when** the results of each check are in `docs/operations.md`.

**References:** [hosting](../../tech-stack.md#hosting), [multi-tenancy tests](../../multi-tenancy.md#tests)

## V1-I5 Launch

As the team, we open sign-up and watch.

**Status:** Not started · **Needs:** V1-I4

**Behaviour**
- Prices, terms, privacy policy and data agreement are final and online.
- The website claims only what works. No certificate is named before we have it.
- Sign-up can be paused with one switch.

**Done when** ten companies pay and set up without our help.
