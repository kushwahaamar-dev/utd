// Text-key builders shared by the board content files. The file name starts with "_", so the content index skips it.
import type { BoardContent, Lesson, Quiz, WorldInput } from '@/content/schema';

export const lessonText = (id: string, steps: number, hints: number, specs: number, features: string[]) => ({
  title: `lessons.${id}.title`, lede: `lessons.${id}.lede`,
  steps: Array.from({ length: steps }, (_, i) => `lessons.${id}.steps.${i + 1}`),
  hints: Array.from({ length: hints }, (_, i) => `lessons.${id}.hints.${i + 1}`),
  specs: Array.from({ length: specs }, (_, i) => ({ label: `lessons.${id}.specs.${i + 1}.label`, value: `lessons.${id}.specs.${i + 1}.value` })),
  features: features.map((icon, i) => ({ icon, text: `lessons.${id}.features.${i + 1}` })),
});
export const chk = (id: string, n: number) => `lessons.${id}.checks.${n}`;
export const quiz = (lesson: string, answers: [number, number, number]): Quiz => ({
  id: `${lesson}-quiz`, afterStep: null,
  questions: answers.map((answer, i) => {
    const key = `lessons.${lesson}.quiz.q${i + 1}`;
    return { id: `q${i + 1}`, q: `${key}.q`, options: [`${key}.options.1`, `${key}.options.2`, `${key}.options.3`], answer, why: `${key}.why` };
  }),
});
export const pinRole = (lesson: string, pin: string, color: Lesson['pins'][number]['color']) => ({ pin, to: `lessons.${lesson}.pins.${pin}.to`, role: `lessons.${lesson}.pins.${pin}.role`, color });

export const slide = (lesson: string, n: number): WorldInput => ({
  id: `sw${n}`, quantity: 'switch', device: { kind: 'switch' }, pins: [`SW${n}`], part: `SW${n}`,
  min: 0, max: 1, step: 1, default: 0, gesture: 'slide', label: `lessons.${lesson}.world.sw${n}`,
});

export const fail = (id: string, kind: BoardContent['failures'][number]['kind'], trigger: BoardContent['failures'][number]['trigger'], state: Record<string, unknown>, effect: BoardContent['failures'][number]['effect']) => ({
  id, kind, trigger, figure: { type: 'set' as const, state }, effect,
  title: `failures.${id}.title`, symptom: `failures.${id}.symptom`, explanation: `failures.${id}.explanation`, fix: `failures.${id}.fix`,
});
