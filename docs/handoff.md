# Handoff: MVP-I5 Going online

The state of [MVP-I5](milestones/mvp/integration.md#mvp-i5-going-online) on 2026-12-19, for the next session. How to operate the platform is in [operations](operations.md). This page only says what is done, what is left, and who can do it.

## Done

- `infra/`: two CDK stacks in `us-east-1`. `ProrabBase` holds the DNS zone, the email domain and the image repository. `Prorab` holds the network, database, files, application, worker, release task and alarms.
- The name servers of `prorabagent.com` point to Route 53. The website `prorabagent.com` and `www` still run on Vercel through records in the zone.
- SES: the domain `prorabagent.com` in `us-east-1` is verified, DKIM too. SES still runs in the sandbox.
- `npm run release` and `npm run release:database` exist and ran once.
- Version `01c5b7289b8c` (`main` up to #94) is online at `https://app.prorabagent.com` since 2026-12-19 06:58 UTC. `/health`, the home page and `/account/sign-in` answer 200. HTTP goes to HTTPS. Application and worker run 1 of 1.
- Uploads work online since #89, and each release checks them again the way a browser uploads: the CSP of a company page names the bucket, the bucket answers the CORS preflight of `https://app.prorabagent.com`, and a signed `PUT` from that origin stores the file.
- `docs/operations.md` describes release, going back, alarms, repeating a failed event and restoring a backup.

SES production access was refused on 2026-12-18 because the request had no use case. On 2026-12-19 the owner answered the support case 179757942200800 with the use case; the answer of AWS comes by email. Until then SES sends only to verified addresses, which blocks items 1 and 4 below.

## Left for MVP-I5

| # | Item | Needs AWS access |
|---|---|---|
| 1 | An invited owner signs up with the sign-up code, invites a colleague and takes a real job to a paid invoice, by hand | Only to read the code |
| 2 | Done 2026-12-19: a copy of the running task definition whose `/health` answered 500 was set on the service `App` at 03:41 UTC. ECS started it three times, the load balancer found it unhealthy each time, and the circuit breaker rolled back to the running version at 04:07. `/health` of the site answered 200 all 304 times, every 5 seconds, from 03:41 to 04:08. The broken task definition was deregistered | Yes |
| 3 | Done 2026-12-19: a backup was restored into a new database in 9 minutes, `available` after 30; the times are in [operations](operations.md#restoring-a-backup). The test database was deleted | Yes |
| 4 | Emails reach the inbox in Gmail and Outlook. First ask for SES production access in the SES console | Yes, and the owner |
| 5 | Done 2026-12-19: the site was stopped at 02:20 UTC, and `SiteDown` came at 02:30 and its end at 02:34. The worker was stopped at 03:13, and `WorkerStopped` came at 03:24 and its end at 03:26. Each message reached the inbox. Both came about 10 minutes after the stop, because CloudWatch judges missing values late; the alarms now count a missing value as 0. Stopping the site again shows the new time | Yes |
| 6 | Done 2026-12-19: the owner confirmed the alarm subscription | No, the owner's inbox |
| 7 | Done in #69: [changing a company](operations.md#changing-a-company) and [deleting a company](operations.md#deleting-a-company). After its merge, run the release twice: the first adds the secret of the purge login, the second makes the login (`release:database` says so) | No, only to run them |
| 8 | Done 2026-12-18: #67 and #68 merged, #53 closed (all its commits are in `main`). The release of `be3662e` waits for the owner's approval in GitHub | No |

The image now installs OpenSSL, so Prisma no longer warns during the build. This reaches the site with the next release.

## Releases run on GitHub

Since 2026-12-18 the workflow `Release` (`.github/workflows/release.yml`) runs `npm run release` on GitHub. A merge to `main` starts it, and so does Run workflow in Actions; each run waits until the owner approves it in the environment `production`. It reaches AWS through the role `prorab-github-release` (stack `ProrabGitHub`), with no keys. See [release](operations.md#release).

So a release, and going back to an older commit, need only the GitHub app on a phone.

## Decided without the owner, 2026-12-19

The owner allowed merges with green checks and releases of `main` overnight. These small decisions were taken then; each can be undone:

- A release that waits for approval holds the group `release`, so a newer one stays pending. Before approving, cancel the older waiting runs, then approve the newest run on a `main` whose CI is green.
- #62 is closed: the migration `line_amounts` ran online without a failing row.
- `e2e/customers.spec.ts` waits for the tab History before axe checks the page. Waiting for it showed a bug: the history of a customer did not show a new note until a reload. Fixed in #94.
- The alarms `SiteDown` and `WorkerStopped` count a missing value as 0 (#99), because CloudWatch judged missing values late. The alarms are deployed and OK.
- `identity.test.ts` holds the older sign-up email only while no other test file has it (#100).
- Each release was checked after it went online: `/health`, an upload through CSP, CORS and a signed `PUT`, and all alarms OK. A failed check would go back to the previous image with the release workflow.

## Waiting for the owner

- SES production access: the answer of AWS to the support case. Then items 1 and 4 of MVP-I5.
- Stopping the site once more shows how soon `SiteDown` comes with #99, about 3 minutes expected. It stops the site, so it waits for the owner.
- #57: a nonce in the CSP makes every page render on each request.
- #64: repair or remove the generators in `docs/tools`.
- #65: how Next.js may change `AGENTS.md`.

## What needs AWS access

AWS access means the SSO profile `prorab` on the owner's Mac (`aws sso login --profile prorab`), or the AWS console. A web session has neither.

Through GitHub, without AWS access:

- A release: merge to `main`, or Run workflow, then approve.
- Going back: Run workflow with "Commit to go back to", then approve.

Only with AWS access:

- Changing or deleting a company with `npm run company:change`, `company:close` and `company:purge` in the release task.
- Reading the sign-up code from Secrets Manager (stack output `SignUpCodeSecret` of `Prorab`).
- Alarm tests: setting the desired count of the services `App` and `Worker` to 0 and back.
- Restoring a backup in RDS.
- Repeating a failed event with `aws ecs run-task`.
- Logs in CloudWatch, the SES console and the request for production access.
- Changing the access of GitHub: `npx cdk deploy ProrabGitHub`.

A web session can:

- Change code, tests and documents, and open pull requests.
- Run the tests of `infra/` (`infra/stack.test.ts`); they need no account. `npx cdk synth` needs the account, so it runs only with AWS access.
- Check the site from outside, for example `curl https://app.prorabagent.com/health`.
- Write the missing sections of [operations](operations.md).
