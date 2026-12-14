// Interview prompts, never company facts or a candidate answer key.
export const SCENARIO_KNOWLEDGE = {
  timeZone: 'America/Los_Angeles',
  themes: [
    {
      match: /account executive|sales|partnership/i,
      question: 'Which customer need did you uncover and how did it change your approach?',
    },
    {
      match: /evangelist|marketing|advocacy/i,
      question: 'How did you check whether your audience could use what you demonstrated?',
    },
    {
      match: /engineer|technical|architect/i,
      question: 'What evidence led you to the cause of a technical problem you owned?',
    },
    {
      match: /product|design/i,
      question: 'What user evidence changed a product decision you made?',
    },
  ],
};
