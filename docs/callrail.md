# CallRail intake

`POST /api/v1/webhooks/callrail` takes CallRail's **post-call** webhook.

Checked against https://apidocs.callrail.com/ (Webhooks): `Signature-256` = Base64 HMAC-SHA256 of the raw body with the
company's signing key; the body has a `timestamp`. CallRail gives no freshness window (we allow 24 h), **never resends**,
and may switch a webhook off after repeated failures. Their published test value was not run: send a test call first.

Kept per call: time, channel, our tracking number, campaign, answered, length, a keyed hash of the caller's number and
its last four digits. Not read at all: name, full number, recording, transcript, keywords, click id.

Channel: the tracking-number table on `/calls` first, else the payload's source fields, else "other".
A call matches a lead with the same number created within 30 days either side. It is that person's first touch if it
came before their website request; for a person who never made one (staff or phone entry), if it came no later than a
day after they were entered. Deletion on request removes the hash and last four.

## To switch on (waits on Carlos's CallRail admin)
1. Set `FFC_CALLRAIL_SIGNING_KEY`; add the webhook URL under "post call" in CallRail.
2. Enter the tracking numbers on `/calls`.
3. **Database mode refuses calls until they have tables.** Do not point CallRail at a database deployment before that:
   calls refused are lost.

## Retention (security, [COUNSEL] to confirm; built with the database step's daily purge)
- Clear the number hash and last four 90 days after the call. Delete the row after 25 months.

## At hookup
- In CallRail's webhook settings leave out transcript, recording and caller name if possible.
- Send a real test call and see it appear on `/calls`: a mismatch in header, encoding or `timestamp` refuses every call.

## Open
- Calls' click ids are not stored, so calls are not in the offline-conversion file.
