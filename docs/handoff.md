# Handoff: MVP-I5 Going online

The state of [MVP-I5](milestones/mvp/integration.md#mvp-i5-going-online) on 2026-12-18, for the next session. How to operate the platform is in [operations](operations.md). This page only says what is done, what is left, and who can do it.

## Done

- `infra/`: two CDK stacks in `us-east-1`. `ProrabBase` holds the DNS zone, the email domain and the image repository. `Prorab` holds the network, database, files, application, worker, release task and alarms.
- The name servers of `prorabagent.com` point to Route 53. The website `prorabagent.com` and `www` still run on Vercel through records in the zone.
- SES: the domain `prorabagent.com` in `us-east-1` is verified, DKIM too. SES still runs in the sandbox.
- `npm run release` and `npm run release:database` exist and ran once.
- Version `a67c0b32a590` is online at `https://app.prorabagent.com`. `/health`, the home page and `/account/sign-up` answer 200. HTTP goes to HTTPS. Application and worker run 1 of 1.
- `docs/operations.md` describes release, going back, alarms, repeating a failed event and restoring a backup.

Not yet in the running version: everything merged to `main` after this branch was made, for example the fixes of the December security review (#54). A new release after the merge brings them online.

## Left for MVP-I5

| # | Item | Needs AWS access |
|---|---|---|
| 1 | An invited owner signs up with the sign-up code, invites a colleague and takes a real job to a paid invoice, by hand | Only to read the code |
| 2 | A version that fails to start does not interrupt the site: release a version that fails `/health` and check that the old one keeps running | Yes |
| 3 | Restore a backup into a new database and write the time in [operations](operations.md#restoring-a-backup) | Yes |
| 4 | Emails reach the inbox in Gmail and Outlook. First ask for SES production access in the SES console | Yes, and the owner |
| 5 | Stop the site, then the worker, and check that each alarm comes | Yes |
| 6 | The owner confirms the alarm subscription in the email from AWS Notifications | No, the owner's inbox |
| 7 | Add to [operations](operations.md): changing the name, country or currency of a company on request, and deleting a company on request | No |
| 8 | Merge #53 (infra) and this branch, then set the story to Done | No |

Open risk: the image has no OpenSSL, and Prisma warns about it during the build. The migrations still ran. Adding `openssl` to the `Dockerfile` is a small change that a web session can make; it goes online with the next release.

## What needs AWS access

AWS access means the SSO profile `prorab` on the owner's Mac (`aws sso login --profile prorab`). A web session does not have it.

Only from that Mac:

- `npm run release` and `npm run release -- --back <commit>`.
- Reading the sign-up code from Secrets Manager (stack output `SignUpCodeSecret` of `Prorab`).
- Alarm tests: setting the desired count of the services `App` and `Worker` to 0 and back.
- Restoring a backup in RDS.
- Repeating a failed event with `aws ecs run-task`.
- Logs in CloudWatch, the SES console and the request for production access.
- `npx cdk diff` or `npx cdk deploy` against the account.

A web session can:

- Change code, tests and documents, and open pull requests.
- Run the tests of `infra/` (`infra/stack.test.ts`); they need no account. `npx cdk synth` asks AWS for the availability zones, so it needs access.
- Check the site from outside, for example `curl https://app.prorabagent.com/health`.
- Write the missing sections of [operations](operations.md).
- Prepare the next release. The owner starts it from the Mac.
