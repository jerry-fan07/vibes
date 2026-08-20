/**
 * The spike's test explanation: 20 atoms, real dependency structure, three
 * `check` steps, max graph depth 12. Shared verbatim by all three mocked
 * directions so the comparison is about the *format*, not the content.
 *
 * Exit criterion (a) — "survives a 20-atom explanation without scrolling
 * hell" — is only testable against a genuinely 20-atom explanation with
 * genuinely deep dependencies, so this is deliberately not a toy.
 *
 * Shape mirrors the §9.2 contract (`id` / `kind` / `text` / `builds_on`),
 * plus the check fields the spike proposes adding.
 */

// eslint-disable-next-line no-unused-vars
const ATOMS = [
  {
    id: "s1",
    kind: "concept",
    text: "A lease is a contract, and the rules that bind your landlord come from two places at once: what the lease says, and what the law says regardless of what the lease says.",
    builds_on: [],
  },
  {
    id: "s2",
    kind: "concept",
    text: "Where the two conflict, the law wins. A lease clause that signs away a protection the statute grants you is void — not merely unfair, not merely unenforceable if challenged. Void.",
    builds_on: ["s1"],
  },
  {
    id: "s3",
    kind: "example",
    text: "Your lease caps increases at one per twelve months. That is a contract term: it exists because both of you agreed to it.",
    builds_on: ["s1"],
  },
  {
    id: "s4",
    kind: "example",
    text: "Your state also requires sixty days' written notice before any increase takes effect. That is a statutory term: it exists whether or not anyone agreed to it.",
    builds_on: ["s1"],
  },
  {
    id: "s5",
    kind: "contrast",
    text: "These are not the same kind of promise, and they fail differently. Breaking the lease cap puts the landlord in breach of contract. Breaking the notice statute makes the increase itself ineffective — there is nothing to breach, because nothing took effect.",
    builds_on: ["s3", "s4"],
  },
  {
    id: "s6",
    kind: "check",
    text: "Your lease says thirty days' notice is enough. The statute says sixty. Which governs?",
    builds_on: ["s2"],
    choices: [
      "The lease — it is the contract you actually signed",
      "The statute — sixty days",
      "Whichever party invokes theirs first",
    ],
    answer_index: 1,
  },
  {
    id: "s7",
    kind: "concept",
    text: "“Notice” here is a term of art, not a general word for telling someone something. It means a written communication, delivered in a specified way, stating the new amount and the date it starts.",
    builds_on: ["s4"],
  },
  {
    id: "s8",
    kind: "contrast",
    text: "So a conversation in the hallway is not notice, however clear it was. An email may or may not be — it depends entirely on whether your lease designates email as a delivery channel.",
    builds_on: ["s7"],
  },
  {
    id: "s9",
    kind: "concept",
    text: "The clock runs from delivery, not from the date typed at the top of the letter.",
    builds_on: ["s7"],
  },
  {
    id: "s10",
    kind: "example",
    text: "A letter dated 1 January but delivered on 20 February starts its sixty days on 20 February. The January date is decoration.",
    builds_on: ["s9"],
  },
  {
    id: "s11",
    kind: "concept",
    text: "Which is why the record of what was sent, and when, settles most of these disputes long before anyone argues about whether the increase was fair.",
    builds_on: ["s9", "s10"],
  },
  {
    id: "s12",
    kind: "example",
    text: "In the emails you attached, the earliest message naming a new rent figure is dated 2 March, for an increase effective 1 April.",
    builds_on: ["s11"],
  },
  {
    id: "s13",
    kind: "concept",
    text: "Twenty-nine days is less than sixty. That is the whole of the analysis on this point.",
    builds_on: ["s12"],
  },
  {
    id: "s14",
    kind: "check",
    text: "Suppose the landlord re-sends the identical notice on 2 March, but for an increase effective 1 June instead. Valid?",
    builds_on: ["s13"],
    choices: [
      "No — the first notice was defective, and a defect cannot be cured by moving the date",
      "Yes — 1 June is more than sixty days after 2 March",
      "Only if you countersign it",
    ],
    answer_index: 1,
  },
  {
    id: "s15",
    kind: "concept",
    text: "A defective notice is usually not fatal in itself. It fails to start the clock. It does not forfeit the landlord's right to raise the rent on a later, properly noticed date.",
    builds_on: ["s13"],
  },
  {
    id: "s16",
    kind: "contrast",
    text: "So the practical answer is not “your rent can never go up.” It is narrower and more useful than that: not on 1 April, and not on this notice.",
    builds_on: ["s15"],
  },
  {
    id: "s17",
    kind: "concept",
    text: "What you do next depends on which of those two you actually want — the increase stopped, or the increase delayed until it is done properly.",
    builds_on: ["s16"],
  },
  {
    id: "s18",
    kind: "example",
    text: "Writing back to say the notice is short, and naming the date you calculate it would become effective, does both at once — and does it without threatening anything.",
    builds_on: ["s17"],
  },
  {
    id: "s19",
    kind: "concept",
    text: "It also creates your own dated record: the same species of evidence that decided the question above, now filed on your side of it.",
    builds_on: ["s18", "s11"],
  },
  {
    id: "s20",
    kind: "check",
    text: "Which single missing fact would most change this analysis?",
    builds_on: ["s8", "s16"],
    choices: [
      "The lease's exact delivery-method clause",
      "The size of the increase",
      "Whether the landlord uses a management company",
    ],
    answer_index: 0,
  },
];

// eslint-disable-next-line no-unused-vars
const SUMMARY =
  "Your lease and your state's landlord-tenant statute both bind the landlord, and where they conflict the statute wins. The statute requires sixty days' written notice, measured from delivery rather than from the date on the letter. The earliest email naming a new figure is dated 2 March for a 1 April increase — twenty-nine days. That defect does not mean the rent can never rise; it means this particular increase, on this particular notice, does not take effect. Writing back to name the short notice and the date you calculate it would properly become effective both preserves your position and creates a dated record of your own.";
