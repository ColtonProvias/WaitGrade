import type {TransferKind} from './generated/core-types.js';
import type {DisplayGrade, DistanceTier, ModeCode} from './types.js';

/** Physical relationship classifying a transfer edge. */
export type {TransferKind};

/** Representative transfer or access/egress walk segment between transit legs. */
export interface JourneyTransfer {
  atStopName: string;
  toStopName?: string;
  atStopSlug?: string;
  toStopSlug?: string;
  walkMin: number;
  kind?: TransferKind;
  waitMinTypical: number;
  penaltyMin?: number;
  label?: string;
}

/** One representative transit leg in a multi-hop corridor itinerary. */
export interface JourneyLeg {
  feedId: string;
  operator: string;
  serviceName: string;
  mode: ModeCode;
  fromStopName: string;
  toStopName: string;
  fromStopSlug?: string;
  toStopSlug?: string;
  rideMinTypical?: number;
  wdGrade?: DisplayGrade;
  weGrade?: DisplayGrade;
  wdHEff?: number;
  weHEff?: number;
  tier?: DistanceTier;
  distanceKm?: number;
  transferAfter?: JourneyTransfer;
}

/** Summary of transfer chain structure and representative hops for multi-agency corridors. */
export interface TransferSummary {
  maxTransfers: number;
  typicalTransfers: number;
  includesWalkTransfer: boolean;
  totalWalkMinTypical: number;
  spansMultipleDays: boolean;
  directTripCount?: number;
  transferTripCount?: number;
  transferHubs?: string[];
  calculationNote?: string;
  accessWalk?: JourneyTransfer;
  egressWalk?: JourneyTransfer;
  representativeLegs: JourneyLeg[];
  bottleneckNote?: string;
}
