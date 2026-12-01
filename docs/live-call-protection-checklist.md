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
