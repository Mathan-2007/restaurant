import { readableStatus } from '../services/display'
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Camera } from 'lucide-react'
import { apiClient, post } from '../services/apiClient'
import { ErrorNotice, LoadState, PageHeader, SlideConfirm } from '../components/Operations'

type Task = { id: string; title: string; description?: string; scheduledStart: string; scheduledEnd: string; status: string; photoRequired: boolean; requiredPhotoCount: number; members: { userId: string; status: string }[]; checklists: { id: string; label: string; isRequired: boolean }[]; photoEvidence: { userId: string }[] }

function TaskCard({ task, shopId, userId, now }: { task: Task; shopId: string; userId: string; now: number }) {
  const [checked, setChecked] = useState<string[]>([])
  const [files, setFiles] = useState<File[]>([])
  const client = useQueryClient()
  const base = `/api/operations/${shopId}/tasks/${task.id}/photo`
  const refresh = () => client.invalidateQueries({ queryKey: ['employee-tasks', shopId] })
  const upload = useMutation({ mutationFn: () => {
    const body = new FormData()
    files.forEach((file) => body.append('photos', file))
    return apiClient(base, { method: 'POST', body })
  }, onSuccess: () => { setFiles([]); return refresh() } })
  const complete = useMutation({ mutationFn: () => post(`/api/tasks/${shopId}/${task.id}/complete`, { checklistIds: checked }), onSuccess: refresh })
  const photos = task.photoEvidence.filter((photo) => photo.userId === userId).length
  const memberComplete = task.members.some((member) => member.userId === userId && member.status === 'COMPLETED')
  const startsLater = new Date(task.scheduledStart).getTime() > now
  const canSubmit = !memberComplete && !startsLater && !['COMPLETED', 'CANCELLED', 'REJECTED', 'AWAITING_APPROVAL'].includes(task.status)
  return <article className="panel data-panel"><h3>{task.title}</h3><p>{readableStatus(task.status)} · Due {new Date(task.scheduledEnd).toLocaleString()}</p>{task.description && <p>{task.description}</p>}
    <ErrorNotice error={upload.error || complete.error} />
    {startsLater && task.status === 'SCHEDULED' && <p>Starts {new Date(task.scheduledStart).toLocaleString()}.</p>}
    {memberComplete && task.status === 'IN_PROGRESS' && <p>Your work is recorded. Waiting for the other assignees.</p>}
    {task.status === 'AWAITING_APPROVAL' && <p>Submitted for manager review.</p>}
    {canSubmit && <>
      {task.checklists.map((item) => <label key={item.id}><input type="checkbox" checked={checked.includes(item.id)} onChange={(event) => setChecked((old) => event.target.checked ? [...old, item.id] : old.filter((id) => id !== item.id))} /> {item.label}{item.isRequired ? ' (required)' : ''}</label>)}
      <label><Camera size={18} aria-hidden /> Photo evidence · {photos}{task.photoRequired ? ` / ${Math.max(1, task.requiredPhotoCount)} required` : ' uploaded'}<input type="file" multiple accept="image/jpeg,image/png,image/webp" onChange={(event) => setFiles(Array.from(event.target.files ?? []))} /></label>
      <button className="secondary-button" disabled={!files.length || upload.isPending} onClick={() => upload.mutate()}>Upload photos</button>
      <SlideConfirm label="Complete task" busy={complete.isPending} disabled={task.checklists.some((item) => item.isRequired && !checked.includes(item.id)) || (task.photoRequired && photos < Math.max(1, task.requiredPhotoCount))} onConfirm={() => complete.mutate()} />
    </>}
  </article>
}

export function EmployeeTasks({ shopId, userId }: { shopId: string; userId: string }) {
  const query = useQuery({ queryKey: ['employee-tasks', shopId], queryFn: () => apiClient<Task[]>(`/api/tasks/${shopId}`) })
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 15000)
    return () => window.clearInterval(interval)
  }, [])
  return <><PageHeader title="My tasks" /><LoadState loading={query.isLoading} error={query.error} empty={!query.data?.length} emptyMessage="No assigned tasks.">
    {query.data?.map((task) => <TaskCard key={task.id} task={task} shopId={shopId} userId={userId} now={now} />)}
  </LoadState></>
}
