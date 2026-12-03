import type { Metadata } from "next";
import Link from "next/link";
import {
  LegalDocument,
  LegalList,
  LegalMail,
  LegalP,
  LegalSection,
} from "@/components/legal/legal-document";
import {
  LEGAL_BILLING_RETENTION_YEARS,
  LEGAL_COMPANY_ADDRESS,
  LEGAL_COMPANY_NAME,
  LEGAL_DEFAULT_RETENTION_DAYS,
  LEGAL_PRIVACY_EMAIL,
  LEGAL_PRODUCT_NAME,
  LEGAL_REQUEST_RESPONSE_DAYS,
} from "@/lib/legal";

export const metadata: Metadata = {
  title: "Privacy Policy | Mabel by LetsHelp",
  description:
    "What personal data Mabel collects, why, who receives it, how long we keep it, and your rights under Virginia and other US privacy laws.",
};

const SECTIONS = [
  { id: "who-we-are", title: "Who we are" },
  { id: "what-we-collect", title: "What we collect" },
  { id: "call-screening", title: "How call screening handles data" },
  { id: "why-we-use-it", title: "Why we use it" },
  { id: "automated-decisions", title: "Automated analysis" },
  { id: "who-receives-it", title: "Who receives your data" },
  { id: "retention", title: "How long we keep data" },
  { id: "security", title: "Security" },
  { id: "your-rights", title: "Your rights" },
  { id: "state-notice", title: "Notice for Virginia, California and other states" },
  { id: "texts-and-calls", title: "Texts and calls to you" },
  { id: "cookies", title: "Cookies" },
  { id: "children", title: "Children" },
  { id: "changes", title: "Changes to this policy" },
  { id: "contact", title: "Contact and complaints" },
] as const;

