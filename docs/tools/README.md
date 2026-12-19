# Document tools

The published files in `docs/` are edited by hand. The generators that once made them were removed (#64), so there is no full build.

What is left:

| Tool | Use |
|---|---|
| `wireframes.py` | Draws the wireframes. Edit `src/screens.py`, then run `.venv/bin/python wireframes.py` in this folder. Add a new one to `wireframes/README.md`. Needs Python 3 with `pillow` and the Liberation Sans font. |
| `check-docs.mjs` | Checks the Mermaid diagrams and the links between the published documents. |
| `check-example.mjs` | Checks the GraphQL examples in `docs/api/README.md` and `docs/ui/README.md` against the staff schema in `docs/api/graphql/staff`. |
| `check-sql.sh` | Runs `docs/data-model/schema.sql` on PostgreSQL in Docker and checks the roles and row security. |

Run `npm ci` in this folder once for the Node.js checks.
