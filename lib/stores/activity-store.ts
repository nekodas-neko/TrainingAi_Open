import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import type { ActivityMode, ActivityDraftSummary } from '@/components/activity/types'
import type { RoutePoint } from '@/lib/activity/route-encoding'
import type { CadenceSummary } from '@trainingai/shared/health/cadence'
import { stepsEstimateIfCovered } from '@trainingai/shared/health/cadence-coverage'
import { summariseRoute } from '@trainingai/shared/activity/route-summary'
import { debouncedLocalStorage } from '@/lib/stores/debounced-storage'
import { haversineDistanceKm, computeAvgPaceSecPerKm } from '@/lib/activity/activity-metrics'

// Exported because `reconcileRehydratedActivity` and `clearActivitySetup` take it — an exported
// function whose parameter type is private cannot be called from anywhere that has to name it.
export interface ActivityState {
  activitySessionId: string
  activityType: string | null
  activityLabel: string
  activityIcon: string
  isDistanceBased: boolean
  title: string
  mode: ActivityMode
  isPaused: boolean

  startMs: number | null
  endMs: number | null
  pauseStartMs: number | null
  accumulatedPauseMs: number

  rawPoints: RoutePoint[]
  distanceKm: number
  currentPaceSecPerKm: number | null

  draftSummary: ActivityDraftSummary | null
}

interface ActivityActions {
  startActivity: (typeId: string, label: string, icon: string, isDistanceBased: boolean) => void
  /** RV-166 — a session that already happened, straight to the summary for confirmation. */
  logCompletedActivity: (typeId: string, label: string, icon: string, durationMin: number) => void
  setTitle: (title: string) => void
  begin: () => void
  pause: () => void
  resume: () => void
  appendPoint: (point: RoutePoint) => void
  finish: (cadence?: CadenceSummary | null) => void
  resetSession: () => void
}

export type ActivityStore = ActivityState & ActivityActions

/** Mirrors `isGuidedWalkActive`/`isWorkoutActive` — true whenever a run/activity is
 *  mid-flight, so nav-away guards (bottom nav, hardware back) all agree on one check. */
export function isActivityActive(state: { mode: ActivityMode }): boolean {
  return state.mode === 'active'
}

// A mode:'active' session older than this on rehydrate is abandoned, not resumable — see the
// onRehydrateStorage comment below.
const MAX_ACTIVE_RECOVERY_MS = 12 * 60 * 60 * 1000

const INITIAL_STATE: ActivityState = {
  activitySessionId: '',
  activityType: null,
  activityLabel: '',
  activityIcon: '',
  isDistanceBased: false,
  title: '',
  mode: 'pre',
  isPaused: false,
  startMs: null,
  endMs: null,
  pauseStartMs: null,
  accumulatedPauseMs: 0,
  rawPoints: [],
  distanceKm: 0,
  currentPaceSecPerKm: null,
  draftSummary: null,
}

/**
 * The setup a `pre` screen would arm itself from (BF-108).
 *
 * **Demoting a session to `pre` without this is what put a finished walk's name on a Start button.**
 * Both branches below already reset `mode`, and both left `activityType` and `title` behind — so
 * `/activity` rendered `PreActivityScreen`, pre-armed and titled from an activity that was over.
 * The owner met it after a guided walk: *"after closing it - it still opens with the activity naming
 * screen"*. With the type cleared, `activity-screen.tsx` falls to `SelectActivityTypeScreen` instead.
 *
 * **The completion path was never the gap, and the entry said it was.** `done-activity-screen.tsx`
 * calls `resetSession()` on both save paths and `pre-activity-screen.tsx` calls it on Back, so a
 * saved or cancelled activity already leaves clean state. What survives is a session **abandoned**
 * before saving — reached `done` and killed, or left `active` past the 12-hour recovery bound.
 *
 * **It only ever runs on a session being demoted to `pre`**, which is what keeps Q-450 intact: a live
 * `active` session inside the bound is untouched and keeps its type, so it still returns to its own
 * screen rather than being thrown back to a picker that would drop the recording.
 */
export function clearActivitySetup(state: ActivityState): void {
  state.activityType = null
  state.activityLabel = ''
  state.activityIcon = ''
  state.isDistanceBased = false
  state.title = ''
}

/**
 * What a rehydrated activity session is allowed to look like (BF-108, Q-450, and the runaway timer).
 *
 * **Exported so it can be driven directly.** It used to be an anonymous body inside
 * `onRehydrateStorage`, which `persist` does not expose — so a test could only mirror it, and a
 * mirror that drifts is a test of itself.
 *
 * Three rules, each from an observed failure:
 * - **`done` never survives a reload.** Restoring it verbatim days later, with a stale
 *   `draftSummary`, is the phantom-done-screen bug.
 * - **An `active` session past the recovery bound is abandoned, not resumable.** Without this the
 *   elapsed timer runs for as long as the store sits on disk — a Run review once showed 25,723.2
 *   minutes for a 0.51 km route, an 18-day-old session.
 * - **Anything demoted to `pre` loses its setup.** Otherwise `activityType` and `title` survive and
 *   `/activity` renders a Start button titled from an activity that is over (BF-108).
 *
 * **A live `active` session inside the bound is untouched**, which is Q-450: it must keep its type so
 * it returns to its own screen rather than a picker that would drop the recording.
 */
