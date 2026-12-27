"use client"

import { useState, useEffect } from "react"
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetFooter } from "@/components/ui/sheet"
import { Button } from "@/components/ui/button"
import { cn } from "@trainingai/shared/utils"
import { toast } from "sonner"
import { todayInTz, todayMidnightUtc, toAestDay } from "@trainingai/shared/date-utils"
import { useUserTimezone } from "@/components/shell/user-timezone-provider"
import { getLocalStore } from "@/lib/local-store"
import { invalidateBodyMetricWrite } from "@/lib/cache-groups"
import { pushThenRevalidate } from "@/lib/local-store/push-then-revalidate"
import type { BodyMetaRow } from "@/app/api/body-metadata/route"
import { metricBoundError } from "@/components/health/metric-bounds"
import { withIndoorSteps } from '@trainingai/shared/health/activity-steps'

export type LogField = "weightKg" | "steps" | "bodyFat";

export interface LogState {
  field: LogField;
  label: string;
  unit: string;
  step: number;
  value: string;
  /** #5238: the devices' step count behind `value`, when it is known. */
  deviceSteps?: number | null;
}

interface MetricLogSheetProps {
  logState: LogState | null
  userId?: string
  onClose: () => void
  onSaved: (freshMeta: BodyMetaRow | null) => void
}

