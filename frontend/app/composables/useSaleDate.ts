import type { TokyoDate } from '~/types/api'

/** Date of a sale as text. A date that is only roughly known always says so. Without `today` the year is always written. */
export function useSaleDate() {
  const { t } = useI18n()
  return (sale: { soldOn: TokyoDate, soldOnApprox: boolean }, today?: TokyoDate | null) => {
    const date = today == null ? fullDate(sale.soldOn) : formatDate(sale.soldOn, today)
    return sale.soldOnApprox ? t('common.approxDate', { date }) : date
  }
}
