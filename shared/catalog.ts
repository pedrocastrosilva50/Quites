export type GroupType = 'viagem' | 'churrasco' | 'restaurante' | 'festa' | 'outro';
export const GROUP_TYPES: Record<GroupType, string> = { viagem: 'Viagem', churrasco: 'Churrasco', restaurante: 'Restaurante', festa: 'Festa', outro: 'Outra ocasião' };

export const CATEGORIES: Record<string, string> = {
  hospedagem: 'Hospedagem', combustivel: 'Combustível', pedagios: 'Pedágios', mercado: 'Mercado', bebidas: 'Bebidas',
  restaurantes: 'Restaurantes', passeios: 'Passeios', transporte: 'Transporte', estacionamento: 'Estacionamento',
  ingressos: 'Ingressos', carnes: 'Carnes', decoracao: 'Decoração', espaco: 'Aluguel do espaço', outros: 'Outros',
};
export const FEATURES = {
  orcamento: { label: 'Orçamento', hint: 'Previsto e realizado por categoria' },
  lista: { label: 'Lista de compras', hint: 'Itens, responsáveis e preços' },
  checklist: { label: 'Checklist', hint: 'O que não dá para esquecer' },
  carros: { label: 'Carros', hint: 'Combustível e pedágios por ocupante' },
  estadias: { label: 'Estadias', hint: 'Hospedagem dividida por noites' },
  assistente: { label: 'Simulador e assistente', hint: 'Quanto a viagem vai custar' },
} as const;
export type Feature = keyof typeof FEATURES;

export const PRESETS: Record<GroupType, { on: string[]; off: string[]; features: Feature[] }> = {
  viagem: { on: ['hospedagem', 'combustivel', 'pedagios', 'mercado'], off: ['bebidas', 'restaurantes', 'passeios', 'transporte', 'estacionamento', 'ingressos'], features: ['orcamento', 'lista', 'carros', 'estadias', 'assistente', 'checklist'] },
  churrasco: { on: ['carnes', 'bebidas', 'mercado'], off: ['espaco', 'transporte'], features: ['lista'] },
  restaurante: { on: ['restaurantes', 'bebidas'], off: ['transporte', 'estacionamento'], features: [] },
  festa: { on: ['espaco', 'bebidas', 'mercado', 'decoracao'], off: ['ingressos', 'transporte'], features: ['orcamento', 'lista', 'checklist'] },
  outro: { on: ['mercado'], off: ['restaurantes', 'bebidas', 'transporte', 'ingressos', 'passeios'], features: [] },
};
