# Deletion requests: the steps outside the app (DRAFT)

The in-app deletion (admin, on the lead; branch `coderb/deletion-request`) erases the person's details in the leads
database. **It cannot reach copies elsewhere.** This is the manual part. Items marked **[COUNSEL]** need a lawyer before
we rely on them; nothing here is legal advice.

## Before starting
- [ ] Verify who is asking (the app records how). **[COUNSEL]** what verification is enough, and for a representative.
- [ ] Note the date received. **[COUNSEL]** which laws apply, the deadline to act and to answer, and any duty to refuse
      or keep (legal hold, dispute, billing records).
- [ ] Keep a request log with **no personal details**: lead id, dates, each step below with who did it.

## 1. In the app
- [ ] Run the deletion. Do it for every lead the screen lists as "check these too".
- [ ] Read its result and the urgent notes: they name the firms that opened the lead (step 4).

What stays by design: consent records as keyed hashes, the audit log, do-not-contact as a keyed hash of the number,
state, city, accident type and date. **[COUNSEL]** confirm each may be kept, and for how long.

## 2. Email
- [ ] **"Lead needs manual entry" emails** (from the website when saving failed) hold name, phone, state and type.
      Search the receiving mailbox for the phone number and name; delete, then empty the trash.
- [ ] The same message in **Resend**'s sent log. Retention on our plan: ______ . Ask Resend to delete it if they can.
- [ ] **Firm alert emails** carry only accident type, state and a one-time link (no details). Nothing to delete.
- [ ] Anything staff sent or forwarded by hand: mailboxes, texts, chat tools, notes, downloads, spreadsheets,
      screenshots. Ask each staff member.
- [ ] Mailbox or workspace backups and archiving rules. **[COUNSEL]** whether they must be purged or may age out.

## 3. Hosting and database
- [ ] **Neon restore window (point-in-time):** erased details stay recoverable until it passes. Our window: ______ .
      Do not restore to a time before the deletion without repeating it (docs/DEPLOY.md, section 9).
      **[COUNSEL]** may these age out, and what to tell the person.
- [ ] **Neon branches and dumps:** any branch, export or local copy made from production. Delete or re-create them.
      Rule: do not copy production data to development.
- [ ] **Vercel logs:** the apps do not log lead details. Retention on our plan: ______ ; log drains: ______ .
      Exception: the **old website form logged whole submissions**. Anyone who used it may be in those logs until they
      expire. **[COUNSEL]**
- [ ] Error trackers, analytics and ad platforms: none should receive personal details. Ad **click ids** are removed by
      the deletion and after 90 days; no job uploads them anywhere today.

## 4. Firms that have the details
A referral the firm never opened is withdrawn by the deletion; the firm saw no personal details.
For each firm that **opened** it (the app posts it a fixed notice and flags staff):
- [ ] Contact the firm in writing, by lead reference rather than by repeating the details.
- [ ] Record their answer and date in the request log.
- [ ] **[COUNSEL]** what the firm must do, what our firm agreement requires, whether a firm that became the person's
      lawyer must keep the file, and the wording of the notice and of this message.
- [ ] Details staff sent a firm by email or phone count too (step 2).

## 5. Answer the person
- [ ] Confirm in writing what was deleted, what is kept and why, and when backups age out. **[COUNSEL]** wording, and
      whether one confirmation may be sent to a number that asked us to stop.

## Open questions for counsel
- [ ] Whether a deletion request also means "do not contact" (the app treats it so).
- [ ] How a later, new request from the same person is handled (the app accepts it as new consent and flags it).
- [ ] How long to keep the request log.
