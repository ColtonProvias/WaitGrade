import type {TransferKind} from './generated/core-types.js';
import type {
  JourneyTransfer,
  TransferSummary,
} from './generated/snapshot-types.js';

/** Physical relationship classifying a transfer edge. */
export type {TransferKind};

/** Representative transfer and summary DTOs re-exported from `ts-rs` generated bindings. */
export type {JourneyTransfer, TransferSummary};
