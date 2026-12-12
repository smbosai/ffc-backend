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

### A "never contact me" request that arrives AFTER the lead was erased
The erasure blanks the lead's phone, so nothing on the erased lead can be stopped any more, and a second deletion of an
erased lead does nothing (it is a no-op by design). If the person asked for "never contact" in the first request, the
number is already on the do-not-contact list as a keyed hash; check the lead's audit for `dnc.hashed`. If they ask **later**:
- [ ] The number must be added to do-not-contact **by phone number, typed by a staff member** (the lead no longer holds it).
- [ ] **Staff can add a typed number: sign in as an admin, open "Do not contact" in the menu** (`/dnc`), type the number,
      add a short reason if useful (no names, numbers or emails: the reason is kept in the audit log, which cannot be
      edited), tick the box and add it. Only a scrambled (keyed hash) form of the number is saved; the audit shows who
      added it and when, never the number. Adding the same number again changes nothing. It then blocks the number like a
      STOP: no routing, referral, call, text or email. Leads that hold it now are stopped (a held automatic assignment ends,
      and a firm that has the lead is told); a new request from it later is saved and held for staff. It does not close
      leads: do that yourself if you want to.
- [ ] The other ways a number gets stopped all start from a lead that still holds it: staff record the outcome
      **Asked to stop** on a lead (`sms.opt_out`, channel staff); the person types "stop" in the website chat, or the AI
      chat takes its stop exit (both `sms.opt_out`); or a deletion with "never contact" on that lead (`dnc.hashed`). A
      second deletion of an erased lead does nothing, so it cannot add the number.
      - If the person has a **newer lead that is not erased**, **Asked to stop** on it also works: it adds the number to
        do-not-contact and tells the firms; it **does not delete anything**, but it **also closes that lead** (closed lost)
        and takes it back from firms holding it, unless it is already signed. Prefer the typed-number action when you only
        want the number stopped. Run a deletion on that lead only if the person also asks for it to be deleted.
- [ ] Meanwhile record the request in the request log (no personal details) and tell the person it is pending.

### Known limit: two requests at the same moment
If two deletion requests for the same lead are handled at the same moment, the erasure itself happens once (the second is a
no-op), but both runs can post the fixed notice to the firms that opened the lead, so a firm may get **the notice twice**.
It is a duplicate message only; no details are sent. Low priority; ignore the second one.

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
- [ ] Whether a deletion request also means "do not contact" (the app treats it so), and how a later "never contact" request on an already-erased lead is recorded (see step 1).
- [ ] A later, new request from the same person: the app saves it but **holds** it until a staff member records an
      inbound call, an inbound text or a confirmed conversation (a form or chat never counts). Confirm that is right.
- [ ] How long to keep the request log.
- [ ] Retention periods: chat transcripts (30 days by default; the answers taken from them and the consent record stay
      with the lead), ad click ids (90 days), and everything the app keeps with no end date today.
- [ ] How long to keep the firm owner's **IP address and browser (user agent)** stored with each terms acceptance
      (`terms_acceptances`, contract evidence, cannot be edited). For example the life of the agreement plus the
      limitation period. This is the firm's data, not the claimant's.
