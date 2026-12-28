import type { CheckoutSelection } from "../types/checkout";

export function parseCheckoutSelection(
  state: unknown,
): CheckoutSelection | null {
  if (!state || typeof state !== "object") return null;
  const value = state as Record<string, unknown>;
  if (value.productId !== undefined || value.quantity !== undefined) {
    if (
      value.selectedCartItemIds !== undefined ||
      typeof value.productId !== "string" ||
      !/^[1-9]\d*$/.test(value.productId) ||
      !Number.isSafeInteger(value.quantity) ||
      (value.quantity as number) < 1
    )
      return null;
    return { productId: value.productId, quantity: value.quantity as number };
  }
  const ids = value.selectedCartItemIds;
  if (
    !Array.isArray(ids) ||
    ids.length === 0 ||
    ids.some((id) => typeof id !== "string" || !/^[1-9]\d*$/.test(id)) ||
    new Set(ids).size !== ids.length
  )
    return null;
  return { selectedCartItemIds: ids };
}
