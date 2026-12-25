import { plural } from '@trainingai/shared/format/plural';
import { memo, useCallback, useMemo, useState } from 'react';
import { FlatList, View } from 'react-native';
import {
  AppText,
  Card,
  IconButton,
  ListRow,
  MuscleMap,
  Picker,
  Sheet,
  Stack,
  TextField,
} from '../../../shared/ui';
import { useTheme } from '../../../shared/theme/ThemeProvider';
import { WorkoutLayout } from '../components/WorkoutLayout';
import { ResourceStatus } from '../components/ResourceStatus';
import { ExerciseHeading } from '../components/ExerciseHeading';
import { ExerciseHistory } from '../components/ExerciseHistory';
import { useWorkoutResource } from '../data/WorkoutDataProvider';
import { librarySpec, type LibraryExercise } from '../data/models';
import { useLastSetLines } from '../data/useLastSetLines';

/** One row; it re-renders only when its exercise changes, since `onOpen` is the same function. */
const ExerciseRow = memo(function ExerciseRow({
  exercise,
  last,
  onOpen,
}: {
  exercise: LibraryExercise;
  last: string;
  onOpen: (id: string) => void;
}) {
  return (
    <ListRow
      title={exercise.name}
      subtitle={`${exercise.muscles
        .filter((item) => item.role === 'main')
        .map((item) => item.muscle)
        .join(', ')} · ${exercise.equipment.join(', ')}${last.startsWith('Last:') ? '' : `\n${last}`}`}
      highlight={last.startsWith('Last:') ? last : undefined}
      onPress={() => onOpen(exercise.id)}
    />
  );
});
const keyOf = (exercise: LibraryExercise) => exercise.id;

export function ExerciseLibraryScreen({
  onBack,
  onPick,
}: {
  onBack: () => void;
  /** #5102: the library as a picker: a row adds that lift, in place of opening its details. */
  onPick?: (exercise: LibraryExercise) => void;
}) {
  const state = useWorkoutResource(librarySpec);
  const { theme } = useTheme();
  const [search, setSearch] = useState('');
  const [equipment, setEquipment] = useState('all');
  const [muscle, setMuscle] = useState('all');
  const [selected, setSelected] = useState<LibraryExercise | null>(null);
  const library = state.data?.exercises;
  const lineFor = useLastSetLines(library, selected?.name);
  const equipmentOptions = useMemo(
    () => [
      { value: 'all', label: 'All' },
      ...[...new Set(library?.flatMap((exercise) => exercise.equipment) ?? [])].map(
        (value) => ({ value, label: value }),
      ),
    ],
    [library],
  );
  const muscleOptions = useMemo(
    () => [
      { value: 'all', label: 'All' },
      ...[
        ...new Set(
          library?.flatMap((exercise) => exercise.muscles.map((item) => item.muscle)) ?? [],
        ),
      ]
        .sort()
        .map((value) => ({ value, label: value })),
    ],
    [library],
  );
  const byId = useMemo(() => new Map(library?.map((exercise) => [exercise.id, exercise])), [library]);
  const open = useCallback(
    (id: string) => {
      const exercise = byId.get(id);
      if (exercise && onPick) onPick(exercise);
      else setSelected(exercise ?? null);
    },
    [byId, onPick],
  );
  const renderRow = useCallback(
    ({ item }: { item: LibraryExercise }) => <ExerciseRow exercise={item} last={lineFor(item)} onOpen={open} />,
    [open, lineFor],
  );
  const exercises = (state.data?.exercises ?? []).filter(
    (exercise) =>
      !exercise.mergedInto &&
      exercise.name.toLowerCase().includes(search.toLowerCase()) &&
      (equipment === 'all' || exercise.equipment.includes(equipment)) &&
      (muscle === 'all' || exercise.muscles.some((item) => item.muscle === muscle)),
  );
  return (
    <WorkoutLayout
      title={onPick ? 'Add a lift' : 'Exercise library'}
      onBack={onBack}
      scroll={false}
      actions={
        <IconButton
          icon="refresh"
          label="Refresh exercises"
          busy={state.refreshing}
          onPress={state.refresh}
        />
      }
    >
      <FlatList
        data={exercises}
        keyExtractor={keyOf}
        renderItem={renderRow}
        initialNumToRender={16}
        maxToRenderPerBatch={20}
        windowSize={5}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: theme.spacing.lg,
          paddingBottom: theme.spacing.md,
          gap: theme.spacing.md,
        }}
        ListHeaderComponent={
          <Stack gap="md">
            <ResourceStatus state={state} refresh={state.refresh} />
            <TextField label="Search exercises" value={search} onChangeText={setSearch} />
            <Stack direction="row">
              <View style={{ flex: 1, minWidth: 0 }}>
                <Picker
                  label="Equipment"
                  value={equipment}
                  options={equipmentOptions}
                  onChange={setEquipment}
                />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Picker
                  label="Muscle"
                  value={muscle}
                  options={muscleOptions}
                  onChange={setMuscle}
                />
              </View>
            </Stack>
            <AppText variant="caption" tone="muted">
              {plural(exercises.length, 'exercise', 'exercises')}
            </AppText>
          </Stack>
        }
      />
      <Sheet
        visible={selected !== null}
        title={selected?.name ?? 'Exercise'}
        onClose={() => setSelected(null)}
      >
        {selected && (
          <>
            <ExerciseHeading name={selected.name} />
            <Card>
              <AppText variant="caption" tone="muted">
                {selected.exerciseType === 'bodyweight' ? 'Bodyweight' : 'Weighted'} ·{' '}
                {selected.equipment.join(', ')}
              </AppText>
              {selected.instructions && <AppText>{selected.instructions}</AppText>}
            </Card>
            <Stack style={{ height: theme.sizes.timerRing * 2 }}>
              <MuscleMap assignments={selected.muscles} />
            </Stack>
            <ExerciseHistory name={selected.name} />
          </>
        )}
      </Sheet>
    </WorkoutLayout>
  );
}
