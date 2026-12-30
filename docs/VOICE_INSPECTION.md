# Voice Inspection (rapid field mode)

The third tab on New Inspection, beside Quick and Detailed. Record, stop, then choose **ALL CLEAR** or
**PROBLEM FOUND**. The choice submits.

## What is saved

An ordinary inspection with `inspectionMode: "voice"`: officer, check post, reference number, server audit
entry, the vehicle number, the chosen outcome, and `voice` (recognised words, the officer's correction if
any, language, recognition source, seconds recorded). The words are the remarks.

- ALL CLEAR saves `result: cleared`.
- PROBLEM FOUND saves `result: suspected` and one incident in category `other` for supervisor review. The
  category is not guessed from speech, so revenue officers (who handle `other`) see these and excise
  officers do not.
- Nothing unspoken counts as checked: no documents, cash is `not_checked`, no driver, and the vehicle type
  is `Other` unless the words name exactly one.
- Audio is never stored.

The vehicle number is read from the words only when exactly one plate fits
(`src/lib/voiceExtract.ts`). Otherwise the field is empty and the officer types it.

## Speech recognition and privacy

The browser's own Web Speech API is used; no dependency and no paid service.

| Browser | Recognition |
| --- | --- |
| Chrome (desktop, Android), Edge | Yes. Audio is normally sent to the browser maker's speech service and needs a network. |
| Safari | Offers the API; not tested here. |
| Firefox | No. The officer types the transcript. |

On-device recognition is used when the browser reports it for the language. Otherwise audio goes to the
external service, which is allowed only where `ECP_ENVIRONMENT=sample`, after the officer confirms (once per
browser tab) that only made-up data will be spoken. **In any other environment voice capture is off** until
on-device recognition is available or the use of an external provider is authorised. Real operational use
needs that decision.

One language per recording: `en-IN`, `kn-IN` or `hi-IN`. Mixed speech depends on the recogniser.

## Failures

The words are kept in the browser's storage for that officer until the server confirms. A retry reuses the
same key, so a lost reply cannot create a second record. There is no offline sending on the hosted site.

## Not included

Journey (route) recording, photo or video evidence, and the repeat-vehicle acknowledgement. Use Detailed
Inspection for those; "Continue in Detailed Inspection" carries the number and words across.

## Tests

`tests/unit/voiceExtract.test.ts` (registration numbers) and `server/tests/voice.mjs` (screens and server
rules). The screen test replaces the recogniser with a stand-in, so **recognition accuracy, traffic noise and
accents are not tested by it** and need a trial on real phones.
