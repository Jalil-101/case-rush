export type ClinicalCase = {
  title: string
  difficulty: 'Beginner' | 'Average' | 'Pro'
  setting: string
  patientDialogue: string
  question: string
  clues: string[]
  options: string[]
  answer: string
  acceptedAnswers: string[]
  explanation: string
  source: string
}

export const afterTheShift: ClinicalCase = {
  title: 'After the Shift',
  difficulty: 'Beginner',
  setting: 'Campus clinic',
  patientDialogue: 'I spent most of my shift outside in the heat. I barely touched my water bottle. When I finally went to the bathroom, my urine was darker than usual, and there wasn’t much of it.',
  question: 'Which hormone helps the kidneys conserve water in this situation?',
  clues: [
    'The sweat loss has made the patient’s blood plasma more concentrated.',
    'This hormone helps more water move from the collecting ducts back into the blood.',
    'The hormone’s name describes what it does: it reduces urine output.',
  ],
  options: ['ADH', 'insulin', 'glucagon', 'melatonin'],
  answer: 'ADH',
  acceptedAnswers: ['antidiuretic hormone', 'vasopressin'],
  explanation: 'ADH helps the kidneys reabsorb more water, leaving a smaller volume of more concentrated urine.',
  source: 'https://openstax.org/books/anatomy-and-physiology-2e/pages/26-2-water-balance',
}
