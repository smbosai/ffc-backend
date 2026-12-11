# Google Ads offline conversions

`/reports/conversions` (admin) makes a CSV for Google Ads: Google Click ID, Conversion Name, Conversion Time (US Eastern,
with offset), Conversion Value, Conversion Currency.

| Conversion | When |
|---|---|
| FFC Qualified Lead | the lead is first marked Qualified (or first sent to a firm) |
| FFC Firm Accepted | a firm first acknowledges it |
| FFC Signed Case | the firm reports it signed, or staff mark it Signed |

"Accepted" is the firm acknowledging (portal, or confirmed by phone or email) on a referral not taken back.
"Signed" is only sent while the case is still signed. **Once uploaded, nothing is retracted**: if a signing is later
voided or its fee disputed, adjust or remove that conversion by hand in Google Ads.

Left out: anything dated before the ad click on file ("skipped: before click"), and anyone who asked for deletion.
One opted-out, deleted or unconsented request rules out all of that person's requests.

**Delete the downloaded CSV once it is uploaded.**

Included: one case per person, with a recorded consent, a click id under 90 days old, not possible spam, not "do not
contact". Values are empty unless set on the page; the lead fee is NOT used.

## Before the first upload
- [COUNSEL] Confirm the privacy policy and consent cover sending ad click ids and these events to Google.
- In Google Ads, create three offline conversion actions with exactly these names.
- Google calls file import "legacy" and recommends Data Manager: check its current template. Google's help pages give no
  file columns for GBRAID/WBRAID, so that second file is unconfirmed.

## Not built yet
- Automatic upload through Google's API, once Carlos gives Google Ads access. It should reuse `conversions()` and the
  `conversion.exported` audit mark in `src/lib/reports/conversions.ts`.
- With a database, money shown in the reports waits for the ledger slice; conversion values come only from the settings.
