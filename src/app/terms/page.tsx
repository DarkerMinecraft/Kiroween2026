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
  LEGAL_COMPANY_ADDRESS,
  LEGAL_COMPANY_NAME,
  LEGAL_GOVERNING_LAW,
  LEGAL_PRODUCT_NAME,
  LEGAL_SUPPORT_EMAIL,
  LEGAL_VENUE,
} from "@/lib/legal";

export const metadata: Metadata = {
  title: "Terms of Service | Mabel by LetsHelp",
  description:
    "The terms that apply when you use Mabel, including plans, call screening consent, cancellation and your rights as a consumer.",
};

const SECTIONS = [
  { id: "agreement", title: "Agreement and who can use Mabel" },
  { id: "service", title: "What Mabel does and does not do" },
  { id: "accounts", title: "Accounts" },
  { id: "consent", title: "Consent for call screening" },
  { id: "plans", title: "Plans, billing and cancellation" },
  { id: "acceptable-use", title: "Acceptable use" },
  { id: "data", title: "Your data" },
  { id: "third-parties", title: "Third-party services" },
  { id: "suspension", title: "Suspension and ending your account" },
  { id: "disclaimers", title: "Disclaimers" },
  { id: "liability", title: "Limit on liability" },
  { id: "indemnity", title: "Your responsibility for misuse" },
  { id: "changes", title: "Changes to the service or terms" },
  { id: "law", title: "Governing law and disputes" },
  { id: "general", title: "General" },
  { id: "contact", title: "Contact" },
] as const;

