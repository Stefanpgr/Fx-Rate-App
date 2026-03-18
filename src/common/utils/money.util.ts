export const MONEY_SCALE = 10000n;

export function decimalToScaledInt(value: string | number): bigint {
  const raw = String(value).trim();
  if (!/^\d+(\.\d+)?$/.test(raw)) {
    throw new Error('Invalid decimal value');
  }

  const [whole, fraction = ''] = raw.split('.');
  const padded = `${fraction}0000`.slice(0, 4);
  return BigInt(whole) * MONEY_SCALE + BigInt(padded);
}

export function scaledIntToDecimal(value: bigint): string {
  const whole = value / MONEY_SCALE;
  const fraction = value % MONEY_SCALE;
  return `${whole.toString()}.${fraction.toString().padStart(4, '0')}`;
}

export function multiplyByRate(amount: bigint, rate: number): bigint {
  const scaledRate = BigInt(Math.round(rate * 1_0000_0000));
  return (amount * scaledRate) / 1_0000_0000n;
}
