import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiClient, post } from '../services/apiClient'
import { ErrorNotice, LoadState, PageHeader } from '../components/Operations'

type Branch = { id: string; name: string; active: boolean }
type Employee = { id: string; fullName: string }
type Payroll = { id: string; shopId: string; userId: string; periodStart: string; periodEnd: string; netPay: string; status: string; paidAt: string | null }

export function PayrollPage() {
  const [branch, setBranch] = useState('')
  const [status, setStatus] = useState('')
  const qc = useQueryClient()
  const branches = useQuery({ queryKey: ['admin-branch-options'], queryFn: () => apiClient<{ items: Branch[] }>('/api/admin/branches?limit=100') })
  const team = useQuery({ queryKey: ['payroll-team', branch], enabled: Boolean(branch), queryFn: () => apiClient<{ items: Employee[] }>(`/api/employees/${branch}?limit=50`) })
  const listing = useQuery({ queryKey: ['payroll-register', branch, status], queryFn: () => apiClient<{ items: Payroll[]; total: number }>(`/api/admin/payroll?branchId=${encodeURIComponent(branch)}&status=${encodeURIComponent(status)}`) })
  const refresh = () => qc.invalidateQueries({ predicate: ({ queryKey }) => ['payroll-register', 'admin-dashboard'].includes(String(queryKey[0])) || String(queryKey[0]).startsWith('accounting-') })
  const create = useMutation({
    mutationFn: (form: HTMLFormElement) => {
      const data = Object.fromEntries(new FormData(form))
      return post('/api/admin/payroll', { ...data, shopId: branch })
    },
    onSuccess: refresh,
  })
  const review = useMutation({
    mutationFn: ({ id, action, reason }: { id: string; action: string; reason: string }) => post(`/api/admin/payroll/${id}/${action}`, { reason }),
    onSuccess: refresh,
  })
  return <>
    <PageHeader title="Payroll" subtitle="Create salary records, approve the accrual and record payouts." />
    <ErrorNotice error={branches.error || team.error || create.error || review.error} />
    <section className="panel finance-note form-body">
      <label>Payroll branch<select aria-label="Payroll branch" value={branch} onChange={(event) => setBranch(event.target.value)}>
        <option value="">All branches</option>{branches.data?.items.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}</select></label>
      <label>Filter status<select value={status} onChange={(event) => setStatus(event.target.value)}><option value="">All statuses</option>{['DRAFT', 'APPROVED', 'PAID'].map((value) => <option key={value}>{value}</option>)}</select></label>
      {branch && branches.data?.items.find(({ id }) => id === branch)?.active && <details><summary>Create payroll record</summary>
        <form className="form-body" key={branch} onSubmit={(event) => { event.preventDefault(); create.mutate(event.currentTarget) }}>
          <label>Employee<select required name="userId"><option value="">Choose employee</option>{team.data?.items.map((person) => <option key={person.id} value={person.id}>{person.fullName}</option>)}</select></label>
          <label>Period start<input required type="date" name="periodStart" /></label>
          <label>Period end<input required type="date" name="periodEnd" /></label>
          {([['baseSalary', 'Base salary'], ['overtime', 'Overtime'], ['allowance', 'Allowance'], ['bonus', 'Bonus'], ['deduction', 'Deduction']] as const).map(([name, label]) =>
            <label key={name}>{label}<input name={name} required defaultValue={name === 'baseSalary' ? '' : '0'} inputMode="decimal" /></label>)}
          <button className="primary-button compact" disabled={create.isPending}>Save draft payroll</button>
          {create.isSuccess && <p role="status">Payroll draft created.</p>}
        </form>
      </details>}
    </section>
    <section className="panel finance-note">
      <LoadState loading={listing.isLoading} error={listing.error} empty={!listing.data?.items.length} emptyMessage="No payroll records match the filters.">
        {listing.data?.items.map((record) => <details className="journal-entry" key={record.id}>
          <summary>{team.data?.items.find(({ id }) => id === record.userId)?.fullName ?? record.userId} · {record.status} · Net {record.netPay}</summary>
          <p>{branches.data?.items.find(({ id }) => id === record.shopId)?.name} · {record.periodStart.slice(0, 10)} to {record.periodEnd.slice(0, 10)}</p>
          {record.paidAt && <p>Paid {new Date(record.paidAt).toLocaleString()}</p>}
          {['DRAFT', 'APPROVED'].includes(record.status) && <form className="form-body" onSubmit={(event) => {
            event.preventDefault()
            review.mutate({ id: record.id, action: record.status === 'DRAFT' ? 'approve' : 'pay', reason: String(new FormData(event.currentTarget).get('reason')) })
          }}>
            <label>Reason<input required name="reason" minLength={3} maxLength={500} /></label>
            <button className="primary-button compact" disabled={review.isPending}>{record.status === 'DRAFT' ? 'Approve payroll' : 'Record salary paid'}</button>
          </form>}
        </details>)}
        {!!listing.data && listing.data.total > listing.data.items.length && <p>Showing the latest {listing.data.items.length} records. Filter by branch and status to narrow the list.</p>}
      </LoadState>
    </section>
  </>
}
