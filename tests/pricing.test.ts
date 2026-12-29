import { expect, test } from 'bun:test'
import {
  computeCustomerPrice,
  computeDeliveryFee,
  computeOrderTotal,
  roundUpToDinar,
} from '../src/shared/pricing'

test('customer price rounds up to the whole dinar at 5 percent', () => {
  expect(computeCustomerPrice(1000, 5)).toEqual({
    producerPrice: 1000,
    feePercent: 5,
    platformFee: 50,
    customerPrice: 1050,
  })
  // 999 * 1.05 = 1048.95 -> 1049
  expect(computeCustomerPrice(999, 5)).toEqual({
    producerPrice: 999,
    feePercent: 5,
    platformFee: 50,
    customerPrice: 1049,
  })
  // 101 * 1.05 = 106.05 -> 107, so the fee is 6
  expect(computeCustomerPrice(101, 5)).toEqual({
    producerPrice: 101,
    feePercent: 5,
    platformFee: 6,
    customerPrice: 107,
  })
  expect(computeCustomerPrice(100, 5).customerPrice).toBe(105)
})

test('pricing uses the fee percent it receives, not a hardcoded value', () => {
  expect(computeCustomerPrice(1000, 0)).toMatchObject({
    platformFee: 0,
    customerPrice: 1000,
  })
  // 333 * 1.075 = 357.975 -> 358
  expect(computeCustomerPrice(333, 7.5)).toEqual({
    producerPrice: 333,
    feePercent: 7.5,
    platformFee: 25,
    customerPrice: 358,
  })
  // 200 * 1.0333 = 206.66 -> 207
  expect(computeCustomerPrice(200, 3.33)).toEqual({
    producerPrice: 200,
    feePercent: 3.33,
    platformFee: 7,
    customerPrice: 207,
  })
  expect(computeCustomerPrice(0, 12).customerPrice).toBe(0)
})

test('roundUpToDinar ignores floating point noise', () => {
  expect(roundUpToDinar(105.00000000000001)).toBe(105)
  expect(roundUpToDinar(104.0000001)).toBe(105)
  expect(roundUpToDinar(5)).toBe(5)
})

test('pricing rejects invalid input', () => {
  expect(() => computeCustomerPrice(-1, 5)).toThrow()
  expect(() => computeCustomerPrice(10.5, 5)).toThrow()
  expect(() => computeCustomerPrice(1000, -1)).toThrow()
  expect(() => computeCustomerPrice(1000, 101)).toThrow()
  expect(() => computeCustomerPrice(Number.NaN, 5)).toThrow()
})

test('delivery fee is zone base fee plus a fee per pickup stop', () => {
  expect(computeDeliveryFee(200, 50, 2)).toBe(300)
  expect(computeDeliveryFee(200, 50, 0)).toBe(200)
  expect(computeDeliveryFee(0, 75, 3)).toBe(225)
  expect(() => computeDeliveryFee(200, 50, -1)).toThrow()
  expect(() => computeDeliveryFee(200, 50, 1.5)).toThrow()
  expect(() => computeDeliveryFee(-200, 50, 1)).toThrow()
})

test('order total adds customer price and delivery fee', () => {
  const { customerPrice } = computeCustomerPrice(1000, 5)
  expect(computeOrderTotal(customerPrice, computeDeliveryFee(200, 50, 2))).toBe(1350)
  expect(() => computeOrderTotal(-5, 100)).toThrow()
})
