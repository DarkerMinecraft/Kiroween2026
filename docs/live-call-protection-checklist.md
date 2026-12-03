# Live call protection: live-test checklist

Results from real-phone runs of the live call protection spec. Format follows `docs/day-1-call-spike.md`.

## 6.3 Screener-to-conference handoff

| # | Result | Notes |
|---|---|---|
| 1 | ✅ Pass | The Unknown_Caller (`SPIKE_CALLER_PHONE`) dialed the Protection_Number and the screener greeted them |
| 2 | ✅ Pass | The caller gave a name and purpose, the screener called `connect_call`, and SignalWire accepted the transfer SWML (call not dropped) |
| 3 | ✅ Pass | Hold audio played and the Senior's phone rang |
| 4 | ✅ Pass | The Senior answered and joined the conference. Both sides heard each other |
| 5 | ✅ Pass | The attached Listener did not disturb the call. The call ended cleanly |
| 6 | ⏭ Skipped / open | Saved_Contact and Blocked_Number sanity check not run. `SPIKE_SAVED_PHONE` and `SPIKE_BLOCKED_PHONE` are placeholders for now. Re-run once real numbers are set |

Rows 1-5 re-confirmed PASS on the latest live call.

### Whisper path (latest live call)

| # | Result | Notes |
|---|---|---|
| W1 | ✅ Pass | Warnings play to the Senior about 1s after the Caller's line |
| W2 | ✅ Pass | `reply_to_senior` replies work |
| W3 | ✅ Pass | The `Alert_Call` fires |
| W4 | ✅ Pass | The report arrives and links `callRecordId` |
| W5 | ✅ Pass | `FlaggedEvents` are stored |

### Known trade-offs

- With `customer_role` set to `remote-caller`, a Senior request to the Operator (for example, asking it to get a family member) waits until the Caller speaks again.
- Whisper audio can bleed into the Caller's mic when the phones are physically close. The Listener prompt now tells it to ignore echoes of the Operator's own whispers.

### Notes

- Earlier attempts failed on the signature URL (401). Fixed: the signature is computed over `APP_BASE_URL` + path + query + body, not `request.url`.
- Earlier attempts also failed on the SWAIG `call_id` location (400). Fixed: `call_id` is top-level in the webhook body, not `channel_data.call_id`.
- Observed on the live call: the Listener called `warn_senior` 3 times with good arguments. The first call came while the Caller was still on hold, before the Senior answered.
- `/sidecar`, `/dial-status` and `/conference-status` returned 404. Expected, since they were not built yet at that time.
- Real dial-status body: `event_type` is `calling.call.state`, and `params.call_state` is `ringing`, `answered` or `ended`.
- Real conference-status body: `event_type` is `calling.conference`, and `params.status` is `participant-join`, `participant-leave` or `conference-end`.

## 7.1 Protection_Number direct dial (real calls)

Status: not run yet. Fill in each row after a real-phone run. Use test numbers kept outside the repo (shown here only as fake placeholders like `+15550100001`). Never paste real numbers, tokens or the webhook URL.

Setup: Senior's Protection_Number is `active`, a Personal_Number is saved, and the Senior's phone is not forwarding to the Protection_Number. Callers dial the Protection_Number directly.

### Caller ID on the Senior's phone

| # | Result | Notes |
|---|---|---|
| D1 | ⏳ Not run | Saved_Contact dials the Protection_Number. The Senior's phone rings with no screener. **Record the caller ID shown on the Senior's phone with `SAVED_CONTACT_CALLER_ID_MODE` at the default (`protection_number`)**: Protection_Number / Saved_Contact number / other: ____ |
| D2 | ⏳ Not run | Repeat D1 with `SAVED_CONTACT_CALLER_ID_MODE=caller`. **Record the caller ID shown**: ____. Carrier may replace an unowned `from` number, so note whether it showed the Saved_Contact |
| D3 | ⏳ Not run | Decision: set `SAVED_CONTACT_CALLER_ID_MODE` in `src/lib/swml.ts` to the mode that shows the most useful caller ID (fixes the choice, Requirement 2.5). Chosen mode: ____ |
| D4 | ⏳ Not run | Unknown_Caller is screened (greeting, name, purpose) and then bridged. **Record the caller ID shown on the Senior_Leg**: ____ |

### Bridge outcomes

| # | Result | Notes |
|---|---|---|
| B1 | ⏳ Not run | Senior does not answer a Saved_Contact call. After 30 s the Caller hears "The person you are calling is not available right now. Please try again later." and the call hangs up. Dashboard shows a `senior_no_answer` record |
| B2 | ⏳ Not run | Senior does not answer an Unknown_Caller call. The Caller is told the person is not available and the call ends. The `senior_no_answer` record keeps the Caller's message. Dashboard shows it |
| B3 | ⏳ Not run | Senior line busy (on another call). Caller hears the not-available notice. Proves the `result.failed` transfer fires and the `/api/telephony/unreachable` fetch updates the record to `senior_no_answer` |
| B4 | ⏳ Not run | Senior declines the call. Same expectations as B3 |
| B5 | ⏳ Not run | Confirm `connect.result` keys behave as designed: `failed` runs the unreachable transfer (B3, B4), and `default` hangs up after a normal answered call ends, with no unreachable notice and no `senior_no_answer` record |

### Routing edge cases

| # | Result | Notes |
|---|---|---|
| E1 | ⏳ Not run | Missing Personal_Number: clear it, then call. Caller hears the not-available notice, no screener starts, nothing is dialed. A `senior_no_answer` record exists. Dashboard shows the missing-number warning. Save a number and call again to confirm it applies without reprovisioning |
| E2 | ⏳ Not run | Call from the Personal_Number itself (Loop_Call). Caller hears the loop notice and the call hangs up. Nothing is dialed. A `blocked` record exists |
| E3 | ⏳ Not run | Senior's phone still forwards to the Protection_Number. Call the Protection_Number and note what happens: loop ended by the carrier, busy tone, or other: ____. Confirm the Dashboard guidance tells the Caregiver to turn forwarding off |

### Notes

- Record results as ✅ Pass, ❌ Fail or ⏭ Skipped, with the observed text where a blank is shown.
- If D1 and D2 differ from the design's default, update `SAVED_CONTACT_CALLER_ID_MODE` and the design note before closing the spec.
