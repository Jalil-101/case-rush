export type Question = {
  id: string
  topic: string
  prompt: string
  answer: string
  choices: string[]
}

export const bank: Question[]
export function draw(previous?: Pick<Question, 'id'>[], random?: () => number): Question[]
export function openQuestion(question: Question, now?: () => number):
  (choice: string) => { correct: boolean; ms: number } | null
