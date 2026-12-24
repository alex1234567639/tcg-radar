import type { Sale } from './types.ts';

/** A site runs on demo data or on real data, never both. See docs/API.md. */
export type Dataset = 'demo' | 'real';

export class MixedDatasetError extends Error {
  constructor() {
    super('Demo and real sales must not be used in the same statistic');
    this.name = 'MixedDatasetError';
  }
}

export function selectDataset(sales: readonly Sale[], dataset: Dataset): Sale[] {
  return sales.filter((s) => s.isDemo === (dataset === 'demo'));
}

/** The caller chooses the dataset; silently dropping either kind here would hide the mistake. */
export function assertSingleDataset(sales: readonly Sale[]): void {
  if (sales.some((s) => s.isDemo !== sales[0]?.isDemo)) throw new MixedDatasetError();
}
