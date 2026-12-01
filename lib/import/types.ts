// Smart import: shared shapes and settings. Safe to use in the browser (no secrets, no server code).

export const UNITS = ["pcs", "kg", "L", "pack"] as const;
export type Unit = (typeof UNITS)[number];
export const CATEGORIES = ["dairy", "staples", "snacks", "oil", "personal care", "other"] as const;
export type Category = (typeof CATEGORIES)[number];

export const DEFAULTS = { averageDays: 14, stockCoverDays: 7, leadTimeDays: 2, minSafetyStock: 2, orderCoverDays: 7 };
export const MAX_NEW_ITEMS = 200;
export const MY_DISTRIBUTOR = "My distributor";
export const AI_UNAVAILABLE = "AI suggestions unavailable";
/** "1 sale", "2 sales": for the counts shown on screen. */
export const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** One new item as the review screen first shows it. */
export interface ReviewItem {
  key: string;
  name: string;
  /** the spellings in the file that were put together */
  variants: string[];
  rows: number;
  historyDays: number;
  avgPerDay: number;
  suggestedStock: number;
  unit: Unit;
  category: Category | "";
  /** an existing distributor the AI suggests, or "" */
  distributorId: string;
  /** key of another new item that may be the same one ("Same as ...?"), or "" */
  maybeSameAs: string;
}
export interface Review {
  items: ReviewItem[];
  /** rows in the file for items the shop already has */
  existingRows: number;
  errors: { line: number; issue: string }[];
  distributors: { id: string; name: string }[];
  /** false: the details are the plain ones from the file */
  aiUsed: boolean;
}

/** What the owner confirmed for one new item. */
export interface ImportDecision {
  key: string;
  name: string;
  unit: string;
  category: string;
  distributorId: string;
  newDistributor: string;
  leadTimeDays: number | string;
  stockNow: number | string;
  /** set when the owner answered Yes to "Same as ...?" */
  mergeInto?: string;
}

/** Everything one confirmed upload saves, in one go. */
export interface SmartImportPlan {
  distributors: { ref: string; name: string }[];
  items: {
    ref: string; name: string; category: string; pack: string; distributorId?: string; distributorRef?: string;
    leadTimeDays: number; minSafetyStock: number; orderCoverDays: number; stockNow: number;
  }[];
  sales: { itemId?: string; itemRef?: string; date: string; qty: number }[];
}
export interface SmartImportResult { items: number; distributors: number; sales: number; duplicates: number }
