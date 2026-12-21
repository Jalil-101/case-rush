export type Level = 'Beginner' | 'Average' | 'Pro'
export type Question = { template: string; prompt: string; answer: number }
export function generateQuestion(level: Level, previous?: Question, random?: () => number): Question
