import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ErrorNotice, LoadState } from '../components/Operations'
import { apiClient, post } from '../services/apiClient'
import { readableStatus } from '../services/display'

type FoodReport = {
  id: string; menuItemId: string; expected: string; actual: string; discrepancy: string; createdAt: string;
  reviewStatus: 'PENDING' | 'APPROVED' | 'REJECTED' | null; carryForward: string | null;
  dispose: string | null; reviewReason: string | null;
}
type FoodReports = { records: FoodReport[]; menu: { id: string; name: string; active: boolean }[]; hasMore: boolean }

const quantityPattern = '[0-9]{1,9}(\\.[0-9]{1,3})?'

export function RemainingFoodPage({ shopId, canReview }: { shopId: string; canReview: boolean }) {
  const [page, setPage] = useState(1)
  const qc = useQueryClient()
  const queryKey = ['remaining-food', shopId]
  const root = `/api/operations/${shopId}/remaining-food`
  const listing = useQuery({ queryKey: [...queryKey, page], queryFn: () => apiClient<FoodReports>(`${root}?page=${page}`) })
  const report = useMutation({
    mutationFn: (form: FormData) => post(root, Object.fromEntries(form)),
    onSuccess: async () => { setPage(1); await qc.invalidateQueries({ queryKey }) },
  })
  const review = useMutation({
    mutationFn: ({ id, decision, form }: { id: string; decision: 'APPROVED' | 'REJECTED'; form: FormData }) => {
      const reason = form.get('reason')
      return post(`${root}/${id}/review`, decision === 'APPROVED'
        ? { decision, reason, carryForward: form.get('carryForward'), dispose: form.get('dispose') }
        : { decision, reason })
    },
    onSuccess: () => qc.invalidateQueries({ queryKey }),
  })
  const products = listing.data?.menu.filter((product) => product.active) ?? []

  return <section className="panel finance-note" aria-label="Remaining food">
    <h3>Remaining food</h3>
    <ErrorNotice error={report.error} />
    {report.isSuccess && <p role="status">Count submitted for review.</p>}
    {!!products.length && <details>
      <summary>Record remaining food</summary>
      <form className="form-body" onSubmit={(event) => {
        event.preventDefault()
        const form = event.currentTarget
        report.mutate(new FormData(form), { onSuccess: () => form.reset() })
      }}>
        <label>Food item<select name="menuItemId" required defaultValue=""><option value="">Choose an item</option>{products.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></label>
        {([['prepared', 'Prepared portions'], ['sold', 'Sold portions'], ['wasted', 'Wasted portions'], ['actual', 'Counted portions']] as const).map(([name, label]) =>
          <label key={name}>{label}<input name={name} required inputMode="decimal" pattern={quantityPattern} /></label>) }
        <button className="primary-button compact" disabled={report.isPending}>Submit food count</button>
      </form>
    </details>}
    <LoadState loading={listing.isLoading} error={listing.error} empty={!listing.data?.records.length} emptyMessage="No food counts on this page.">
      {listing.data?.records.map((row) => <details className="journal-entry" key={row.id}>
        <summary>{listing.data?.menu.find(({ id }) => id === row.menuItemId)?.name ?? 'Archived food item'} · {row.reviewStatus === null ? 'Legacy report' : readableStatus(row.reviewStatus)} · {new Date(row.createdAt).toLocaleString()}</summary>
        <p>Expected {row.expected} · Counted {row.actual} · Difference {row.discrepancy} portions</p>
        {row.reviewStatus === 'APPROVED' && <p>Carry forward {row.carryForward} · Dispose {row.dispose} portions</p>}
        {row.reviewReason && <p>{row.reviewReason}</p>}
        {canReview && row.reviewStatus === 'PENDING' && <form className="form-body" onSubmit={(event) => {
          event.preventDefault()
          const submitter = (event.nativeEvent as SubmitEvent).submitter
          if (!(submitter instanceof HTMLButtonElement)) return
          review.mutate({ id: row.id, decision: submitter.value === 'REJECTED' ? 'REJECTED' : 'APPROVED', form: new FormData(event.currentTarget) })
        }}>
          {review.variables?.id === row.id && <ErrorNotice error={review.error} />}
          <label>Portions to carry forward<input name="carryForward" required inputMode="decimal" pattern={quantityPattern} defaultValue="0" /></label>
          <label>Portions to dispose<input name="dispose" required inputMode="decimal" pattern={quantityPattern} defaultValue="0" /></label>
          <label>Review reason<input name="reason" minLength={5} maxLength={500} required /></label>
          <div className="inline-actions">
            <button className="primary-button compact" value="APPROVED" disabled={review.isPending}>Approve count</button>
            <button className="secondary-button" value="REJECTED" disabled={review.isPending}>Reject count</button>
          </div>
        </form>}
      </details>)}
    </LoadState>
    {review.isSuccess && <p role="status">Food count review saved.</p>}
    {(page > 1 || listing.data?.hasMore) && <div className="inline-actions">
      <button className="secondary-button" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous counts</button>
      <button className="secondary-button" disabled={!listing.data?.hasMore} onClick={() => setPage(page + 1)}>Next counts</button>
    </div>}
  </section>
}
