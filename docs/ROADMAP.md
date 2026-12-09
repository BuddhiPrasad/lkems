# Roadmap

Follows the build order in the rebuild spec.

## Done in this first PR
1. **Foundation**: Vite + React + TS + Tailwind scaffold, Supabase client, full database schema for every area in the spec (org tree, tournaments, entries, draws, scoring, dojo operations, payments, grading, subscriptions, notifications), RLS on every table with tests, storage buckets.
2. **Auth and roles**: email/password login, invite + set-password flow, forgot password, role-based routing and sidebars (from the Bubble menu option sets), blocked page, "use the mobile app" page for students.
3. **Org tree**: associations, dojos/schools, coaches, students (with printable QR ID card), event organizers, referee council, admin staff with obligation powers, subscription plans. Each record can be sent a login invite.
4. **Tournament requests and setup**: associations and event organizers request tournaments (draft → waiting for approval); super admin approves (creates the tournament) or denies with a reason. Admin wizard: Details (incl. logo upload) → Solo/Team Kumite → Solo/Team Kata events → Mats (manager, 3rd umpire, referees) → Final checks and publish.
5. **Server-side rules already in the database**: QR check-in, kumite score totals and senshu, 8-point lead and time-up decisions, winner/loser advancement, kata total (drop high and low), realtime publication for scoreboards.

## Next
- **Entries**: dojos/coaches pick students per event (age/belt/weight checks), teams, coach approvals, medical report review.
- **PayHere**: checkout + `payhere-notify` Edge Function verifying `md5sig` (needs merchant ID/secret).
- **QR check-in page** using `html5-qrcode` and `check_in_participant()`.
- **Draw engine**: pure TS module (byes, round names, feed links) for single elimination, repechage, double elimination, round robin; saved through one SQL function in a transaction. Kata rounds and Super 8.
- **Scoring screens**: kumite mat scoring with synced match clock, kata judge entry, public big-screen scoreboards over Supabase Realtime.
- **Dojo operations**: class sessions, QR class attendance, student/coach payments, grading nominees and scheduled gradings.
- **Associations**: subscriptions and billing cycles (pg_cron), announcements and notifications.
- **Mobile app** for students and parents.
