# Requirements Document

## Introduction

Today a Caregiver adds a Senior, then must separately click "Get protection number" on the dashboard (and supply an optional area code) before SignalWire buys a number. This feature removes that manual step. When a Caregiver adds a Senior and a paid seat is assigned, the System automatically purchases a SignalWire number, points its inbound handler at the Mabel SWML endpoint, stores it as the Senior's Protection_Number, and shows it on the Caregiver dashboard. The existing manual action stays as the retry path when automatic provisioning fails.

This builds on existing code: `provisionProtectionNumber` (`src/app/actions/provisioning.ts`), `purchaseNumber` and `configureInboundHandler` (`src/lib/signalwire.ts`), `addSenior` (`src/app/(dashboard)/caregiver/actions.ts`), and `ProtectionNumberControls`. SignalWire facts follow the `signalwire-call-flow` steering file: numbers that return SWML use the `relay_script` handler and require a non-empty `name`.

## Glossary

- **System**: The Mabel Next.js application, including its server actions and database.
- **Caregiver**: A user with an active Care_Link to a Senior who manages that Senior's protection.
- **Senior**: The person whose incoming calls are screened.
- **Personal_Number**: The Senior's real phone number, stored in E.164 form, to which screened calls are forwarded.
- **Protection_Number**: The SignalWire phone number that the Senior's phone forwards calls to, stored in a `ProtectionNumber` record.
- **Provisioning_Service**: The System component that purchases, configures and records a Protection_Number (`provisionProtectionNumber`).
- **SignalWire**: The telephony provider that sells numbers and delivers inbound call webhooks.
- **Inbound_Handler**: The SignalWire number configuration (`call_handler: relay_script`, `call_relay_script_url`) that sends inbound calls to the Mabel SWML endpoint.
- **Provisioning_State**: One of the `PROVISIONING_STATES` values stored on a ProtectionNumber: `none` (no record), `provisioning`, `active`, `failed`.
- **Dashboard**: The Caregiver dashboard at `/caregiver`.
- **Paid_Seat**: A prepaid seat assigned to a Senior through `assignSeatToSenior`.
- **Masked_Number**: A phone number displayed as its last 4 digits only.

## Requirements

### Requirement 1: Automatic provisioning after a Senior is added

**User Story:** As a Caregiver, I want a protection number to be created as soon as I add a senior, so that I do not have to take a separate setup step.

#### Acceptance Criteria

1. WHEN a Caregiver adds a Senior and a Paid_Seat is assigned to that Senior, THE Provisioning_Service SHALL start provisioning a Protection_Number for that Senior without any further Caregiver action.
2. WHEN provisioning starts, THE Provisioning_Service SHALL set the Senior's Provisioning_State to `provisioning` before calling SignalWire.
3. WHEN the Caregiver adds a Senior, THE System SHALL return the add-senior result to the Caregiver without waiting for the SignalWire purchase to finish.
4. IF the Senior's Personal_Number is not a valid E.164 number, THEN THE Provisioning_Service SHALL skip the SignalWire purchase and leave the Provisioning_State unchanged.
5. IF the Senior already has a Protection_Number in the `active` state, THEN THE Provisioning_Service SHALL skip the SignalWire purchase and keep the existing number.
6. WHEN the Caregiver supplies no area code, THE Provisioning_Service SHALL purchase a number in the configured default area code.

### Requirement 2: Purchase and activate the number in SignalWire

**User Story:** As a Caregiver, I want the new number to be live in SignalWire, so that forwarded calls reach Mabel.

#### Acceptance Criteria

1. WHEN the Provisioning_Service provisions a Protection_Number, THE Provisioning_Service SHALL purchase one local number from SignalWire through `POST /api/relay/rest/phone_numbers`.
2. WHEN the purchase succeeds, THE Provisioning_Service SHALL update the purchased number through `PUT /api/relay/rest/phone_numbers/{id}` with a non-empty `name`, `call_handler` set to `relay_script`, and `call_relay_script_url` set to the Inbound_Handler URL.
3. WHEN the Inbound_Handler update succeeds, THE Provisioning_Service SHALL store the E.164 number, the SignalWire resource id and the Personal_Number on the ProtectionNumber record and set the Provisioning_State to `active`.
4. WHEN the Provisioning_State becomes `active`, THE System SHALL make the new number visible on the Dashboard on the next Dashboard load.
5. IF SignalWire has no purchasable number in the requested area code, THEN THE Provisioning_Service SHALL try the configured fallback search without an area code restriction once before reporting failure.
6. IF the purchase succeeds and the Inbound_Handler update fails, THEN THE Provisioning_Service SHALL release the purchased number through SignalWire so that no unconfigured number remains billed to the project.
7. THE Provisioning_Service SHALL NOT write the Inbound_Handler URL, the webhook token or the SignalWire credentials to logs.