export function reconcileRehydratedActivity(state: ActivityState): void {
  if (state.mode === 'done') {
    state.mode = 'pre'
    state.draftSummary = null
    clearActivitySetup(state)
  }
  if (state.mode === 'active' && state.startMs != null && Date.now() - state.startMs > MAX_ACTIVE_RECOVERY_MS) {
    state.mode = 'pre'
    state.startMs = null
    state.rawPoints = []
    clearActivitySetup(state)
  }
}

const PERSIST_DEBOUNCE_MS = 2000

export const useActivityStore = create<ActivityStore>()(
  persist(
    (set, get) => ({
      ...INITIAL_STATE,

      startActivity: (typeId, label, icon, isDistanceBased) => set({
        ...INITIAL_STATE,
        activitySessionId: crypto.randomUUID(),
        activityType: typeId,
        activityLabel: label,
        activityIcon: icon,
        isDistanceBased,
        title: label,
        mode: 'pre',
      }),


      // RV-166. A treadmill walk the owner already did: arm the session as FINISHED so it lands on
      // the done screen with the minutes filled in, and the one activity-log writer in
      // `done-activity-screen` still does the saving. A second writer for "just log it" would be a
      // third copy of the offline-first write contract, which is the rule this avoids.
      logCompletedActivity: (typeId, label, icon, durationMin) => {
        const endMs = Date.now()
        set({
          ...INITIAL_STATE,
          activitySessionId: crypto.randomUUID(),
          activityType: typeId,
          activityLabel: label,
          activityIcon: icon,
          isDistanceBased: false,
          title: label,
          mode: 'done',
          startMs: endMs - durationMin * 60000,
          endMs,
          draftSummary: { durationMin },
        })
      },

      setTitle: (title) => set({ title }),

      begin: () => set({ mode: 'active', startMs: Date.now() }),

      pause: () => set({ isPaused: true, pauseStartMs: Date.now() }),

      resume: () => set((s) => ({
        isPaused: false,
        pauseStartMs: null,
        accumulatedPauseMs: s.accumulatedPauseMs + (s.pauseStartMs ? Date.now() - s.pauseStartMs : 0),
      })),

      appendPoint: (point) => set((s) => {
        const rawPoints = [...s.rawPoints, point]
        const prevPoint = s.rawPoints[s.rawPoints.length - 1]
        const distanceKm = prevPoint ? s.distanceKm + haversineDistanceKm(prevPoint, point) : s.distanceKm
        const activeMs = s.startMs ? Date.now() - s.startMs - s.accumulatedPauseMs : 0
        return {
          rawPoints,
          distanceKm,
          currentPaceSecPerKm: computeAvgPaceSecPerKm(distanceKm, activeMs / 1000) ?? null,
        }
      }),

      finish: (cadence) => {
        const s = get()
        const endMs = Date.now()
        // A finish while paused ends the pause too, so the paused minutes count in neither the
        // duration nor the pace — TrainingAi Preview's finish works the same way.
        const pausedMs = s.accumulatedPauseMs + (s.isPaused && s.pauseStartMs ? endMs - s.pauseStartMs : 0)
        const activeMs = (s.startMs ? endMs - s.startMs : 0) - pausedMs
        const durationMin = Math.round((activeMs / 60000) * 10) / 10

        let draftSummary: ActivityDraftSummary = { durationMin }

        // Average pace is over active time, the same seconds as the saved duration (#3092). It used
        // to be the span from the first GPS fix to the last, which keeps running through a pause,
        // so a 10-minute pause added 10 minutes to the pace. Splits and the pace series stay on fix
        // time: they are per-stretch, and a pause sits between their stretches.
        const route = s.isDistanceBased ? summariseRoute(s.rawPoints, activeMs / 1000, { smooth: false }) : null
        if (route) draftSummary = { ...draftSummary, ...route }

        // Cadence is measured, not derived from the route, so it applies to every
        // foot-based activity - including the treadmill, which has no GPS at all.
        if (cadence?.avgSpm != null) {
          draftSummary = {
            ...draftSummary,
            cadenceSpm: cadence.avgSpm,
            cadenceSeries: cadence.series,
            cadenceSource: cadence.source ?? undefined,
            // Integrated at summarise time from strap readings only (Q-230) — carried here so the
            // done screen can save it without re-deriving from the binned series, which has lost
            // the per-reading source by then.
            //
            // RV-167: dropped when the series covers too little of the activity. The defect was
            // measured on a guided walk, but this is the same integration off the same tracker, so
            // it is the same bug on the manual screen rather than a second one.
            cadenceStepsEstimate: stepsEstimateIfCovered(cadence, activeMs / 1000) ?? undefined,
          }
        }

        set({ mode: 'done', endMs, draftSummary })
      },

      resetSession: () => set({ ...INITIAL_STATE }),
    }),
    {
      name: 'ta_activity_state',
      storage: createJSONStorage(() => debouncedLocalStorage(PERSIST_DEBOUNCE_MS)),
      onRehydrateStorage: () => (state) => {
        if (state) reconcileRehydratedActivity(state)
      },
    }
  )
)
