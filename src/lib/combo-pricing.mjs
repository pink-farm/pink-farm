export function getComboDiscountPercent(label, allowedDiscounts = [11, 15]) {
  if (typeof label !== "string") return null;
  const match = /^Combo (\d{1,2})% OFF$/.exec(label);
  if (!match) return null;
  const discount = Number(match[1]);
  return discount >= 1 && discount <= 95 && allowedDiscounts.includes(discount) ? discount : null;
}

export function comboQuantityQualifies(percent, quantity, requiredQuantity) {
  const minimum = requiredQuantity ?? (percent === 11 ? 3 : percent === 15 ? 5 : Number.POSITIVE_INFINITY);
  return Number.isInteger(minimum) && minimum >= 1 && quantity >= minimum;
}
