"use client";

import { useState } from "react";
import { useUserTimezone } from "@/components/shell/user-timezone-provider";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { toast } from "sonner";
import { PlusIcon, GripVerticalIcon, ClockIcon } from "lucide-react";
import type { Supplement, SupplementWithStatus } from "@trainingai/shared/types/supplement";
import { getLocalStore } from "@/lib/local-store";
import { pushThenRevalidate } from "@/lib/local-store/push-then-revalidate";
import { invalidateSupplements } from "@/lib/cache-groups";
import { cancelSupplementReminder } from "@/lib/supplement-reminders";
import { announceDroppedSupplements } from "@/lib/local-store/deleted-elsewhere-signal";
import { todayInTz } from "@trainingai/shared/date-utils";
import { definitionDose, hasFreeTextBesideAmount } from "@/components/nutrition/definition-dose";

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  supplements: SupplementWithStatus[]
  onChanged: (supplements: SupplementWithStatus[]) => void
  userId?: string
}

export function ManageSupplementsSheet({ open, onOpenChange, supplements, onChanged, userId }: Props) {
  const tz = useUserTimezone();
  const [editTarget, setEditTarget] = useState<Supplement | 'new' | null>(null)
  const [name, setName] = useState('')
  const [dose, setDose] = useState('')
  // BF-112 stage 2. `dose` stays as the free-text line it always was; these are the structured
  // fields the storage has had since 2026-09-01 with nothing able to write them.
  const [amount, setAmount] = useState('')
  const [unit, setUnit] = useState('')
  const [dosePrompt, setDosePrompt] = useState(false)
  const [startedOn, setStartedOn] = useState('')
  const [stoppedOn, setStoppedOn] = useState('')
  const [reminderEnabled, setReminderEnabled] = useState(false)
  const [reminderTime, setReminderTime] = useState('08:00')
  const [saving, setSaving] = useState(false)

  function openNew() {
    setName(''); setDose(''); setReminderEnabled(false); setReminderTime('08:00')
    setAmount(''); setUnit(''); setDosePrompt(false); setStartedOn(''); setStoppedOn('')
    setEditTarget('new')
  }

  function openEdit(s: Supplement) {
    setName(s.name); setDose(s.dose ?? ''); setReminderEnabled(s.reminderEnabled)
    setReminderTime(s.reminderTime ?? '08:00')
    setAmount(s.defaultAmount == null ? '' : String(s.defaultAmount))
    setUnit(s.unit ?? ''); setDosePrompt(s.dosePrompt === true)
    setStartedOn(s.startedOn ?? ''); setStoppedOn(s.stoppedOn ?? '')
    setEditTarget(s)
  }

  async function handleSave() {
    if (!name.trim()) return
    setSaving(true)
    // BF-112: derived once. Four consumers below (the local row, the outbox payload, the optimistic
    // Supplement and the API body) must agree, and a field present in three of them is the shape
    // that ships as "saves but does not persist".
    const parsedAmount = amount.trim() === '' ? null : Number(amount)
    const doseFields = {
      defaultAmount: Number.isFinite(parsedAmount as number) ? parsedAmount : null,
      unit: unit.trim() || null,
      dosePrompt,
      startedOn: startedOn.trim() || null,
      stoppedOn: stoppedOn.trim() || null,
    }
    const store = userId ? getLocalStore(userId) : null
    const isNew = editTarget === 'new'
    const existingId = isNew ? undefined : (editTarget as Supplement).id
    let savedLocally = false
    if (store) {
      try {
        const now = new Date().toISOString()
        const id = existingId ?? crypto.randomUUID()
        const sortOrder = isNew ? supplements.length : (supplements.find(s => s.id === id)?.sortOrder ?? 0)
        const record = {
          id, name: name.trim(),
          dose: dose.trim() || null,
          ...doseFields,
          reminderEnabled,
          reminderTime: reminderEnabled ? reminderTime : null,
          sortOrder,
          active: true,
          updatedAt: now,
        }
        await store.upsertSupplement(record)
        await store.queueMutation({
          userId: userId!,
          domain: 'supplements',
          date: todayInTz(tz),
          payload: { id, name: record.name, dose: record.dose, ...doseFields, reminderEnabled, reminderTime: record.reminderTime, sortOrder, active: true },
        })
        const supplementRecord: Supplement = {
          id, userId: userId!, name: record.name, dose: record.dose,
          ...doseFields,
          reminderEnabled, reminderTime: record.reminderTime,
          sortOrder, active: true, createdAt: now,
        }
        if (isNew) {
          onChanged([...supplements, { ...supplementRecord, loggedToday: false }])
        } else {
          onChanged(supplements.map(s => s.id === id ? { ...supplementRecord, loggedToday: s.loggedToday } : s))
        }
        setEditTarget(null)
        toast.success(isNew ? 'Supplement added' : 'Supplement updated')
        if (!reminderEnabled) cancelSupplementReminder(id).catch(() => {})
        pushThenRevalidate(userId!, invalidateSupplements)
        invalidateSupplements().catch(() => {})
        savedLocally = true
      } catch (sqliteErr) {
        console.error('Supplement SQLite write failed, falling back to API:', sqliteErr)
      } finally {
        if (savedLocally) setSaving(false)
      }
    }
    if (savedLocally) return
    // Web fallback
    try {
      const url = isNew ? '/api/supplements' : `/api/supplements/${existingId}`
      const method = isNew ? 'POST' : 'PATCH'
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          dose: dose.trim() || null,
          ...doseFields,
          reminderEnabled,
          reminderTime: reminderEnabled ? reminderTime : null,
          sortOrder: isNew ? supplements.length : undefined,
        }),
      })
      if (!res.ok) throw new Error()
      const saved: Supplement & { deleted?: boolean } = await res.json()
      if (saved.deleted) {
        dropDeleted(saved.id)
        setEditTarget(null)
        return
      }
      if (isNew) {
        onChanged([...supplements, { ...saved, loggedToday: false }])
      } else {
        onChanged(supplements.map(s => s.id === saved.id ? { ...saved, loggedToday: (supplements.find(x => x.id === saved.id)?.loggedToday ?? false) } : s))
      }
      setEditTarget(null)
      toast.success(isNew ? 'Supplement added' : 'Supplement updated')
      if (!reminderEnabled) cancelSupplementReminder(saved.id).catch(() => {})
      invalidateSupplements().catch(() => {})
    } catch {
      toast.error('Failed to save')
    } finally {
      setSaving(false)
    }
  }

  // #5255: deleted elsewhere since this sheet opened; the server wrote nothing.
  function dropDeleted(id: string) {
    announceDroppedSupplements(new Set([id]), true)
    onChanged(supplements.filter(s => s.id !== id))
  }

  async function handleDelete(id: string) {
    const store = userId ? getLocalStore(userId) : null
    let savedLocally = false
    if (store) {
      try {
        // DV-10: a targeted soft-delete, not an upsert of a rebuilt record. The old form passed
        // only the fields this sheet happens to hold, and `upsertSupplement` writes the rest as
        // null — so deleting blanked `defaultAmount`, `unit`, `startedOn`, `stoppedOn` and
        // `dosePrompt`, and left `deleted_at` unset because the upsert cannot write it.
        await store.deleteSupplement(id)
        await store.queueMutation({
          userId: userId!,
          domain: 'supplements',
          date: todayInTz(tz),
          payload: { id, deleted: true },
        })
        onChanged(supplements.filter(s => s.id !== id))
        setEditTarget(null)
        toast.success('Supplement deleted')
        cancelSupplementReminder(id).catch(() => {})
        pushThenRevalidate(userId!, invalidateSupplements)
        invalidateSupplements().catch(() => {})
        savedLocally = true
      } catch (sqliteErr) {
        console.error('Supplement delete SQLite write failed, falling back to API:', sqliteErr)
      }
    }
    if (savedLocally) return
    try {
      const res = await fetch(`/api/supplements/${id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error()
      onChanged(supplements.filter(s => s.id !== id))
      setEditTarget(null)
      toast.success('Supplement deleted')
      cancelSupplementReminder(id).catch(() => {})
      invalidateSupplements().catch(() => {})
    } catch {
      toast.error('Failed to delete')
    }
  }

  async function toggleActive(s: SupplementWithStatus) {
    const store = userId ? getLocalStore(userId) : null
    let savedLocally = false
    if (store) {
      try {
        const now = new Date().toISOString()
        const updated = { ...s, active: !s.active, updatedAt: now }
        await store.upsertSupplement({
          id: s.id, name: s.name, dose: s.dose ?? null,
          reminderEnabled: s.reminderEnabled, reminderTime: s.reminderTime ?? null,
          sortOrder: s.sortOrder, active: !s.active, updatedAt: now,
        })
        await store.queueMutation({
          userId: userId!,
          domain: 'supplements',
          date: todayInTz(tz),
          payload: { id: s.id, name: s.name, dose: s.dose ?? null, reminderEnabled: s.reminderEnabled, reminderTime: s.reminderTime ?? null, sortOrder: s.sortOrder, active: !s.active },
        })
        onChanged(supplements.map(x => x.id === s.id ? { ...updated, userId: s.userId, createdAt: s.createdAt, loggedToday: s.loggedToday } : x))
        if (s.active) cancelSupplementReminder(s.id).catch(() => {})
        pushThenRevalidate(userId!, invalidateSupplements)
        invalidateSupplements().catch(() => {})
        savedLocally = true
      } catch (sqliteErr) {
        console.error('Supplement toggle SQLite write failed, falling back to API:', sqliteErr)
      }
    }
    if (savedLocally) return
    try {
      const res = await fetch(`/api/supplements/${s.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: !s.active }),
      })
      if (!res.ok) throw new Error()
      const saved: Supplement & { deleted?: boolean } = await res.json()
      if (saved.deleted) {
        dropDeleted(saved.id)
        return
      }
      onChanged(supplements.map(x => x.id === saved.id ? { ...saved, loggedToday: x.loggedToday } : x))
      if (s.active) cancelSupplementReminder(s.id).catch(() => {})
      invalidateSupplements().catch(() => {})
    } catch {
      toast.error('Failed to update')
    }
  }

  if (editTarget !== null) {
    return (
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent side="bottom" className="rounded-t-2xl max-h-[85dvh] flex flex-col">
          <SheetHeader className="border-b border-border/30 pb-3 shrink-0">
            <SheetTitle>{editTarget === 'new' ? 'Add Supplement' : 'Edit Supplement'}</SheetTitle>
          </SheetHeader>
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            <div>
              <p className="text-xs font-semibold text-muted-foreground mb-1.5">Name</p>
              <input
                type="text"
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="e.g. Creatine"
                className="w-full rounded-xl bg-muted/60 border border-border px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>
            {/* OR-104 — the structured pair comes FIRST because it is the dose the app actually
                uses. Reading order was half the defect: a free-text field labelled `Dose` sitting
                above these read as the answer, so the vial strength got typed into it and the app
                went on computing with a number 20x smaller that nothing on screen showed. */}
            <div className="grid grid-cols-[1fr_5rem] gap-2">
              <div>
                <p className="text-xs font-semibold text-muted-foreground mb-1.5">Amount <span className="font-normal">(optional)</span></p>
                <input
                  type="number" enterKeyHint="done"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  value={amount}
                  onChange={e => setAmount(e.target.value)}
                  placeholder="e.g. 5"
                  className="w-full rounded-xl bg-muted/60 border border-border px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>
              <div>
                <p className="text-xs font-semibold text-muted-foreground mb-1.5">Unit</p>
                <input
                  type="text"
                  value={unit}
                  onChange={e => setUnit(e.target.value)}
                  placeholder="mg"
                  className="w-full rounded-xl bg-muted/60 border border-border px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>
            </div>
            <div>
              <p className="text-xs font-semibold text-muted-foreground mb-1.5">
                {amount.trim() ? 'Note' : 'Dose'} <span className="font-normal">(optional)</span>
              </p>
              <input
                type="text"
                value={dose}
                onChange={e => setDose(e.target.value)}
                placeholder={amount.trim() ? 'e.g. with food, morning only' : 'e.g. 5g, 1 capsule'}
                className="w-full rounded-xl bg-muted/60 border border-border px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              />
              {/* Relabelled rather than hidden. Hiding it once an amount exists would strand the
                  text already in it — the live Retatrutide row holds "10mg" there, and a field you
                  cannot see is a field you cannot correct. */}
              {amount.trim() && (
                <p className="mt-1.5 text-[11px] text-muted-foreground">
                  The amount above is the dose. This line is just a note — it is not counted.
                </p>
              )}
            </div>

            <div className="rounded-xl bg-muted/60 border border-border px-4 py-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold">Ask for the amount each time</p>
                <p className="text-xs text-muted-foreground mt-0.5">For a dose that changes — logging asks for the number instead of using the one above</p>
              </div>
              <Switch checked={dosePrompt} onCheckedChange={setDosePrompt} aria-label="Ask for the amount each time" />
            </div>
            <div>
              <p className="text-xs font-semibold text-muted-foreground mb-1.5">Started <span className="font-normal">(optional)</span></p>
              <input
                type="date"
                value={startedOn}
                onChange={e => setStartedOn(e.target.value)}
                className="w-full rounded-xl bg-muted/60 border border-border px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              />
              {/* The plan's §2 presence model: a day before this reads as outside the window rather
                  than as a missed dose. */}
              <p className="text-[11px] text-muted-foreground mt-1">Days before this count as not taking it, rather than as missed.</p>
            </div>
            <div>
              <p className="text-xs font-semibold text-muted-foreground mb-1.5">Stopped <span className="font-normal">(optional)</span></p>
              <input
                type="date"
                value={stoppedOn}
                onChange={e => setStoppedOn(e.target.value)}
                className="w-full rounded-xl bg-muted/60 border border-border px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
              />
              {/* Without the closing end the window never shuts, and every day after stopping reads
                  as a missed dose instead of as outside it — the half of §2 that a start alone
                  cannot express. */}
              <p className="text-[11px] text-muted-foreground mt-1">Days after this count the same way. Leave blank while you are still taking it.</p>
            </div>
            <div className="rounded-xl bg-muted/60 border border-border px-4 py-3 flex items-center justify-between">
              <div>
                <p className="text-sm font-semibold">Daily reminder</p>
                <p className="text-xs text-muted-foreground mt-0.5">Notify me if not logged by this time</p>
              </div>
              <Switch checked={reminderEnabled} onCheckedChange={setReminderEnabled} aria-label="Daily reminder" />
            </div>
            {reminderEnabled && (
              <div>
                <p className="text-xs font-semibold text-muted-foreground mb-1.5">Reminder time</p>
                <input
                  type="time"
                  value={reminderTime}
                  onChange={e => setReminderTime(e.target.value)}
                  className="w-full rounded-xl bg-muted/60 border border-border px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>
            )}
            {editTarget !== 'new' && (
              <Button variant="destructive" className="w-full" onClick={() => handleDelete((editTarget as Supplement).id)}>
                Delete
              </Button>
            )}
          </div>
          <div className="p-4 pt-0 shrink-0 flex gap-2">
            <Button variant="outline" className="flex-1" onClick={() => setEditTarget(null)}>Back</Button>
            <Button className="flex-1" onClick={handleSave} disabled={!name.trim() || saving}>
              {saving ? 'Saving…' : 'Save'}
            </Button>
          </div>
        </SheetContent>
      </Sheet>
    )
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="bottom" className="rounded-t-2xl max-h-[85dvh] flex flex-col">
        <SheetHeader className="border-b border-border/30 pb-3 shrink-0">
          <SheetTitle>Manage Supplements</SheetTitle>
        </SheetHeader>
        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          {supplements.length === 0 && (
            <EmptyState title="No supplements yet. Add one below." />
          )}
          {supplements.map(s => (
            <div key={s.id} className="flex items-center gap-3 rounded-xl bg-muted/60 border border-border px-3 py-3">
              <GripVerticalIcon className="h-4 w-4 text-muted-foreground shrink-0" />
              <button type="button" onClick={() => openEdit(s)} className="flex-1 text-left min-w-0">
                <p className={`text-sm font-medium ${!s.active ? 'line-through text-muted-foreground' : ''}`}>{s.name}</p>
                {/* OR-104 — the structured dose, not the free text. This row was the only place
                    the contradiction showed, and it showed the wrong side of it: `10mg` under the
                    name while the app dosed 0.5 mg. */}
                {definitionDose(s) && <p className="text-xs text-muted-foreground">{definitionDose(s)}</p>}
                {hasFreeTextBesideAmount(s) && (
                  <p className="text-[10px] text-muted-foreground/80">Note: {s.dose}</p>
                )}
                {s.reminderEnabled && s.reminderTime && (
                  <p className="text-[10px] text-muted-foreground flex items-center gap-1">
                    <ClockIcon className="w-3 h-3" /> {s.reminderTime}
                  </p>
                )}
              </button>
              <Switch checked={s.active} onCheckedChange={() => toggleActive(s)} aria-label={s.name} />
            </div>
          ))}
        </div>
        <div className="p-4 pt-0 shrink-0">
          <Button className="w-full" onClick={openNew}>
            <PlusIcon className="h-4 w-4 mr-2" /> Add Supplement
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  )
}
