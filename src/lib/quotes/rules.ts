// Límites del presupuesto. Sin dependencias: los usan el servidor y el panel.
export const QUOTE_CURRENCIES = ["ARS", "USD"] as const;
export type QuoteCurrency = (typeof QUOTE_CURRENCIES)[number];
export const MAX_POINTS = 40;
export const MAX_POINT_LENGTH = 1000;