### Requirement 3: Failure handling and retry

**User Story:** As a Caregiver, I want to know when automatic setup fails and be able to retry, so that a provider error does not leave my senior unprotected without my knowing.

#### Acceptance Criteria

1. IF SignalWire returns an error during purchase or configuration, THEN THE Provisioning_Service SHALL set the Provisioning_State to `failed` and store no Personal_Number on the failed record.
2. IF automatic provisioning fails, THEN THE Dashboard SHALL show the Senior's Provisioning_State as `failed` with the message "We could not get a protection number. Please try again."
3. WHILE the Provisioning_State is `failed`, THE Dashboard SHALL show a "Try again" button that runs the Provisioning_Service for that Senior.
4. WHILE the Provisioning_State is `provisioning`, THE Dashboard SHALL show a "Provisioning…" state and disable the manual provisioning button.
5. IF the Provisioning_State has remained `provisioning` for more than 5 minutes, THEN THE System SHALL treat the state as `failed` so that the Caregiver can retry.
6. WHEN the Caregiver activates "Try again", THE Provisioning_Service SHALL NOT purchase a second number for a Senior whose Provisioning_State is `provisioning` and started less than 5 minutes ago.
7. IF a Senior has a failed ProtectionNumber record and a caller triggers provisioning twice concurrently, THEN THE Provisioning_Service SHALL purchase at most one number.

### Requirement 4: Caregiver sees the Senior's new number

**User Story:** As a Caregiver, I want to see the senior's new protection number on the dashboard, so that I can set up call forwarding on the senior's phone.

#### Acceptance Criteria

1. WHILE the Provisioning_State is `active`, THE Dashboard SHALL display the Senior's Protection_Number as a Masked_Number.
2. WHILE the Provisioning_State is `active`, THE Dashboard SHALL provide a "Show full number" control that reveals the full Protection_Number in E.164 or national format.
3. WHILE the Provisioning_State is `active`, THE Dashboard SHALL provide a "Copy" control that copies the full Protection_Number to the clipboard.
4. WHILE the Provisioning_State is `active`, THE Dashboard SHALL display instructions to turn on call forwarding on the Senior's phone to the Protection_Number.
5. WHILE the Provisioning_State is `provisioning`, THE Dashboard SHALL show a status message stating that the number is being set up and SHALL NOT display a number.
6. WHEN a Caregiver other than the linked Caregivers requests a Senior's Protection_Number, THE System SHALL reject the request as unauthorized.
7. THE Dashboard SHALL display each Protection_Number only for Seniors linked to the signed-in Caregiver.

### Requirement 5: Dashboard reflects the provisioning result without a manual refresh

**User Story:** As a Caregiver, I want the page to update when the number is ready, so that I do not have to reload it.

#### Acceptance Criteria

1. WHILE the Provisioning_State is `provisioning`, THE Dashboard SHALL re-fetch the Senior's Provisioning_State every 3 seconds.
2. WHEN the re-fetched Provisioning_State is `active` or `failed`, THE Dashboard SHALL stop re-fetching and show the new state.
3. WHEN the Caregiver leaves the Senior's dashboard view, THE Dashboard SHALL stop re-fetching.

### Requirement 6: Spend and abuse limits

**User Story:** As the service operator, I want automatic purchases to be bounded, so that bugs or repeated actions cannot buy many numbers.

#### Acceptance Criteria

1. THE Provisioning_Service SHALL purchase at most one SignalWire number per Senior per provisioning attempt.
2. IF a Senior has no Paid_Seat and no active subscription, THEN THE Provisioning_Service SHALL reject provisioning for that Senior without calling SignalWire.
3. WHEN the Caregiver releases a Protection_Number, THE System SHALL NOT start automatic provisioning again until the Caregiver activates "Get protection number".
4. IF the SignalWire space is in trial mode and the purchase is rejected, THEN THE Provisioning_Service SHALL set the Provisioning_State to `failed` and the Dashboard SHALL show the provider's rejection reason.

### Requirement 7: Verification of provisioning logic

**User Story:** As a developer, I want the provisioning rules covered by tests, so that regressions do not buy or lose numbers silently.

#### Acceptance Criteria

1. THE System SHALL include tests that mock the SignalWire client and cover success, purchase failure, configuration failure with release, existing active number, invalid Personal_Number and concurrent calls.
2. FOR ALL Seniors in any starting Provisioning_State, running the Provisioning_Service twice in succession SHALL leave one ProtectionNumber record and at most one purchased number (idempotence property).
3. THE System SHALL treat a real inbound test call to a newly provisioned number as the only proof that the Inbound_Handler works, as stated in the signalwire-call-flow steering file.