export function MetricLogSheet({ logState, userId, onClose, onSaved }: MetricLogSheetProps) {
  const [value, setValue] = useState("")
  const [saving, setSaving] = useState(false)
  const tz = useUserTimezone()

  useEffect(() => {
    setValue(logState?.value ?? "")
  }, [logState])

  // Q-321: the SAME bounds the server enforces, asked at the keyboard. The old check was
  // `valueNum <= 0`, which let a 5,000 kg weight through to be discarded three layers later —
  // and rejected a legitimate 0 steps, since `STEPS_MIN` is 0.
  const error = logState ? metricBoundError(logState.field, value) : null

  const handleSave = async () => {
    if (!logState || value.trim() === "") return
    // Never queue a value the server will drop. The Save button is already disabled for this, but
    // the guard is what makes "never queue it" true rather than merely hard to reach.
    if (metricBoundError(logState.field, value)) return
    // #5238: saving the count the sheet was filled with is not typing one.
    if (logState.field === 'steps' && parseFloat(value) === parseFloat(logState.value)) return onClose()
    const typedAgainst: Record<string, number> = logState.field === 'steps' && logState.deviceSteps != null
      ? { stepsDevice: logState.deviceSteps } : {}
    setSaving(true)
    try {
      const date = todayInTz(tz)
      const numVal = parseFloat(value)
      // Map health-content field names to LocalBodyMetric field names
      const fieldMap: Record<string, keyof Pick<import('@/lib/local-store/types').LocalBodyMetric, 'weightKg' | 'bodyFatPct' | 'steps'>> = {
        weightKg: 'weightKg',
        bodyFat:  'bodyFatPct',
        steps:    'steps',
      }
      const localField = fieldMap[logState.field]
      const store = userId ? getLocalStore(userId) : null
      let savedLocally = false
      if (store && localField) {
        try {
          const leanPayload: Record<string, number | null> = { [localField]: numVal, ...typedAgainst }
          await store.upsertBodyMetric({
            date,
            weightKg:         localField === 'weightKg'   ? numVal : null,
            bodyFatPct:       localField === 'bodyFatPct' ? numVal : null,
            steps:            localField === 'steps'       ? numVal : null,
            calories:         null,
            proteinG:         null,
            carbsG:           null,
            fatG:             null,
            waterMl:          null,
            restingHeartRate: null,
            hrvMs:            null,
            spo2Pct:          null,
            distanceKm:       null,
            waistCm:          null,
            chestCm:          null,
            armCm:            null,
            thighCm:          null,
            hipCm:            null,
            neckCm:           null,
            skeletalMusclePct:  null,
            fatFreeMassKg:      null,
            subcutaneousFatPct: null,
            visceralFatIndex:   null,
            bodyWaterPct:       null,
            muscleMassKg:       null,
            boneMassKg:         null,
            proteinPct:         null,
            bmrKcal:            null,
            metabolicAge:       null,
            updatedAt:        new Date().toISOString(),
            deletedAt:        null,
            syncStatus:       'pending',
          })
          await store.queueMutation({ userId: userId!, domain: 'body_metrics', date, payload: leanPayload })
          // RV-108. Measured on the S25: this branch cleared 3 of 202 cached keys, because the only
          // invalidation was the consumer's — and `onSaved` with a fresh row takes its readiness
          // arm, so the body-metric keys were never evicted at all. Recovery was TTL expiry.
          //
          // Both halves, as `water-log-sheet.tsx` does: immediately so THIS device repaints, and
          // again once the server has the row, because an offline write's push never resolves
          // usefully and a push-only invalidation would repaint nothing.
          pushThenRevalidate(userId!, invalidateBodyMetricWrite)
          invalidateBodyMetricWrite().catch(() => {})
          toast.success(`${logState.label} saved`)
          onClose()
          const cutoff = new Date(todayMidnightUtc(tz).getTime() - 30 * 24 * 60 * 60 * 1000)
          const fresh = await store.getBodyMetrics(toAestDay(cutoff, tz))
          const todayMeta = fresh.find(r => r.date === date) ?? null
          // #3095: the rebuilt row folds today's treadmill steps, as the route's does.
          const todayActivities = (await store.getActivityLogs(date)).filter(a => !a.deletedAt && a.date === date)
          onSaved(todayMeta ? withIndoorSteps({
            date:             todayMeta.date,
            weightKg:         todayMeta.weightKg,
            bodyFat:          todayMeta.bodyFatPct,
            calories:         todayMeta.calories,
            protein:          todayMeta.proteinG,
            carb:             todayMeta.carbsG,
            fat:              todayMeta.fatG,
            steps:            todayMeta.steps,
            distanceKm:       null,
            restingHeartRate: todayMeta.restingHeartRate,
            hrvMs:            todayMeta.hrvMs,
            spo2Pct:          todayMeta.spo2Pct,
            waterMl:          todayMeta.waterMl,
            waistCm:          todayMeta.waistCm,
            chestCm:          todayMeta.chestCm,
            armCm:            todayMeta.armCm,
            thighCm:          todayMeta.thighCm,
            hipCm:            todayMeta.hipCm,
            neckCm:           todayMeta.neckCm,
            skeletalMusclePct:  todayMeta.skeletalMusclePct,
            fatFreeMassKg:      todayMeta.fatFreeMassKg,
            subcutaneousFatPct: todayMeta.subcutaneousFatPct,
            visceralFatIndex:   todayMeta.visceralFatIndex,
            bodyWaterPct:       todayMeta.bodyWaterPct,
            muscleMassKg:       todayMeta.muscleMassKg,
            boneMassKg:         todayMeta.boneMassKg,
            proteinPct:         todayMeta.proteinPct,
            bmrKcal:            todayMeta.bmrKcal,
            metabolicAge:       todayMeta.metabolicAge,
          }, todayActivities) : null)
          savedLocally = true
        } catch (sqliteErr) {
          console.error('Body metric SQLite write failed, falling back to API:', sqliteErr)
        }
      }
      if (!savedLocally) {
        // Feedback-first (PERF-10): fires synchronously, same as the local-write
        // branch above, instead of waiting on the network round-trip.
        toast.success(`${logState.label} saved`)
        onClose()
        onSaved(null)
        const res = await fetch("/api/body-metadata", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ localDate: date, [logState.field]: numVal, ...typedAgainst }),
        })
        if (!res.ok) throw new Error()
      }
    } catch { toast.error("Failed to save") }
    finally { setSaving(false) }
  }

  return (
    <Sheet open={!!logState} onOpenChange={open => { if (!open) onClose() }}>
      <SheetContent side="bottom" className="rounded-t-2xl">
        <SheetHeader>
          <SheetTitle>Log {logState?.label}</SheetTitle>
        </SheetHeader>
        <div className="px-4 pb-2 space-y-4">
          <div className="flex items-center gap-3">
            <input
              type="number" enterKeyHint="done"
              step={logState?.step}
              min={0}
              value={value}
              onChange={e => setValue(e.target.value)}
              aria-invalid={!!error}
              className={cn(
                "flex-1 rounded-xl border bg-background px-4 py-3 text-lg font-bold tabular-nums",
                error && "border-destructive",
              )}
              autoFocus
            />
            <span className="text-sm text-muted-foreground">{logState?.unit}</span>
          </div>
          {error && (
            <p role="alert" className="text-xs text-destructive">{error}</p>
          )}
        </div>
        <SheetFooter className="flex-row gap-3 px-4">
          <Button variant="outline" className="flex-1" onClick={onClose}>Cancel</Button>
          <Button className="flex-1" disabled={saving || !value || !!error} onClick={handleSave}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
