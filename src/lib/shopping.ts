type ShoppingQuantities = { desiredQuantity: number; purchasedQuantity: number };

const round = (value: number) => Math.round(value * 1000) / 1000;

// `pending` ya descuenta lo comprado, así que el límite se aplica a lo que falta
// por comprar en la lista y no al total acumulado de la línea.
export function addToShoppingLine(
  existing: ShoppingQuantities | null | undefined,
  quantity: number,
  pending: number,
) {
  const purchasedQuantity = existing?.purchasedQuantity ?? 0;
  const alreadyListed = Math.max((existing?.desiredQuantity ?? 0) - purchasedQuantity, 0);
  const remainingQuantity = round(Math.max(Math.min(pending, alreadyListed + quantity), 0));
  return {
    purchasedQuantity,
    remainingQuantity,
    desiredQuantity: round(purchasedQuantity + remainingQuantity),
  };
}
