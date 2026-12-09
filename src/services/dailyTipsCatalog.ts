import type { ProductCategory } from '@prisma/client';

interface TipExample {
  question: string;
  command: string;
}

interface SearchTip {
  id: string;
  category: ProductCategory;
  examples: readonly TipExample[];
}

function examples(values: readonly (string | number)[], question: string, command: string): TipExample[] {
  return values.map((value) => ({
    question: question.replace('{exemplo}', String(value)),
    command: command.replace('{exemplo}', String(value)),
  }));
}

export const DAILY_SEARCH_TIPS: readonly SearchTip[] = [
  { id: 'battery', category: 'BATTERY', examples: examples([60, 50, 100],
    '🔋 Procurando uma bateria de {exemplo} amperes?', 'bateria {exemplo}') },
  { id: 'tire', category: 'TIRE', examples: examples(['175 70 14', '185 65 15', '195 55 16'],
    '🛞 Procurando um pneu de determinada medida?', '{exemplo}') },
  { id: 'motorcycle', category: 'MOTORCYCLE_TIRE', examples: examples([14, 17, 18, 21],
    '🏍️ Procurando pneus de moto aro {exemplo}?', 'MT {exemplo}') },
  { id: 'inner-tube', category: 'INNER_TUBE', examples: [
    { question: '⭕ Procurando câmaras de ar para carros ou máquinas?', command: 'camara' },
  ] },
  { id: 'flap', category: 'TIRE_FLAP', examples: [
    { question: '🛡️ Procurando protetores com estoque?', command: 'protetor' },
  ] },
  { id: 'covered', category: 'RETREADED_TIRE', examples: [
    { question: '🛞 Procurando pneus cobertos para carros ou máquinas?', command: 'coberto' },
  ] },
  { id: 'motorcycle-tube', category: 'MOTORCYCLE_INNER_TUBE', examples: [
    { question: '⭕ Procurando câmaras de ar para motos?', command: 'camara mt' },
  ] },
  { id: 'motorcycle-covered', category: 'MOTORCYCLE_RETREADED_TIRE', examples: [
    { question: '🏍️ Procurando pneus cobertos para motos?', command: 'coberto mt' },
  ] },
  { id: 'zero-tire', category: 'TIRE', examples: examples(['185 65 15', '175 70 14', '205 55 16'],
    '🛞 Quer ver os pneus zerados de uma medida?', '0 {exemplo}') },
  { id: 'zero-battery', category: 'BATTERY', examples: examples([50, 100, 60],
    '🔋 Quer ver as baterias de {exemplo} amperes com estoque zerado?', '0 bateria {exemplo}') },
  { id: 'zero-motorcycle', category: 'MOTORCYCLE_TIRE', examples: examples([17, 18, 21, 14],
    '🏍️ Quer ver os pneus de moto aro {exemplo} com estoque zerado?', '0 MT {exemplo}') },
  { id: 'zero-inner-tube', category: 'INNER_TUBE', examples: [
    { question: '⭕ Quer ver as câmaras de ar de carros e máquinas com estoque zerado?', command: '0 camara' },
  ] },
  { id: 'zero-flap', category: 'TIRE_FLAP', examples: [
    { question: '🛡️ Quer ver os protetores com estoque zerado?', command: '0 protetor' },
  ] },
  { id: 'zero-covered', category: 'RETREADED_TIRE', examples: [
    { question: '🛞 Quer ver os pneus cobertos de carros e máquinas com estoque zerado?', command: '0 coberto' },
  ] },
  { id: 'zero-motorcycle-tube', category: 'MOTORCYCLE_INNER_TUBE', examples: [
    { question: '⭕ Quer ver as câmaras de ar de moto com estoque zerado?', command: '0 camara mt' },
  ] },
  { id: 'zero-motorcycle-covered', category: 'MOTORCYCLE_RETREADED_TIRE', examples: [
    { question: '🏍️ Quer ver os pneus cobertos de moto com estoque zerado?', command: '0 coberto mt' },
  ] },
  { id: 'motorcycle-size', category: 'MOTORCYCLE_TIRE', examples: examples(['80/100-14', '90/90-18', '2.75-17'],
    '🏍️ Procurando um pneu de moto na medida {exemplo}?', 'MT {exemplo}') },
  { id: 'zero-motorcycle-size', category: 'MOTORCYCLE_TIRE', examples: examples(['90/90-18', '2.75-17', '80/100-14'],
    '🏍️ Quer ver os pneus de moto {exemplo} com estoque zerado?', '0 MT {exemplo}') },
];

export function formatDailyTip({ question, command }: TipExample): string {
  return `💡 *DICA DO TIREFLOW*\n\n${question}\n\nDigite: *${command}*`;
}
