export interface Scenario {
  readonly id: string;
  readonly name: string;
  readonly tag: string;
  readonly caller: string;
  readonly whisper: string;
  readonly scheme: string;
  readonly tell: string;
  readonly advice: string;
}

/** Example calls for the "What Mabel hears" picker. All illustrative copy. */
export const SCENARIOS: readonly Scenario[] = [
  {
    id: "grandchild",
    name: "Grandchild in trouble",
    tag: "DON’T PAY",
    caller:
      "Grandma, it’s me. I got arrested and need bail money tonight. Please don’t tell Mom.",
    whisper:
      "This sounds like a grandchild-in-trouble scam. They rush you so you won’t check. Hang up and call your grandson on the number you know.",
    scheme: "Someone posing as family in an emergency.",
    tell: "Urgency, secrecy, and a wire or cash payment.",
    advice: "Hang up. Call them back on a number you already have.",
  },
  {
    id: "medicare",
    name: "Medicare “new card”",
    tag: "DON’T SHARE",
    caller:
      "I’m calling from Medicare about your new card. Can you confirm your Medicare number for me?",
    whisper:
      "Medicare won’t call to ask for your number. This is a scam to steal your benefits. Don’t share your Medicare or Social Security number.",
    scheme: "A fake Medicare or benefits agent.",
    tell: "They ask you to read out an ID number.",
    advice: "Share nothing. Call the number on your own card.",
  },
  {
    id: "bank",
    name: "Bank “fraud department”",
    tag: "HANG UP",
    caller:
      "This is your bank’s fraud team. Your account is compromised. We need to move your savings to a safe account.",
    whisper:
      "Real banks never ask you to move money to keep it safe. This is a scam. Hang up and call the number on the back of your card.",
    scheme: "A caller pretending to be your bank.",
    tell: "Moving money to a “safe” account.",
    advice: "Hang up. Call the number on your card.",
  },
  {
    id: "gift-card",
    name: "Gift card payment",
    tag: "DON’T PAY",
    caller:
      "You owe back taxes. To avoid arrest today, buy gift cards and read me the numbers on the back.",
    whisper:
      "No real agency takes payment in gift cards. This is a scam. Don’t buy cards and don’t read out any numbers.",
    scheme: "Fake taxes, fines, or bills.",
    tell: "Gift cards and threats of arrest.",
    advice: "Don’t pay. Hang up and tell family.",
  },
];
