export type CustomerPriceBreakdown = {
  producerPrice: number
  feePercent: number
  platformFee: number
  customerPrice: number
}

export function roundUpToDinar(amount: number): number {
  if (!Number.isFinite(amount)) throw new Error('Amount must be a finite number.')
  const rounded = Math.ceil(amount - 1e-9)
  return rounded === 0 ? 0 : rounded
}

function assertWholeDinar(value: number, name: string): void {
  if (!Number.isInteger(value) || value < 0)
    throw new Error(`${name} must be a whole number of dinars that is zero or more.`)
}

function assertFeePercent(percent: number): void {
  if (typeof percent !== 'number' || !Number.isFinite(percent) || percent < 0 || percent > 100)
    throw new Error('Fee percent must be between 0 and 100.')
}

/**
 * Platform fee = customer price - producer price.
 * The customer price is rounded up to the whole dinar.
 */
export function computeCustomerPrice(
  producerPrice: number,
  feePercent: number,
): CustomerPriceBreakdown {
  assertWholeDinar(producerPrice, 'Producer price')
  assertFeePercent(feePercent)
  const customerPrice = roundUpToDinar(producerPrice * (1 + feePercent / 100))
  return {
    producerPrice,
    feePercent,
    platformFee: customerPrice - producerPrice,
    customerPrice,
  }
}

/** Delivery fee = zone base fee + fee per pickup stop. */
export function computeDeliveryFee(
  zoneBaseFee: number,
  feePerPickupStop: number,
  pickupStops: number,
): number {
  assertWholeDinar(zoneBaseFee, 'Zone base fee')
  assertWholeDinar(feePerPickupStop, 'Fee per pickup stop')
  if (!Number.isInteger(pickupStops) || pickupStops < 0)
    throw new Error('Pickup stops must be a whole number that is zero or more.')
  return zoneBaseFee + feePerPickupStop * pickupStops
}

export function computeOrderTotal(customerPrice: number, deliveryFee: number): number {
  assertWholeDinar(customerPrice, 'Customer price')
  assertWholeDinar(deliveryFee, 'Delivery fee')
  return customerPrice + deliveryFee
}