const PrivacyPage = () => (
  <LegalDocument
    eyebrow="Privacy Policy"
    title="How Mabel handles personal data"
    intro={`${LEGAL_PRODUCT_NAME} screens phone calls for older adults and warns them about scams. To do that we handle phone numbers and the content of calls, so we explain below what we collect, why, and what you can do about it. This policy applies to caregivers, partner organizations, seniors, and people who call a senior's ${LEGAL_PRODUCT_NAME} number.`}
    sections={SECTIONS}
  >
    <LegalSection id="who-we-are" title="Who we are">
      <LegalP>
        {LEGAL_COMPANY_NAME} (&ldquo;we&rdquo;) runs {LEGAL_PRODUCT_NAME}. We decide why and how
        personal data in the service is used, which makes us the &ldquo;controller&rdquo; under
        the Virginia Consumer Data Protection Act and the &ldquo;business&rdquo; under similar
        laws in other states. We operate online from {LEGAL_COMPANY_ADDRESS}. Privacy contact:{" "}
        <LegalMail address={LEGAL_PRIVACY_EMAIL} />.
      </LegalP>
      <LegalP>
        {LEGAL_PRODUCT_NAME} is offered only to people in the United States. It is not meant for
        use from the European Economic Area, the United Kingdom or Switzerland.
      </LegalP>
    </LegalSection>

    <LegalSection id="what-we-collect" title="What we collect">
      <LegalP>
        <strong>Caregivers and partners</strong> (account holders). Name, email address, phone
        number, and a password stored only as a salted hash. We keep the phone numbers where we
        may reach you if a suspicious call is detected. Partners may add the seniors they enroll.
        When you sign in we store the IP address and browser details of the session. Payments are
        handled by Stripe. We keep Stripe customer and subscription identifiers and plan status.
        We never see or store your full card number.
      </LegalP>
      <LegalP>
        <strong>Seniors.</strong> Name or display name, username, the personal phone number calls
        are connected to, the {LEGAL_PRODUCT_NAME} protection number we assign, display
        preferences, the record of the senior&rsquo;s consent to call screening and its date, and
        the numbers on the senior&rsquo;s saved-contact and blocked lists, including any names the
        senior or caregiver typed in.
      </LegalP>
      <LegalP>
        <strong>People who call a senior.</strong> Their phone number and the time of the call. For
        screened calls we also store the screening outcome, any message the caller left, an
        AI-written summary of what was said, and any sentences flagged as warning signs with a risk
        score. If the number cannot be parsed we keep it as received.
      </LegalP>
      <LegalP>
        <strong>Verification and security data.</strong> The email and text-message verification
        steps create records of when a code was sent and whether it was confirmed. We do not store
        the codes. We also keep server logs for security and debugging. We strip phone numbers and
        secrets from them.
      </LegalP>
      <LegalP>
        <strong>Acceptance records.</strong> When you register, accept an updated version, or a
        caregiver creates a senior account for you, we store a record of which version of the
        Terms and this Privacy Policy was accepted, the date and time (UTC), and whether a
        caregiver accepted on the senior&rsquo;s behalf. Earlier records are kept when a new one
        is added.
      </LegalP>
      <LegalP>
        We also keep a short audit log of sensitive settings actions (accepting terms,
        withdrawing consent, downloading data, scheduling a cancellation and deleting an
        account). It holds your account id, the action, the time and the result, and no full phone
        numbers or secrets.
      </LegalP>
      <LegalP>
        We do not intentionally collect sensitive data such as health information. A call summary
        can still mention it, for example when a caller says they are a doctor&rsquo;s office. We
        use it only to produce the summary the caregiver sees.
      </LegalP>
    </LegalSection>

    <LegalSection id="call-screening" title="How call screening handles data">
      <LegalP>
        When someone dials a senior&rsquo;s {LEGAL_PRODUCT_NAME} number, our telephony provider
        connects the call. For calls from numbers the senior has not saved, an automated assistant
        answers first and asks who is calling and why. Once the call is put through, an automated
        listener hears both sides of the conversation in real time and turns it into text so it can
        spot scam tactics. When it does, it sends a spoken warning that only the senior hears. It
        can also place a call to the caregiver.
      </LegalP>
      <LegalP>
        We do not record or store call audio. The live text is used during the call. What we keep
        afterwards is limited to the call record, summary and flagged sentences described above.
        Our telephony provider processes the audio on our behalf under its own terms and security
        commitments.
      </LegalP>
      <LegalP>
        Some state laws require everyone on a call to know it is being analyzed. Seniors and
        caregivers agree to that in our Terms, and the answering assistant is automated. If you are
        a caller and do not want to be analyzed, hang up or ask the senior to call you back
        directly.
      </LegalP>
    </LegalSection>

    <LegalSection id="why-we-use-it" title="Why we use it">
      <LegalList>
        <li>
          <strong>To provide the service you asked for:</strong> create and secure accounts,
          assign protection numbers and connect calls to seniors, show call history, charge for plans, and send
          service messages.
        </li>
        <li>
          <strong>Call screening and analysis for the senior:</strong> the senior consents when
          call screening is switched on. Consent can be withdrawn at any time in the dashboard
          or by contacting us, after which calls to the public number are no longer connected to
          the senior. It does not affect past processing.
        </li>
        <li>
          <strong>Protecting seniors from fraud:</strong> handling the numbers and call content of
          people who call a senior, preventing abuse, and securing the service. We limit this by
          not storing audio, deleting records on a schedule, and showing caregivers masked
          numbers.
        </li>
        <li>
          <strong>Phone and email verification:</strong> to keep fake accounts out and make sure
          we can reach caregivers in an emergency.
        </li>
        <li>
          <strong>Legal duties:</strong> tax and accounting records, and responses to lawful
          requests.
        </li>
      </LegalList>
      <LegalP>
        We do not use personal data for advertising, and we do not build marketing profiles.
      </LegalP>
    </LegalSection>

    <LegalSection id="automated-decisions" title="Automated analysis">
      <LegalP>
        Artificial intelligence decides which sentences look like scam tactics, writes call
        summaries, and speaks warnings to the senior. These outputs can be wrong. The assistant
        that answers calls and the voice that whispers to the senior are AI systems, not people.
        No decision with legal or similarly significant effects on a person is made solely by
        automated means. A warning is advice. The senior decides what to do, and a caller can
        always reach the senior another way. If you want a person to review a call record that
        concerns you, contact us.
      </LegalP>
    </LegalSection>

    <LegalSection id="who-receives-it" title="Who receives your data">
      <LegalP>
        We share data only with the following, and only as needed:
      </LegalP>
      <LegalList>
        <li>
          <strong>Caregivers linked to a senior</strong> see that senior&rsquo;s call history,
          summaries, flags and lists. Partner organizations see the status of members they enroll.
        </li>
        <li>
          <strong>SignalWire</strong>: phone numbers, call connection, voice and AI processing of
          calls.
        </li>
        <li>
          <strong>Stripe</strong>: payments, subscriptions and tax. Stripe is also an independent
          controller for fraud prevention and its own legal duties.
        </li>
        <li>
          <strong>Resend</strong>: sends verification and service email.
        </li>
        <li>
          <strong>Prelude</strong>: sends text-message verification codes.
        </li>
        <li>
          <strong>Microsoft Azure</strong>: hosts the application and its database.
        </li>
        <li>
          <strong>Authorities and advisers</strong> when the law requires it, or to protect
          someone&rsquo;s safety, and a buyer if we merge or are acquired, who must honor this
          policy.
        </li>
      </LegalList>
      <LegalP>
        These companies act as our processors or service providers under contracts that limit
        their use of the data. We do not sell personal data, and we do not share it for targeted
        or cross-context behavioral advertising.
      </LegalP>
    </LegalSection>

    <LegalSection id="retention" title="How long we keep data">
      <LegalList>
        <li>
          <strong>Call records, summaries and flagged sentences:</strong> deleted automatically
          after {LEGAL_DEFAULT_RETENTION_DAYS} days. Per-call working data is removed with them.
        </li>
        <li>
          <strong>Account and profile data:</strong> while the account is open. After you ask us
          to close it, we delete or anonymize it within {LEGAL_REQUEST_RESPONSE_DAYS} days.
        </li>
        <li>
          <strong>Billing records:</strong> when an account is deleted, we keep only the Stripe
          customer and subscription identifiers, plan, amounts and dates, with no name, email
          address or phone number attached, for {LEGAL_BILLING_RETENTION_YEARS} years, which is
          what tax and accounting law requires. They are then deleted.
        </li>
        <li>
          <strong>Audit log and acceptance records:</strong> acceptance records are kept while the
          account is open and deleted with it. When an account is deleted, the audit log keeps
          only the deleted account id and the time.
        </li>
        <li>
          <strong>Sessions and verification logs:</strong> sessions expire on their own, and
          verification records are deleted with the account.
        </li>
      </LegalList>
    </LegalSection>

    <LegalSection id="security" title="Security">
      <LegalP>
        We encrypt data in transit, hash passwords, restrict access to production data to people
        who need it, authenticate webhooks from our providers, and mask phone numbers in caregiver
        views. No system is perfectly secure. If a breach affects you, we will tell you and any
        regulator within the time that state breach notification laws set.
      </LegalP>
    </LegalSection>

    <LegalSection id="your-rights" title="Your rights">
      <LegalP>
        Wherever you live in the United States, you can ask us to tell you what we hold about you,
        correct it, or delete it. If Virginia law or another state privacy law applies to you, you
        also have these rights, subject to the limits in the law:
      </LegalP>
      <LegalList>
        <li>Confirm whether we process your data and access a copy, in a portable format.</li>
        <li>Correct inaccurate data, and delete data you gave us or that we hold about you.</li>
        <li>Opt out of targeted advertising, sale, and profiling that has legal or similarly significant effects. We do none of these.</li>
        <li>Withdraw consent at any time.</li>
        <li>Ask for human review of an automated result.</li>
        <li>Appeal a refusal of your request.</li>
        <li>Not be treated worse for using these rights.</li>
      </LegalList>
      <LegalP>
        Once you are signed in, the Settings page (<Link href="/settings" className="text-navy underline underline-offset-4">/settings</Link>)
        lets you do three of these yourself. You can download your data as a JSON file, withdraw
        a senior&rsquo;s consent to call screening, and delete your account. Deleting an account
        is permanent and asks you to type DELETE and re-enter your password. Settings also shows
        which version of these documents you accepted.
      </LegalP>
      <LegalP>
        For anything else, such as correction, human review or an appeal, email{" "}
        <LegalMail address={LEGAL_PRIVACY_EMAIL} />. We will confirm your
        identity, which may mean matching details you give us to your account or to the phone
        number involved. Callers can ask about their own number. We answer within{" "}
        {LEGAL_REQUEST_RESPONSE_DAYS} days, and tell you if the law lets us extend that for a
        complex request. You may use an authorized agent. We charge nothing unless a request is
        clearly unfounded or excessive. A caregiver cannot override a senior&rsquo;s rights over
        the senior&rsquo;s own data unless the law allows it.
      </LegalP>
      <LegalP>
        If we refuse a request, you may appeal by replying to our answer with the word
        &ldquo;appeal&rdquo;. We respond to appeals within 60 days and explain the decision. If you
        are not satisfied, you may contact the Virginia Attorney General or your own state
        attorney general.
      </LegalP>
    </LegalSection>

    <LegalSection id="state-notice" title="Notice for Virginia, California and other states">
      <LegalP>
        In the last 12 months we collected these categories of personal information: identifiers
        (name, email, phone number, IP address, account identifiers); customer records and
        commercial information (plan and payment status); internet and device information
        (session data); the contents of communications that are transmitted through the service
        (call content analyzed live, and the summaries we keep); and inferences (scam risk
        scores). Sources are you, the senior, caregivers, and callers.
      </LegalP>
      <LegalP>
        We collect these to run and secure the service, as described in the sections on what we
        collect and why we use it. We disclose them to the service providers listed under who
        receives your data, for those purposes. We do not sell or share personal information as
        those terms are defined in the California Consumer Privacy Act, and we have no actual
        knowledge of selling or sharing the data of anyone under 16. Account passwords and the
        contents of calls are sensitive personal information. We use them only to provide the
        service you request, so no &ldquo;limit the use of my sensitive information&rdquo; choice
        applies. Because we do not sell or share data, we have no opt-out link, but we will honor
        an opt-out preference signal such as Global Privacy Control if you send one. California
        residents may also ask which categories of data we disclosed for direct marketing. We
        make no such disclosures.
      </LegalP>
      <LegalP>
        If you live in Colorado, Connecticut, Texas, Oregon or another state with a comprehensive
        privacy law, the rights above apply to you. We do not use personal data for targeted
        advertising, sale, or profiling that has legal or similarly significant effects.
      </LegalP>
    </LegalSection>

    <LegalSection id="texts-and-calls" title="Texts and calls to you">
      <LegalP>
        We text a one-time verification code to the number you give us when you register or ask for
        a new code. Message and data rates from your carrier may apply. We do not send marketing
        texts. If a suspicious call is detected, we may call the caregiver numbers you saved. You
        can remove or change a number in your dashboard.
      </LegalP>
    </LegalSection>

    <LegalSection id="cookies" title="Cookies">
      <LegalP>
        We use only strictly necessary cookies: a session cookie that keeps you signed in, and a
        small cookie that remembers your role so we can send you to the right dashboard. We use no
        advertising or analytics cookies, and the fonts are served from our own domain. Stripe
        sets its own cookies on its hosted checkout pages.
      </LegalP>
    </LegalSection>

    <LegalSection id="children" title="Children">
      <LegalP>
        {LEGAL_PRODUCT_NAME} is for adults. Account holders must be at least 18. We do not
        knowingly collect data from anyone under 16. If you believe we have, contact us and we
        will delete it.
      </LegalP>
    </LegalSection>

    <LegalSection id="changes" title="Changes to this policy">
      <LegalP>
        If we change this policy in a way that matters, we will email account holders and update
        the date at the top at least 30 days before it takes effect, unless the change is required
        sooner by law.
      </LegalP>
    </LegalSection>

    <LegalSection id="contact" title="Contact and complaints">
      <LegalP>
        Write to <LegalMail address={LEGAL_PRIVACY_EMAIL} />. You may also contact your state
        attorney general: in Virginia, the Office of the Attorney General, and in California, the
        California Privacy Protection Agency. We would like the chance to fix the problem first.
      </LegalP>
    </LegalSection>
  </LegalDocument>
);

export default PrivacyPage;
