/** "$1,234.50" — thousands separators and always two decimals. */
export function formatMoney(amount: number): string {
  const sign = amount < 0 ? '-' : ''
  return `${sign}$${Math.abs(amount).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/** Cents per friend when `people` (you included) split `amount` evenly. */
export function splitShareCents(amount: number, people: number): number {
  return Math.round(Math.round(amount * 100) / people)
}
