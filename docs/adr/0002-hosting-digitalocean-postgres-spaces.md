# Hosting: DigitalOcean App Platform, managed Postgres, Spaces; members-only login

The API runs as one App Platform service in Bangalore with managed Postgres 16 (free/dev tier for the pilot, backups skipped for now: owner, 2026-12-02). Everything the server records lives in Postgres (voice-log records, corrections, login limits), and audio/photo bytes in a private Spaces bucket with versioning, so redeploys and a second instance lose nothing. Only phones the owner adds in the admin tool can log in; the owner relays the code from the admin tool until WhatsApp OTP exists, and a temporary fixed PIN (`TEMP_MASTER_OTP`) is to be removed then. Full design: `docs/superpowers/specs/2026-12-02-hosting-basics-design.md`.

## Considered Options

- **A disk volume for logs:** App Platform services have none, and it ties us to one server.
- **WhatsApp OTP or SMS now:** Meta verification and DLT registration take days to weeks; relay is enough for 3–4 trusted shops.
- **Production DB tier:** better backups, more cost; deferred by the owner until shops grow.
