# CallRail intake

`POST /api/v1/webhooks/callrail` takes CallRail's **post-call** webhook.

Checked against https://apidocs.callrail.com/ (Webhooks): `Signature-256` = Base64 HMAC-SHA256 of the raw body with the
company's signing key; the body has a `timestamp`. CallRail gives no freshness window (we allow 24 h), **never resends**,
and may switch a webhook off after repeated failures. Their published test value was not run: send a test call first.

Kept per call: time, channel, our tracking number, campaign, answered, length, a keyed hash of the caller's number and
its last four digits. Not read at all: name, full number, recording, transcript, keywords, click id.

Channel: the tracking-number table on `/calls` first, else the payload's source fields, else "other".
A call matches a lead with the same number created within 30 days either side. It is that person's first touch if it
came before their website request, or if they never made one. Deletion on request removes the hash and last four.

## To switch on (waits on Carlos's CallRail admin)
1. Set `FFC_CALLRAIL_SIGNING_KEY`; add the webhook URL under "post call" in CallRail.
2. Enter the tracking numbers on `/calls`.
3. **Database mode refuses calls until they have tables.** Do not point CallRail at a database deployment before that:
   calls refused are lost.

## Open
- How long to keep call rows (none are purged yet).
- Calls' click ids are not stored, so calls are not in the offline-conversion file.