const TermsPage = () => (
  <LegalDocument
    eyebrow="Terms of Service"
    title="The rules for using Mabel"
    intro={`These terms are an agreement between you and ${LEGAL_COMPANY_NAME} about ${LEGAL_PRODUCT_NAME}, our call screening service. Please read them with our Privacy Policy. Nothing here limits rights that the law gives you as a consumer and that cannot be waived.`}
    sections={SECTIONS}
  >
    <LegalSection id="agreement" title="Agreement and who can use Mabel">
      <LegalP>
        By creating an account, adding a senior, or using {LEGAL_PRODUCT_NAME}, you accept these
        terms. If you do not accept them, do not use the service. You must be at least 18 and able
        to form a binding contract. If you use {LEGAL_PRODUCT_NAME} for an organization, you
        confirm that you may bind it, and &ldquo;you&rdquo; includes the organization.
      </LegalP>
      <LegalP>
        {LEGAL_PRODUCT_NAME} is offered only to people in the United States. Do not use it from
        the European Economic Area, the United Kingdom or Switzerland.
      </LegalP>
      <LegalP>
        Our <Link href="/privacy" className="text-navy underline underline-offset-4">Privacy Policy</Link>{" "}
        explains how we handle personal data.
      </LegalP>
    </LegalSection>

    <LegalSection id="service" title="What Mabel does and does not do">
      <LegalP>
        {LEGAL_PRODUCT_NAME} gives a senior a protection phone number. A call to it is screened.
        Calls from saved contacts ring through. During calls, an automated listener analyzes the
        conversation and can whisper a warning that only the senior hears, take a message, or alert
        a caregiver. Caregivers see call history and can manage numbers and settings.
      </LegalP>
      <LegalP>You should know the limits:</LegalP>
      <LegalList>
        <li>
          Warnings, summaries and risk scores come from artificial intelligence. They can be wrong
          or late. They are not legal, financial or security advice, and {LEGAL_PRODUCT_NAME} does
          not guarantee that it will catch a scam or that a call it lets through is safe.
        </li>
        <li>
          {LEGAL_PRODUCT_NAME} is not an emergency service. In an emergency, call 911 (or 112 or
          your local emergency number). Do not rely on us to place or relay an emergency call.
        </li>
        <li>
          The service depends on phone carriers, internet connections and our providers. Call
          forwarding must be set up with the senior&rsquo;s carrier, and we cannot control it.
          Outages and delays can happen.
        </li>
        <li>
          The assistant that answers and the voice that whispers are AI systems, not people.
        </li>
      </LegalList>
    </LegalSection>

    <LegalSection id="accounts" title="Accounts">
      <LegalP>
        Give accurate information and keep it up to date. We verify your email address and phone
        number. Keep your password private. You are responsible for what happens under your
        account, and you must tell us promptly if you think it has been used without your
        permission. A caregiver or partner may create accounts for seniors and must give each
        senior their sign-in details.
      </LegalP>
    </LegalSection>

    <LegalSection id="consent" title="Consent for call screening">
      <LegalP>
        {LEGAL_PRODUCT_NAME} listens to calls to the protection number. Laws on call monitoring,
        recording and AI differ by place, and in some places every person on a call must be told.
        By using the service you agree to the following:
      </LegalP>
      <LegalList>
        <li>
          The senior has agreed to forwarding and screening, or you hold a valid legal authority to
          agree for them (for example a power of attorney). Mabel records this agreement in the
          dashboard and forwarding stays off until it exists.
        </li>
        <li>
          The senior, or you on their behalf, can withdraw that agreement at any time in the
          dashboard or by contacting us. Forwarding then stops.
        </li>
        <li>
          Partners confirm that they have collected each member&rsquo;s agreement before enrolling
          them.
        </li>
        <li>
          You will not ask us to use {LEGAL_PRODUCT_NAME} where the law forbids analysis of a call,
          and you will give any notice that the law requires of you to the people who call.
        </li>
        <li>
          We do not record audio. We store only the call record, summary and flagged sentences, as
          the Privacy Policy describes.
        </li>
      </LegalList>
    </LegalSection>

    <LegalSection id="plans" title="Plans, billing and cancellation">
      <LegalP>
        Paid plans are priced per senior (family plan) or per enrolled member (partner plan). The
        price, currency, billing period and any taxes are shown before you pay. Stripe processes
        payment.
      </LegalP>
      <LegalList>
        <li>
          <strong>Automatic renewal.</strong> Plans renew each month at the price shown at checkout
          until you cancel, and we charge the payment method you gave us. By paying you authorize
          these recurring charges.
        </li>
        <li>
          <strong>Cancel any time</strong> from the Settings page or the dashboard, or by emailing{" "}
          <LegalMail address={LEGAL_SUPPORT_EMAIL} />. Cancellation takes effect at the end of
          the billing period you already paid for. We show you that date before you confirm.
          Protection continues until then, and no further charges are made after it. You can
          keep the subscription again in Settings any time before that date.
        </li>
        <li>
          <strong>Price changes.</strong> We will email you at least 30 days before a price change
          for an existing plan takes effect. You may cancel before then.
        </li>
        <li>
          <strong>Refunds.</strong> Except where the law gives you a right to a refund, payments for a period already started are not refundable, so cancelling does
          not refund the remaining days of the current period. If we charged you in
          error, we will refund it.
        </li>
        <li>
          <strong>Failed payments.</strong> If a payment fails, we will tell you and may pause
          protection for that senior until it is resolved.
        </li>
      </LegalList>
    </LegalSection>

    <LegalSection id="acceptable-use" title="Acceptable use">
      <LegalP>You agree not to:</LegalP>
      <LegalList>
        <li>use {LEGAL_PRODUCT_NAME} to harass, stalk, threaten or deceive anyone, or to monitor a person who has not agreed;</li>
        <li>add a person to the service without their agreement or legal authority;</li>
        <li>break any law, including call monitoring, telemarketing and anti-fraud laws;</li>
        <li>probe, attack, overload or reverse engineer the service, or bypass its security or limits;</li>
        <li>send spam, malware or unlawful content, or use the service to attempt fraud;</li>
        <li>resell the service or use it to build a competing one, except as a partner under a plan we agree to.</li>
      </LegalList>
    </LegalSection>

    <LegalSection id="data" title="Your data">
      <LegalP>
        You keep ownership of your data. You give us a limited license to host, process and display
        it only to provide and secure the service, as the Privacy Policy describes. We own the
        service, its software and its brand. We may use aggregated data that does not identify
        anyone to improve it. If you send feedback, we may use it without owing you anything.
      </LegalP>
    </LegalSection>

    <LegalSection id="third-parties" title="Third-party services">
      <LegalP>
        The service relies on SignalWire (telephony and call analysis), Stripe (payments), Resend
        (email), Prelude (text verification) and Microsoft Azure (hosting). Their terms apply to
        the parts of the service they provide. We are responsible to you for the service as a
        whole.
      </LegalP>
    </LegalSection>

    <LegalSection id="suspension" title="Suspension and ending your account">
      <LegalP>
        You can stop using {LEGAL_PRODUCT_NAME} at any time and delete your account yourself in
        Settings, or ask us to. Deleting an account cancels its subscriptions right away and
        gives no refund for the rest of the period. We
        may suspend or end access if you break these terms, if we must by law, if your use risks
        harm to others or to the service, or if we stop offering the service. Where reasonable we
        will warn you first and, if we end the service without cause, refund what you paid for
        time you will not receive. Sections that by their nature should survive will.
      </LegalP>
    </LegalSection>

    <LegalSection id="disclaimers" title="Disclaimers">
      <LegalP>
        To the extent the law allows, the service is provided &ldquo;as is&rdquo; and &ldquo;as
        available&rdquo;, and we do not promise that it will be uninterrupted, error-free, or that
        it will prevent every scam or loss. If you are a consumer, your statutory rights, including
        including any warranties that state law does not allow to be disclaimed, are not affected.
      </LegalP>
    </LegalSection>

    <LegalSection id="liability" title="Limit on liability">
      <LegalP>
        To the extent the law allows, we are not liable for indirect or consequential losses, lost
        profits, or losses caused by scams that the service did not detect. Our total liability
        for all claims in any 12-month period is limited to the amount you paid us in that period.
      </LegalP>
      <LegalP>
        Nothing in these terms limits liability that cannot be limited by law, including for
        death or personal injury caused by negligence, fraud or fraudulent misrepresentation,
        gross negligence or intentional misconduct, or for a consumer&rsquo;s mandatory statutory
        rights.
      </LegalP>
    </LegalSection>

    <LegalSection id="indemnity" title="Your responsibility for misuse">
      <LegalP>
        If you are a business or organization, you will cover losses and reasonable legal costs we
        incur from a third-party claim caused by your breach of these terms, including enrolling
        someone without the consent in section 4. This section does not apply to consumers.
      </LegalP>
    </LegalSection>

    <LegalSection id="changes" title="Changes to the service or terms">
      <LegalP>
        We may improve or change the service. If we change these terms in a way that matters, we
        will email you at least 30 days before they apply, unless the law requires sooner. If you
        do not agree, you can cancel before the date and get a refund for any unused time. Using
        the service after that date means you accept the new terms.
      </LegalP>
    </LegalSection>

    <LegalSection id="law" title="Governing law and disputes">
      <LegalP>
        These terms are governed by the law of {LEGAL_GOVERNING_LAW}, without regard to its conflict-of-law
        rules, and the state and federal courts located in {LEGAL_VENUE} have jurisdiction. Nothing
        here removes any consumer protection that the law of your state does not allow to be
        waived, or your right to complain to a consumer protection agency. Please contact us first at{" "}
        <LegalMail address={LEGAL_SUPPORT_EMAIL} />. Most problems can be solved without a
        dispute.
      </LegalP>
    </LegalSection>

    <LegalSection id="general" title="General">
      <LegalP>
        These terms and the Privacy Policy are the whole agreement between us about the service.
        If a part is unenforceable, the rest still applies. If we do not enforce a term, we have
        not given it up. You may not transfer your account without our consent. We may transfer
        these terms to a successor of the business. You agree that we may give you notices
        electronically, by email or in the dashboard. Neither of us is liable for failure caused
        by events outside our reasonable control, such as carrier or power outages.
      </LegalP>
    </LegalSection>

    <LegalSection id="contact" title="Contact">
      <LegalP>
        {LEGAL_COMPANY_NAME}, {LEGAL_COMPANY_ADDRESS}. Email{" "}
        <LegalMail address={LEGAL_SUPPORT_EMAIL} />.
      </LegalP>
    </LegalSection>
  </LegalDocument>
);

export default TermsPage;
