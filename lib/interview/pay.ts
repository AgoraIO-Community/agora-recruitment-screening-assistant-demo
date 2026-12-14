export interface PayRange {
  location: string;
  currency: string;
  frequency: string;
  rangeStart: number;
  rangeEnd: number;
  isRemote: boolean;
}
export function payLabel(range: PayRange) {
  const amount = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: range.currency,
    maximumFractionDigits: 2,
    minimumFractionDigits: 0,
  });
  return [
    range.location,
    range.isRemote ? 'Remote' : '',
    amount.format(range.rangeStart) +
      '–' +
      amount.format(range.rangeEnd) +
      ' / ' +
      range.frequency.toLowerCase(),
  ]
    .filter(Boolean)
    .join(' · ');
}
