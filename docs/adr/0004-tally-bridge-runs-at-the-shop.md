# The Tally bridge runs on the shop's PC and connects out

TallyPrime only listens on `localhost:9000` of the shop's Windows PC, which a cloud server cannot reach. A small "Kiran Bridge" program on that PC (on during shop hours; owner confirmed 2026-12-02) connects out to the API over HTTPS, takes the bills waiting in `tally_sync_outbox`, posts them to TallyPrime and reports back; manual XML export/import stays as the fallback. Not built yet (upgrade piece 4).

## Considered Options

- **Run the API at the shop:** breaks hosting, backups and multi-shop.
- **Inbound tunnel to the shop PC:** fragile and opens the PC to the internet.
