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
- [ ] **"New request from the website" emails** (the stopgap before the leads app, if it was published) hold the
      **whole submission**. Search and delete as below, including in Mailgun.
- [ ] **"Lead needs manual entry" emails** (from the website when saving failed) hold name, phone, state and type.
      Search the receiving mailbox for the phone number and name; delete, then empty the trash.
- [ ] The same message in **Mailgun**'s logs and stored messages. Retention on our plan: ______ . Ask Mailgun to delete it if
      they can.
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
- [ ] **Sign-in rate-limit table** (`rate_limit`, kept by the sign-in library) stores raw IP addresses. It covers staff
      and firm sign-ins, not claimants; include it only if the requester has signed in. **[COUNSEL]** retention.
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
- [ ] A later, new request from the same person: the app saves it but **holds** it until a staff member records an
      inbound call, an inbound text or a confirmed conversation (a form or chat never counts). Confirm that is right.
- [ ] How long to keep the request log.
- [ ] Retention periods: chat transcripts (30 days by default; the answers taken from them and the consent record stay
      with the lead), ad click ids (90 days), and everything the app keeps with no end date today.
- [ ] How long to keep the firm owner's **IP address and browser (user agent)** stored with each terms acceptance
      (`terms_acceptances`, contract evidence, cannot be edited). For example the life of the agreement plus the
      limitation period. This is the firm's data, not the claimant's.
