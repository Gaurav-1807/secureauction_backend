# secureauction_backend

Node.js + Express + TypeScript REST API, background workers and MySQL migrations for the
Secure Online Auction & Trust Management Platform. Technology follows the project guide
(Node.js/Express, MySQL, REST, JWT); conventions follow `Flomiz_full/flomizfull_backend`.

See the design docs in `../docs/`. Migration workflow: `../docs/08-database-migrations.md`.

## Develop
```bash
cp .env.example .env          # local defaults use Homebrew MySQL (root, no password) + Redis
npm install
npm run db:setup              # create the database
npm run migrate:up            # apply migrations
npm run seed:all              # roles + permissions
npm run dev                   # tsx watch on :3001
```
Health: `GET /health`, `GET /readyz`, `GET /api/v1/time`.

## Migrations (same steps as Flomiz)
`npm run migrate:create <name>` · `migrate:up` · `migrate:down` · `migrate:rollback` ·
`migrate:status` · `migrate:up:all`. One logical change per file; never edit a merged migration.
