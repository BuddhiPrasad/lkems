# Test data

`test_data.sql` fills the database with clearly marked test data so every screen has something to show:

- Confirmed logins for every role (`lkems.test.<role>@example.com`, one shared password you choose).
- Two associations, six dojos (one is a school), eight coaches, 74 students with Sri Lankan names across
  senior, junior, cadet and kids age groups, class sessions, attendance, fees, a grading and an announcement.
- Tournament requests in every state (draft, waiting, approved, denied).
- Four tournaments:
  - **National Karate Championship 2026** (finished): single elimination, single elimination with repechage
    (both bronze ladders), team kumite with 3 bouts per match, solo kata with a Super 8 round, team kata.
  - **Southern Province Open 2026** (live today): double elimination (losers final and grand final still to fight),
    round robin (solo and team), an unstarted bracket for live scoring, kata in progress.
  - **Inter-Dojo Cup 2027** (upcoming): entries only, with a mix of paid/unpaid tickets and pending/denied medicals.
  - **Kandy Junior Open 2027**: approved from a request, still in the setup wizard.

Run it: replace `__TEST_PASSWORD__` in a local copy with the password you want (don't commit it), then run the
file in the Supabase SQL editor. It runs in one transaction and refuses to run twice.

Remove it: run `remove_test_data.sql`. It only deletes `[TEST]` records and `lkems.test.*@example.com` logins.

Check both scripts locally: `PGHOST=... supabase/tests/seed_test.sh` (seeds, removes, and seeds again on a scratch database).
