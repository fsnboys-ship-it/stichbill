// Quantities for sellable garments are integer pieces, not money or fabric length.
export const MAX_STOCK_QUANTITY = 2_147_483_647;
export const MAX_STOCK_REASON_LENGTH = 240;

export type StockBalance = Readonly<{ quantity: number; version: number }>;
type StockCommandBase = Readonly<{ expectedVersion: number; reason: string }>;
export type StockCommand = StockCommandBase & (
  | Readonly<{ kind: 'opening'; quantity: number }>
  | Readonly<{ kind: 'adjustment'; delta: number }>
  | Readonly<{ kind: 'count'; countedQuantity: number }>
);
export type StockEvent = Readonly<{
  kind: StockCommand['kind'];
  reason: string;
  beforeQuantity: number;
  afterQuantity: number;
  delta: number;
  version: number;
}>;
export type StockError =
  | 'invalid_balance'
  | 'invalid_command'
  | 'invalid_reason'
  | 'invalid_quantity'
  | 'stale_balance'
  | 'opening_already_recorded'
  | 'insufficient_stock'
  | 'quantity_limit'
  | 'version_limit';
export type StockResult =
  | Readonly<{ ok: true; balance: StockBalance; event: StockEvent; postsMovement: boolean }>
  | Readonly<{ ok: false; code: StockError }>;

const integerIn = (value: number, lower: number, upper = MAX_STOCK_QUANTITY) =>
  Number.isInteger(value) && value >= lower && value <= upper;

const failed = (code: StockError): StockResult => ({ ok: false, code });

/**
 * Decide a single stock operation for a locked branch/variant balance.
 * The caller must recheck authorization and perform idempotency, persistence
 * and audit atomically. This function does not mutate or persist anything.
 */
export function applyStockCommand(balance: StockBalance, command: StockCommand): StockResult {
  if (!integerIn(balance.quantity, 0) || !integerIn(balance.version, 0) ||
      (balance.version === 0 && balance.quantity !== 0)) return failed('invalid_balance');
  if (!integerIn(command.expectedVersion, 0)) return failed('invalid_command');
  if (command.expectedVersion !== balance.version) return failed('stale_balance');
  if (balance.version === MAX_STOCK_QUANTITY) return failed('version_limit');
  const reason = command.reason.trim();
  if (!reason || [...reason].length > MAX_STOCK_REASON_LENGTH) return failed('invalid_reason');

  let quantity: number;
  switch (command.kind) {
    case 'opening':
      if (balance.version !== 0) return failed('opening_already_recorded');
      if (!integerIn(command.quantity, 1)) return failed('invalid_quantity');
      quantity = command.quantity;
      break;
    case 'adjustment':
      if (!integerIn(command.delta, -MAX_STOCK_QUANTITY) || command.delta === 0) {
        return failed('invalid_quantity');
      }
      quantity = balance.quantity + command.delta;
      break;
    case 'count':
      if (!integerIn(command.countedQuantity, 0)) return failed('invalid_quantity');
      quantity = command.countedQuantity;
      break;
    default:
      return failed('invalid_command');
  }
  if (quantity < 0) return failed('insufficient_stock');
  if (quantity > MAX_STOCK_QUANTITY) return failed('quantity_limit');
  // Canonicalize -0 if a count was sent with a signed zero.
  quantity = quantity === 0 ? 0 : quantity;
  const delta = quantity - balance.quantity;
  const version = balance.version + 1;
  return {
    ok: true,
    balance: { quantity, version },
    event: {
      kind: command.kind, reason, beforeQuantity: balance.quantity,
      afterQuantity: quantity, delta, version,
    },
    // A matching physical count still needs an audit event, not a zero movement.
    postsMovement: delta !== 0,
  };
}
