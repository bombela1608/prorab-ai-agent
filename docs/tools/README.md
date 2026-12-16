# Docs generator

Wireframes are generated: edit `src/screens.py`, then run `.venv/bin/python wireframes.py` in this folder. Add a new one to `wireframes/README.md`.

Do not run `./build.sh`. The GraphQL schema, the milestones, the screens and the texts of the workflows were edited by hand after the last full run, and it would overwrite or remove these changes. Until the generators are repaired, the published files are right and the files in `src/` can be older. Edit the published file. `check-docs.mjs`, `check-example.mjs` and `check-sql.sh` work alone. The rest of this page describes the full run.

Edit the files in `src/`, then run `./build.sh`. Add `--sql` to also run the schema on PostgreSQL in Docker.

Needs Node.js, Python 3 and the Liberation Sans font.

| To change | Edit | Generates |
|---|---|---|
| Milestone scope, dependencies, acceptance | `src/milestones/*.md` | `milestones/0*.md` |
| Stack, design and jobs of a unit | `src/units.txt` | `milestones/0*.md` |
| Tables | `src/tables.txt`, and the purpose and section in `src/data-model.md` | `data-model/`, `data-model.md`, table links in `milestones/0*.md` |
| Columns added by a later unit | `src/table-changes.txt` | `data-model/`, `milestones/0*.md` |
| Workflows | `workflows.py` | `state-machines.md`, status values everywhere |
| GraphQL | `src/*.src`, `src/common*.gql` | `api/graphql/`, `api/permissions.md` |
| REST | `rest.mjs` | `api/openapi.yaml` |
| Wireframes | `src/screens.py` | `wireframes/` |
| Screens: route, components, data, behaviour | `src/ui.txt` | `ui/screens.md`, `milestones/0*.md` |
| Components | `src/components.txt` | `ui/components.md` |

All other documents are edited directly: `architecture.md`, `multi-tenancy.md`, `roadmap.md`, `tech-stack.md`, `api/README.md`, `milestones/README.md`, `ui/README.md`, `ui/tokens.css` and `reference/`.

## Table notation

`name || column type; column type || rules`. A `!` after the name marks an append-only table.

| Notation | Meaning |
|---|---|
| `u` `t` `i` `big` `b` `ts` `d` `j` `n` `r` `tr` `m` `cur` | uuid, text, integer, bigint, boolean, timestamptz, date, jsonb, quantity, rate, tax rate, money, currency |
| `t{a\|b}` | Allowed values |
| `?`, `=value` | May be null, default value |
| `>table`, `>>table` | Reference; reference to the control plane without a foreign key |
| `fsm` | Status defined by the workflow of the same table |
| `subject`, `actor`, `line` | Standard column groups |
| `U` `PU` `GU` `I` `PI` `C` `X` | Unique, partial unique, unique across tenants, index, partial index, check, raw constraint |
