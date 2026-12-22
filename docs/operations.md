# Operations

How the MVP runs online, and what an operator does. The setup is in `infra/` ([MVP-I5](milestones/mvp/integration.md#mvp-i5-going-online)). Everything runs in one AWS account, in region `us-east-1`.

## What runs where

| Part | Where |
|---|---|
| `app.prorabagent.com` | Application on ECS Fargate behind a load balancer with HTTPS |
| Background work | Worker on ECS Fargate |
| Database | PostgreSQL on RDS, saved every day and kept for 7 days |
| Files | S3. Deleted and replaced files stay for 7 days |
| Email | SES, sent over SMTP from `noreply@prorabagent.com` |
| `prorabagent.com`, `www.prorabagent.com` | The website on Vercel. Only its DNS records are in AWS |

| Stack | Holds |
|---|---|
| `ProrabBase` (`infra/base.ts`) | DNS zone with all records the domain needs, email domain, image repository |
| `Prorab` (`infra/stack.ts`) | Network, database, files, application, worker, release task, nightly purge of old demo copies, alarms |
| `ProrabGitHub` (`infra/github.ts`) | The role that the release workflow of GitHub takes. Deployed by hand, never by a release |

## Before the first release

Releases run on GitHub (see [release](#release)). Do this once on a computer that releases by hand or changes the access of GitHub.

1. Install the AWS CLI, Docker and Node.js. Docker must build for `linux/arm64`: an ARM Mac does it directly.
2. Sign in to AWS with single sign-on (start URL and SSO region from the owner):

   ```bash
   aws configure sso --profile prorab
   aws sso login --profile prorab
   export AWS_PROFILE=prorab
   ```

3. Prepare the account for CDK, once per account and region:

   ```bash
   cd infra && npx cdk bootstrap aws://<account-id>/us-east-1
   ```

4. Set the address that gets the alarms. It stays out of Git.

   ```bash
   export ALARM_EMAIL=<address>
   ```

## Moving the domain to Route 53

The domain is registered at Name.com. Its DNS is on Vercel until the name servers move. The zone in `ProrabBase` already has every record the domain needs on that day:

| Record | Value | Why |
|---|---|---|
| `prorabagent.com` A | `76.76.21.21` | The website stays on Vercel |
| `www.prorabagent.com` CNAME | `cname.vercel-dns.com` | The website stays on Vercel |
| `prorabagent.com` CAA | `amazon.com`, `amazontrust.com`, `awstrust.com`, `amazonaws.com`, `letsencrypt.org`, `pki.goog`, `sectigo.com` | Amazon issues the certificate of `app.`. Vercel issues the certificates of the website |
| 3 DKIM CNAMEs, `mail.` MX and TXT, `_dmarc` TXT | From SES | Email of the domain |

Vercel also answers every other name of the domain (`*.prorabagent.com`). After the move, only the records above exist.

1. Run `npm run release`. The first time, it creates `ProrabBase` and stops. It prints the 4 name servers of the zone.
2. Copy the email records to the DNS on Vercel, so SES can check the domain before the move:
   - the 3 `DkimRecord` outputs of `ProrabBase` (CloudFormation console, stack `ProrabBase`, Outputs),
   - `mail.prorabagent.com` MX `10 feedback-smtp.us-east-1.amazonses.com`,
   - `mail.prorabagent.com` TXT `v=spf1 include:amazonses.com ~all`,
   - `_dmarc.prorabagent.com` TXT `v=DMARC1; p=quarantine; adkim=s; aspf=r`.
3. Wait until the SES console shows the domain `prorabagent.com` as verified. Then ask for production access in SES.
4. At Name.com, set the 4 name servers of step 1.
5. Check that the website still opens at `https://prorabagent.com` and `https://www.prorabagent.com`.
6. In the Vercel project of the website, open Domains. Both names must show a valid configuration. If Vercel asks for a different A record, change `VERCEL_ROOT_ADDRESS` in `infra/base.ts` and release again.

## The website

The website `prorabagent.com` and `www.prorabagent.com` is the Vercel project `prorab-site` (repo `bombela1608/prorab-site`), in the Vercel team of the login `bombela1608`. The domain itself is in the Vercel team `prorab-ai` of the login `eugene-5162`, and its DNS is in Route 53. Only `app.prorabagent.com` is on AWS.

Because the domain is in another Vercel team, Vercel asks the project to prove it may use the domain. `infra/cdk.json` holds the values in `websiteVerification`, and `ProrabBase` publishes them as TXT `_vercel.prorabagent.com`.

1. If Vercel shows new values for the domain in the project `prorab-site`, copy them to `websiteVerification` in `infra/cdk.json`.
2. Release, so `ProrabBase` publishes them.
3. In Vercel, project `prorab-site`, Settings, Domains: both names must show a valid configuration.

The old address `prorab-ai.com` redirects to `prorabagent.com`. The mail address of the website stays on `prorab-ai.com` until `prorabagent.com` receives mail.

## Release

A person approves every release. The workflow `Release` (`.github/workflows/release.yml`) runs `npm run release` on GitHub, so no computer of ours is needed.

1. Merge the pull request into `main`. The workflow starts and waits. To release `main` without a merge, open Actions, workflow `Release`, and choose Run workflow on `main`.
2. Approve it: in the GitHub app or on github.com, open the waiting run and choose Review deployments, then `production`, then Approve. GitHub also sends a notification.
3. Watch the run. At the end, its log says `Version <commit> is online`.

Only one release runs at a time. A release that has started always finishes. Only the newest commit of `main` is released (`scripts/release-queue.ts`):

- While a release waits for CI or runs the gate, it stops as soon as `main` moves on. Its jobs end green, and the job `release` is skipped.
- After each merge, the workflow `Release queue` cancels the releases of older merges that wait for approval. A run started by hand may go back, so it is never cancelled.

The release does this:

1. It updates `ProrabBase`.
2. It stops if the name servers of the domain are not the ones of the zone. The certificate of `app.` cannot be checked before.
3. It builds the image for ARM and pushes it, unless the repository has it.
4. It runs `npm run release:database` in the release task with the new image: migrations, then the login of the application.
5. It updates `Prorab`. ECS starts the new version next to the old one. If the new one does not answer `/health` within 2 minutes, ECS stops it and the old one keeps running.
6. It builds a fresh copy of the [demo company](#the-demo-company) with `npm run demo:build` in a release task of the new version. The worker of the old version is stopped by then, so it cannot run the events of the copy in build. The release waits up to 15 minutes (`DEMO_WAIT_MINUTES`). A failed or slower build does not stop the release: the run page shows it as an error `Demo company`, and the old copy stays at `demo`. While that task still runs, the next release refuses to start.

The first release creates the services without tasks, runs step 4, then starts them and builds the demo. At the end, it names the secret that holds the sign-up code (`SIGN_UP_CODE`). Sign-up is open since 2026-12-19 and the app does not get the code; to close sign-up, set `SIGN_UP_OPEN` in `infra/stack.ts` to false and release, then give the code to invited owners.

If the migrations fail, the release stops and the old version keeps running. The log is in the CloudWatch log group of the release task.

A release of a merge first waits until CI passed on the same commit (job `wait-ci`), then runs the release gate on it (job `gate`, below), and asks for approval only then. `wait-ci` waits while CI is queued or runs, up to 120 minutes (`CI_WAIT_MINUTES`): CI of `main` runs one commit after the other. It stops the release only when CI fails, does not end in time, or GitHub fails 10 calls in a row. The image skips the type check, so CI is what checked it. CI of a commit on `main` is never cancelled by a newer merge.

The release waits up to 35 minutes for the migrations. If they still run after that, the release stops and says so. The old version keeps running, and the next release refuses to start while that release task runs, so two migrations never run at once. Wait until the task stops: ECS, the cluster, tab Tasks. That check needs `ecs:ListTasks` for the GitHub release role (`infra/github.ts`). Until the stack with it is deployed, the release warns and skips the check.

### Staging first

`npm run release -- staging` and `npm run release -- production` name the target; without one the release goes to production, as the workflow calls it (`scripts/release-target.ts`). The rule of [PILOT-I4](milestones/pilot/integration.md#pilot-i4-safe-changes) is that production refuses a version that has not passed on staging.

We have no staging yet: it is a paid copy of the stacks and waits for the owner (#461). So today:

- `npm run release -- staging` stops and says that staging is not built.
- The rule is off. `RELEASE_REQUIRE_STAGING=true` switches it on. Then a release to production reads the output `PassedImageTag` of the stack `ProrabStaging` and stops unless it names the image of this commit, or if that stack does not exist. Going back is not checked: it starts a version that was released before.

Switch the rule on in the job `release` only after staging is built and its release writes `PassedImageTag`.

### The release gate

Before a commit is released, the main flows of an owner must pass on a production build with the strict Content-Security-Policy, the real database and the worker:

```bash
npm run e2e:gate
```

It runs the tests tagged `@release-gate` in the integration project: `e2e/release-gate.spec.ts` (the setup from Get started with the address, a service, the tax rate and an employee, then Today; a new order through to Confirmed; an invoice that is issued and paid), the start page in `e2e/visit.spec.ts`, the sessions in `e2e/session.spec.ts`, and the demo in `e2e/demo.spec.ts` (the start as owner and a refused change on an invoice). Locally it builds the app and starts it on port 3001 with the worker; a server that already runs on that port is used as it is.

The release workflow runs the gate in its job `gate`, on the commit of the release, after its CI and before the approval. If the gate fails, the release does not start: the job `release` needs a passed gate, and the traces of the failed tests are kept with the run as `release-gate-traces`. Going back to an earlier commit (`back`) starts an image that was released before, so it skips the gate (owner's rule after the release of 2026-12-20, #462).

### Checking the Content-Security-Policy after a release

After a release, check from your computer that the pages run only scripts with the nonce of their answer (#50):

```bash
npx tsx scripts/csp-check.ts https://app.prorabagent.com
```

It only reads: it signs in to nothing and sends no form. It prints one line per check and ends with code 1 if one fails:

- `/account/sign-in` has exactly one Content-Security-Policy, whose `script-src` has a nonce and `'strict-dynamic'` and neither `'unsafe-inline'` nor `'unsafe-eval'`.
- `worker-src` allows `'self'`, for the service worker of the work pages.
- Two requests get different nonces.
- In Chromium, sign-in and an unknown address load with nothing refused, Next.js starts, and the email field takes input.
- `/health` answers `ok`.
- `/frame` on `widget.<platform>` has only its own policy. It is skipped while no widget keys are set. Name another widget address with `--widget <URL>`.

If a check fails, go back to the previous version (see [Going back](#going-back)).

### A stack without outputs

If the first create of a stack fails, CloudFormation removes what it made and leaves the stack in the state `ROLLBACK_COMPLETE`, without outputs. A release then stops and names the state. Such a stack cannot be updated: find the cause in the events of the stack, delete the stack in the CloudFormation console, and release again. Deleting a stack is the owner's step.

### Access of GitHub to AWS

There are no AWS keys in GitHub. Each run gets a short token from GitHub, and AWS trades it for the role `prorab-github-release` of the stack `ProrabGitHub` (`infra/github.ts`). The role trusts only jobs of the environment `production` of this repository. That environment allows only the branch `main` and needs the owner's approval.

| In GitHub | Where | Value |
|---|---|---|
| `AWS_RELEASE_ROLE_ARN` | Repository variable | Output `ReleaseRoleArn` of `ProrabGitHub` |
| `ALARM_EMAIL` | Secret of the environment `production` | The address that gets the alarms |
| Environment `production` | Settings, Environments | Required reviewer: the owner. Deployment branch: `main` |

The release never deploys `ProrabGitHub`, so a release cannot widen its own access. To change the role, change `infra/github.ts` and deploy it from a computer with administrator access:

```bash
cd infra && npx cdk deploy ProrabGitHub
```

The deploy goes through the roles of `cdk bootstrap`, whose CloudFormation role may create anything in the account. The approval and the branch rule are what protect the account.

### Release from a computer

When GitHub cannot run, release from a computer that is set up as in [before the first release](#before-the-first-release): check out the commit, then run `npm run release`. The working tree must be clean: the image is named after the commit.

## Going back

A migration works with the old and the new version, so going back changes only the image.

`npm run check` keeps this true: `scripts/check-old-code.ts` refuses a new migration that drops or renames what the old code uses, changes the type of a column, makes an existing column required, or adds a required column without a default. Taking something away is a later migration, once no released version uses it. That migration names the reason in a line `-- old-code-safe: <reason>`, and the review checks it.

1. Find the commit of the version to go back to. The repository keeps the last 30 images.
2. In Actions, workflow `Release`, choose Run workflow on `main` and enter the commit in "Commit to go back to": its full SHA as GitHub shows it, or at least its first 12 characters. Approve the run as above.

From a computer: `npm run release -- --back <commit>`.

Going back has its own queue in GitHub, so a merge that starts a release never cancels a waiting rollback. If a release runs at the same moment, CloudFormation refuses the second update of the stack and that run fails; run it again when the first one is done.

## When an alarm comes

Alarms go to `ALARM_EMAIL`. A second message comes when the alarm is over.

| Alarm | Meaning | First step |
|---|---|---|
| `SiteDown` | No healthy application for 3 minutes. A missing value counts as no healthy application. Before that rule it came about 10 minutes after the stop (checked 2026-12-19), because CloudWatch judges missing values late | ECS console, service `App`, tab Events and Logs. Go back if the last release caused it |
| `EventWaits` | An event has waited longer than 5 minutes | Worker logs. The worker is slow or stuck |
| `WorkerStopped` | The worker has reported nothing for 5 minutes. A missing value counts as no report. Before that rule it came about 10 minutes after the stop (checked 2026-12-19) | ECS console, service `Worker`. Start a new task if it is not running |
| `EventFailed` | An event has finally failed | Find the id in the worker log `Event failed for good`, fix the cause, then repeat the event |

### Alarms of the pilot

PILOT-I4 adds these alarms. They are not built yet: alarms and dashboards are paid resources in `infra/`, and they wait for the owner (#461). Until then only the alarms above are sent.

| Alarm | Limit | First step |
|---|---|---|
| Errors of ours | More than 1% of answers in 5 minutes | Logs of `App`, lines `Error reported`. Go back if the last release caused it |
| Slow answers | 95% take longer than 1 second, for 10 minutes | Database load in RDS, then the slowest operations in the logs |
| A conversation without an answer | No answer of AI and no handover for 2 minutes | Worker logs of the group `ai`. Answer the customer by hand from the inbox |
| A message of Stripe or Twilio not handled | 10 minutes | Worker logs; then [a stuck job](#a-stuck-job) |
| The demo | The nightly build or the deletion of old copies failed | Release task logs, lines of the demo company |
| Cost of AI | 80% of the daily limit of one company | The conversations of that company and their AI runs |
| Comparison with Stripe | Any difference in the nightly comparison | Compare the payments named in the alarm with the Stripe dashboard |

## A stuck job

Background work runs as events in the worker. Each group of events has a time limit (`JOB_GROUP_TIME_LIMITS_MS` in `src/platform/events/groups.ts`): 2 minutes for AI and email, 15 for imports, 30 for documents of AI, 5 for the rest. A handler that runs longer is stopped, its place is free again, and the event is tried again after 10 seconds, 1 minute, 10 minutes, 1 hour and 6 hours. A worker that dies keeps an event for at most 2 minutes; then another worker takes it.

1. `EventWaits` means events wait, not that one is stuck. Check that the service `Worker` runs, and look for `Event handler failed` in its logs.
2. After the last try the event fails for good (`EventFailed`). Fix the cause, then [repeat the event](#repeating-a-failed-event).
3. An import of a company that has not moved for 1 hour is closed as failed (`Import closed as stuck` in the log); the company can start it again.
4. A release task that still migrates is shown in ECS, the cluster, tab Tasks. The next release waits until it stops.

A handler that runs out of time may still finish its work. Handlers accept an event twice, so repeating it is safe.

## Changing the model of AI

The model of the chat is `AI_MODEL`, and `AI_FALLBACK_MODEL` answers when it fails, both as `<provider>:<model>` with a fixed version (`src/modules/ai/model/settings.ts`). Online, only models on `approvedModels` in that file start; a model gets there after it passed the 50 test conversations, attacks included. The list is empty today and `AI_MODEL` is not set online, so conversations go to people.

1. Add the model to `approvedModels` in a pull request that shows its passed test run.
2. Set `AI_MODEL` (and `AI_FALLBACK_MODEL`) in the environment of `App` and `Worker` in `infra/stack.ts`.
3. Release. A value that is not approved stops the new version at its start, and the old version keeps running.

## A stopped Stripe account

Card payments are not built yet ([PILOT-B5](milestones/pilot/backend.md#pilot-b5-card-payments)). What is decided: when Stripe stops the account of a company, everyone with `payment.refund` in that company gets the notice `payment_problem`. The steps for us are written here when B5 is built.

## Changing a key or a password

None of these are in Git, the image or the parameters of a stack. After each change, check one of the things that the key protects.

| Key | Where | How to change it |
|---|---|---|
| `WIDGET_TOKEN_KEYS` | Secret `prorab/widget-token-keys` | Put the new key first: `new-id:new-secret,old-id:old-secret`. The first key signs, every key checks. Restart `App` and `Worker`. After 30 days, the longest life of a visitor token, remove the old key and restart again |
| `LINK_SIGNING_KEYS` | Secret `prorab/link-signing-keys` | As above, but keep the old key for 1 year, the longest life of a link |
| Password of the application login | The secret of the stack `Prorab` whose name starts with `AppLogin` | At a quiet hour: put the new password in the secret, letters and digits only, as it stands in an address, run the release task with `npm run release:database` (as in [repeating a failed event](#repeating-a-failed-event), with that command), then restart `App` and `Worker` at once. Between the two steps new connections of the running tasks fail |
| Password of the purge login | The secret whose name starts with `PurgeLogin` | Put the new password in the secret and run `npm run release:database` as above. Only the release task uses it |
| Password of the database owner | Secret of the RDS database | Change the master password in RDS and the same value in its secret. Only the release task uses it |
| SMTP login of SES | The secret whose name starts with `Smtp`, made from an access key of `infra/stack.ts` | A new access key is a change of `infra/stack.ts`; that is the owner's step |
| `SIGN_UP_CODE` | The secret that the output `SignUpCodeSecret` names | Put a new value in the secret and restart `App`. Only used while sign-up is closed |

A key id is letters, digits and dashes; a secret is at least 43 characters of base64url, such as the output of `openssl rand -base64 32 | tr '+/' '-_' | tr -d '='`.

To restart a service with the new secret, start a new deployment: ECS, the cluster, the service, Update, Force new deployment. Or:

```bash
aws ecs update-service --region us-east-1 --cluster <ClusterName> --service <AppService> --force-new-deployment
```

## Repeating a failed event

The worker takes the event in its next round. Run the release task with the retry command:

```bash
aws ecs run-task --region us-east-1 --cluster <ClusterName> --launch-type FARGATE \
  --task-definition <ReleaseTaskDefinition> \
  --network-configuration 'awsvpcConfiguration={subnets=[<ReleaseSubnets>],securityGroups=[<ReleaseSecurityGroup>],assignPublicIp=ENABLED}' \
  --overrides '{"containerOverrides":[{"name":"release","command":["npm","run","events:retry","--","<event-id>"]}]}'
```

The values in angle brackets are outputs of the stack `Prorab`.

## Changing a company

A company cannot change its name, country or currency itself ([MVP-B2](milestones/mvp/backend.md)). Support does it when the owner asks.

Only an active company changes. One that is closing, being deleted or deleted is refused with `GUARD_FAILED (company_closing)`.

1. Check that the request comes from the owner of the company, from the email address of their login.
2. Run the release task with the change command. Give only the values that change:

   ```bash
   aws ecs run-task --region us-east-1 --cluster <ClusterName> --launch-type FARGATE \
     --task-definition <ReleaseTaskDefinition> \
     --network-configuration 'awsvpcConfiguration={subnets=[<ReleaseSubnets>],securityGroups=[<ReleaseSecurityGroup>],assignPublicIp=ENABLED}' \
     --overrides '{"containerOverrides":[{"name":"release","command":["npm","run","company:change","--","<slug>","--name","<name>","--country","<code>","--currency","<code>","--reason","<request>"]}]}'
   ```

3. Read the result in the CloudWatch log group of the release task. A change shows each value before and after:

   ```text
   currency: USD -> CAD
   <slug> is changed. The audit log has the entry tenant.details_changed.
   ```

4. Answer the owner.

`<slug>` is the address of the company in `app.prorabagent.com/t/<slug>`. `--reason` is required and goes into the audit log, for example the date and sender of the request. A country is an ISO 3166-1 code such as `CA`. A currency is one of `CURRENCIES` in `src/modules/company/lists.ts`.

What changes with each value:

| Value | Also changes |
|---|---|
| Name | Nothing else. The PDF of an invoice is made when it is sent or opened, so it shows the new name, also for an invoice issued before |
| Country | The tax rates of the company move to the new country. Ask the owner to check the tax rate afterwards |
| Currency | The price list "Standard" and the leads without a value |

The currency changes only while the company has no prices, no leads with a value, no orders, no invoices and no payments. Otherwise the command refuses with `GUARD_FAILED (currency_in_use)` and the counts. Amounts are never converted, so the owner then creates a new company.

The country changes only while the company has no issued invoice: the tax of an issued invoice belongs to the country it was charged in. Otherwise the command refuses with `GUARD_FAILED (country_in_use)` and the count. Draft invoices do not count: their tax rate moves with the company before they are issued.

## The demo company

The public demo (PILOT-B11) shows the invented company "Bright Home Services" at the address `demo`. Visitors only read it. Each copy is built by the script in `src/modules/demo`, through the commands of a real company, and uses the fakes of email and AI, so nothing of it reaches a person or a provider.

**New copies.** A copy is built under `demo-<yyyymmdd>`. When it is complete, one transaction gives it the address `demo` and gives the old copy `demo-old-<yyyymmdd>`. Copies are built:

- by each release, after the update of the services;
- by the worker every night after 03:00 in Los Angeles, once the current copy is older than that time. If no copy has the address `demo`, as after a release whose build failed or stopped, the worker builds one at its next check, once per night;
- by hand, in the release task as in [changing a company](#changing-a-company): `npm run demo:build`. Locally `npm run db:reset` runs it.

If a build fails, the copy at `demo` stays, the unfinished copy gets an address `demo-old-...`, and the error goes to the error log of the process. The worker tries again the next night. Timers of the demo company never fire on their own, so its held times and unconfirmed orders stay as the script left them. While a copy is built, the worker runs none of its events: the build runs them at the time of its steps.

**Switching the demo off.** The demo is open only while the setting `DEMO_ENABLED` is `true` (PILOT-B11.3). The application is `false` by default; production sets it to `true` in `infra/stack.ts` (`DEMO_ENABLED`), as the owner decided on 2026-12-21. To switch the demo off, set it to `false` there and release. Then `/auth/demo` answers "not found" and open demo sessions end with their next request.

**Deleting old copies.** Run `npm run demo:purge` in the release task. It deletes every `demo-old-...` copy: its files, invitation links and sessions, every row of its tables with the purge login, and then its row. Nothing of an old copy stays, and nothing of the copy at `demo` can be deleted: the purge login may delete only rows of a company in `purging` or of an old demo copy. If it stops, run it again. One copy is about 1,000 rows. In production the rule `DemoPurge` of EventBridge (`infra/stack.ts`) starts it in the release task every day at 12:00 UTC (`DEMO_PURGE_SCHEDULE`), after the nightly copy. Its log is in the log group of the release task.

## Deleting a company

Until v1.0 a company cannot delete itself. Support deletes it when the owner asks ([multi-tenancy](multi-tenancy.md#life-of-a-company)). The company is `closing` for 30 days, so the request can still be cancelled. Then the purge deletes it.

Run each command in the release task, as in [changing a company](#changing-a-company): put the command into `"command":[...]` of the overrides.

1. Check that the request comes from the owner of the company, from the email address of their login.
2. Ask the owner to download what they need, such as invoices. Nothing can be restored after the purge.
3. Start the closing:

   ```text
   npm run company:close -- <slug> --reason <request>
   ```

   The log names the time from which the purge may run:

   ```text
   <slug> is closing. Run company:purge from 2027-01-17T10:00:00.000Z on. Until then --cancel undoes it.
   ```

4. Answer the owner with that date. Until then the company works as before.
5. After that date, run the purge:

   ```text
   npm run company:purge -- <slug> --reason <request>
   ```

6. Check the log. It ends with `<slug> is deleted. Its address stays taken.`

`--reason` goes into the audit log, which stays after the purge. Write the date and the channel of the request, not the name or address of a person.

To cancel within the 30 days, run `npm run company:close -- <slug> --cancel --reason <request>`. The company is `active` again, and nothing is deleted. Emails that fell into the closing were not sent and are not sent later: tell the owner to use "Send again" on an issued invoice and "Invite again" for an invited member (#325).

What the purge deletes:

| Store | What happens |
|---|---|
| Tables of the company | Every row, with the database login `prorab_purge` of the role `app_purge`. It can delete rows only of a company in `purging` |
| Files | Every file under the folder of the company. Older versions stay for 7 days, like every deleted file |
| Invitation links | Deleted |
| Sessions in the company | Deleted, with the device and address of each |
| Row of the company | Stays with its id, address and dates, without name. The address is never given to another company |
| History of the closing | Stays: the status changes and audit entries of the closing and the purge |
| Logins of the people | Stay. They may belong to other companies. V1-B6 deletes logins that belong to no company |
| Backups | Keep the company for 7 days |

Before it changes anything, the purge needs a reason and checks that the purge login connects, because a company in `purging` cannot go back. A legal hold stops the purge also when it was placed after the company entered `purging`: nothing is deleted, and the purge says so. If the purge stops, run it again. It continues where it stopped. If rows are left, the purge ends with `GUARD_FAILED (purge_incomplete)` and the count of each table.

## Restoring a backup

RDS keeps a daily backup and the changes in between for 7 days. A restore creates a new database and does not touch the running one.

1. In the RDS console, select the database of the stack `Prorab`.
2. Choose Actions, then Restore to point in time. Choose the time.
3. Use the same instance class and the subnet group and security group of the running database.
4. Wait until the new database is available. Note the time it took in the table below.
5. To use it, point the stack at the new database, or copy the data you need from it.

| Date | Size of the database | Time to available |
|---|---|---|
| 2026-12-19 | 20 GB, 2.9 GB used (`db.t4g.micro`) | 9 minutes until the data was restored and the database restarted; 30 minutes until the status `available`, because RDS first backs up the new database |

## Checking the chat widget

The chat widget of [PILOT-F1](milestones/pilot/frontend.md#pilot-f1-chat-widget) runs on `widget.<platform>`. CI tests it only in Chrome (`e2e/widget.spec.ts`), and checks that `widget.js` is at most 30 KB compressed (`npm run widget:build`). Do the checks below by hand before the first company uses the chat, and after each change of `widget/`.

A company adds the chat with one line in its pages, with the key of its widget:

```html
<script src="https://widget.prorabagent.com/widget.js?key=<key>" defer></script>
```

Locally, `npm run dev` with `MOCK_API=1` answers the key `wk_mock` with written answers. Open `http://widget.localhost:3000/frame?key=wk_mock` to see the chat alone.

1. Firefox and Safari: on an allowed website, send a message, reload the page, and open the chat again. The conversation must continue.
2. Firefox and Safari: on a website that is not allowed, open the chat. The browser must show no chat, and its console names `frame-ancestors`.
3. WordPress: add the line above with a Custom HTML block. The button must appear, and the chat must open.
4. Screen reader (VoiceOver or NVDA): open the chat and receive an answer. The reader must read the new message aloud.
5. Lighthouse: test a plain page without the line and with it, in the Performance category on Mobile. The score may change by at most 2 points.

| Date | Version | Firefox | Safari | WordPress | Screen reader | Lighthouse without / with |
|---|---|---|---|---|---|---|
| Not checked yet | | | | | | |
