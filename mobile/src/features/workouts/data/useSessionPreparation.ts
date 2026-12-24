import { useEffect, useRef, useState } from 'react';
import { readDurationPreset, type DurationPreset } from '@trainingai/shared/workout/duration-model';
import {
  hidePrescriptionAgedOutOnScreen,
  prescribedDeloadDefault,
} from '@trainingai/shared/ai-periodization/prescription-expiry';
import { readSessionResponse, type SessionPreview } from '../catalog';
import { DELOAD_FAILED, deloadChoice, homeFullSession, type HomeBreakAnswer } from './deload-choice';
import { prepareSession, type SessionStartOptions } from '../logging/session-options';
import { useWorkoutResource, useWorkoutResources } from './WorkoutDataProvider';
import { periodizationSpec, sessionPreparationSpec } from './models';
import { useWorkoutAction } from './useWorkoutAction';
import { failureNotice } from '../../../core/reporting/index.ts';

export function useSessionPreparation(
  session: SessionPreview | undefined,
  programId: string | undefined,
  ai: boolean,
  initialFullOverride = false,
  /** #5090: Home's answer today, and what the phone knows that an answer must not undo. */
  home?: HomeBreakAnswer,
) {
  const resources = useWorkoutResources();
  const [deload, setDeload] = useState(false);
  const chosen = useRef(false);
  // The screen's own Deload control, once tapped: it wins over the plan and over Home's answer.
  const [tap, setTap] = useState<boolean>();
  const [duration, setDuration] = useState<DurationPreset | undefined>();
  const [reverted, setReverted] = useState<string[]>([]);
  // Which ask for the deload has had its read finish; `ask` moves on each tap, so a second tap waits too.
  const [ask, setAsk] = useState(0);
  const [settled, setSettled] = useState('');
  const action = useWorkoutAction();
  const state = useWorkoutResource(
    periodizationSpec(session?.id ?? 'missing'),
    !!session && ai,
  );
  // Two reads, never one keyed by the choice: the full plan is always there to fall back to, and the
  // deload's own rows are drawn only once they have arrived (#4104).
  const fullSpec = sessionPreparationSpec(session?.id ?? 'missing');
  const deloadSpec = sessionPreparationSpec(session?.id ?? 'missing', true);
  const current = useWorkoutResource(fullSpec, !!session);
  // #3716: an aged-out prescription is not the plan. It is never the card, the Deload default or
  // something to Accept; opening the session (the workout-data read above) regenerates it. Read
  // from the expiry too, because production does not send `prescriptionAgedOut` and a saved
  // response can outlive the prescription it holds.
  const stored = state.data?.state;
  const prescribedState = stored ? hidePrescriptionAgedOutOnScreen(stored) : stored;
  let parseError: string | null = null;
  const read = (data: typeof current.data) => {
    if (!session || !programId || !data || !resources) {
      return undefined;
    }
    try {
      return {
        ...readSessionResponse(data, resources.connection, programId, session.id),
        durationMinutes: session.durationMinutes,
      };
    } catch (failure) {
      parseError ??= failureNotice(
        'This session changed while loading. Refresh it before starting.',
        failure,
        { apiPath: '/api/workout-data' },
      );
      return undefined;
    }
  };
  const fullRead = read(current.data);
  const prescribed = prescribedState?.prescription;
  // "Lighter session" is the deload. "Full session" says only "not that, and not a whole-session
  // deload already waiting": never a lift eased for soreness or injury, and nothing on a sick day.
  const answer = session && !session.isBaseline && tap === undefined ? home?.choice : undefined;
  const { turnOff, restore } = homeFullSession(
    answer === 'full' && !!prescribed?.deload && !home?.sick,
    (fullRead ?? session)?.exercises ?? [],
    prescribed?.exercises ?? [],
    home?.protectedMuscles ?? [],
  );
  const requested = tap ?? (answer === 'lighter' ? true : turnOff ? false : deload);
  const deloadCurrent = useWorkoutResource(deloadSpec, !!session && requested);
  useEffect(() => {
    chosen.current = initialFullOverride;
    setTap(undefined);
    setDeload(false);
    setDuration(undefined);
    setReverted([]);
  }, [session?.id, initialFullOverride]);
  useEffect(() => {
    const raw = state.data?.state;
    setDuration(
      readDurationPreset(
        (raw ? hidePrescriptionAgedOutOnScreen(raw) : raw)?.prescription?.durationPreset,
      ),
    );
    // Yesterday's illness deload is not pre-selected once it has aged out (#3716).
    const adopted = prescribedDeloadDefault(raw);
    if (!chosen.current && adopted !== undefined) {
      setDeload(adopted);
    }
  }, [state.data]);
  const deloadRead = requested ? read(deloadCurrent.data) : undefined;
  // A prescribed deload already arrives deloaded on the full read; a deload the lifter picks needs
  // its own read. Either way it is the lifter's deload only once its rows are deloaded.
  const deloadSource = deloadRead ?? (prescribed?.deload ? fullRead : undefined);
  // Until the read asked for has finished, the resource can still show an earlier look at the phone's
  // own copy (nothing there, nothing loading), which is not a failure.
  const asking = `${session?.id}:${ask}`;
  useEffect(() => {
    if (!requested) {
      setSettled('');
      return;
    }
    let live = true;
    // The same request the view's own effect started, or an answer already held.
    void resources?.load(sessionPreparationSpec(session?.id ?? 'missing', true)).finally(() => {
      if (live) setSettled(asking);
    });
    return () => {
      live = false;
    };
  }, [resources, session?.id, asking, requested]);
  const choice = deloadChoice({
    requested,
    prescribedDeload: !!prescribed?.deload,
    deloadRows: deloadRead?.exercises,
    fullRows: fullRead?.exercises,
    read:
      settled === asking
        ? deloadCurrent
        : { connected: deloadCurrent.connected, loading: true, refreshing: false, error: null },
  });
  const deloadReady = choice.ready;
  const deloadStatus = choice.status;
  let prepared = deloadReady ? deloadSource : (fullRead ?? session);
  const options: SessionStartOptions = {
    aiDeload: deloadReady,
    fullOverride:
      !deloadReady &&
      (initialFullOverride ||
        (chosen.current &&
          !!(prescribed?.deload || prepared?.exercises.some((exercise) => exercise.deloaded)))),
    revertedExerciseIds: restore.length ? [...new Set([...reverted, ...restore])] : reverted,
    durationPreset: duration,
  };
  // #3330: the list as the server sent it, before Full puts weights back.
  const asSent = prepared?.exercises ?? [];
  if (prepared) {
    prepared = prepareSession(prepared, options);
  }
  async function update(
    action: 'accept' | 'dismiss' | 'prescribe' | 'transition',
    body: Record<string, unknown> = {},
  ) {
    if (!session || !resources) {
      throw new Error('Sign in to change the prescription.');
    }
    const path = `/api/ai-periodization/session/${session.id}/${action === 'accept' || action === 'dismiss' ? 'respond' : action}`;
    await resources.write(
      'POST',
      path,
      action === 'accept' || action === 'dismiss' ? { action } : body,
      ['/api/workout-data', '/api/ai-periodization', '/api/next-session'],
    );
    await Promise.all([
      resources.load(fullSpec, true),
      requested ? resources.load(deloadSpec, true) : Promise.resolve(),
      resources.load(periodizationSpec(session.id), true),
    ]);
  }
  return {
    session: prepared,
    asSent,
    state,
    /** The session's prescription state as the screen may use it: aged out → no prescription. */
    prescribedState,
    /** #4258: the stored plan sets today's load; undefined from an older server or while it is aged out. */
    aiDrivesLoad: prescribedState?.prescription ? state.data?.aiDrivesLoad : undefined,
    current,
    options,
    parseError,
    duration,
    /** The deload is what is drawn: it was chosen and its rows have loaded. */
    deload: deloadReady,
    /** A deload the lifter asked for that has not loaded yet: show the link busy. */
    deloadLoading: deloadStatus === 'loading',
    /** Why a deload the lifter asked for is not on screen; null otherwise. A later good read clears it. */
    deloadFailure: deloadStatus === 'failed' ? DELOAD_FAILED : null,
    reverted,
    action,
    budget: session?.budgetMinutes ?? 60,
    chooseDeload: (value: boolean) => {
      chosen.current = true;
      if (value && !deloadReady) {
        if (deloadCurrent.error || (!deloadCurrent.data && !deloadCurrent.loading)) {
          deloadCurrent.refresh();
        }
        setAsk((count) => count + 1);
      }
      setTap(value);
      setDeload(value);
    },
    setDuration: async (value: DurationPreset) => {
      await update('prescribe', { durationPreset: value });
      setDuration(value);
    },
    regenerate: () => update('prescribe', { durationPreset: duration ?? 'standard' }),
    respond: (action: 'accept' | 'dismiss') => update(action),
    transition: async (newPhase: string, force = false) => {
      await update('transition', { newPhase, force });
      await update('prescribe', { durationPreset: duration ?? 'standard' });
    },
    toggleRevert: (id: string) =>
      setReverted(
        reverted.includes(id) ? reverted.filter((value) => value !== id) : [...reverted, id],
      ),
    refresh: () => {
      current.refresh();
      if (requested) {
        deloadCurrent.refresh();
      }
      state.refresh();
    },
  };
}
