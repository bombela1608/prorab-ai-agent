# Data location

Where the data of companies and their customers is stored and processed, and which outside providers receive it. A new provider is added here in the same pull request as its adapter.

## Where data is stored

All data is stored in the AWS region `us-east-1`, in the USA: the database, files, backups, logs and the embedding container. `tenant_placement.region` is not used yet. Every company is in `us-east-1` until a story uses this column.

## Providers that receive data

| Provider | Receives | Where | Phase |
|---|---|---|---|
| Amazon Web Services | Everything above, emails sent and received (SES), errors and logs (CloudWatch) | `us-east-1` | MVP |
| Amazon Bedrock | Messages of conversations, passages and tool results for AI answers. The inference profile `us.` keeps requests in regions of the USA | USA | Pilot |
| OpenRouter, with the providers on our list (at the start `anyscale`, `deepinfra` and `fireworks`) | The same as Bedrock. It is the first model of the pilot, and Bedrock is the fallback. Requests forbid storage and training, as in [PILOT-B3](milestones/pilot/backend.md#pilot-b3-ai-assistant) | Data centres of the listed providers | Pilot |
| Amazon Location Service | Addresses, without names | `us-east-1` | Pilot |
| Twilio | Phone numbers and text of SMS | Set by the provider | Pilot |
| Stripe | Amounts, invoice numbers and the email of the paying customer. Card data goes only to Stripe | Set by the provider | Pilot |
| Stripe Billing | Name, email and card of the owner who buys a plan | Set by the provider | v1.0 |
| Amazon GuardDuty | Uploaded files, for the malware scan | `us-east-1` | v1.0 |
| QuickBooks, Slack | What the company chooses to send, as in [V1-B3](milestones/v1.0/backend.md#v1-b3-quickbooks-and-slack) | The provider's choice | v1.0 |

## Companies outside the USA

The statement for companies and customers outside the USA is an [open question](OPEN_QUESTIONS.md#companies-outside-the-usa).
