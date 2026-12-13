import {
  flipDirection,
  nextSort,
  type SortDirection,
  type SortState,
} from '@/utils/sort';
import { useCallback, useState } from 'react';

/** The sort of a list page: a field and a direction, set from a select, a toggle or a header. */
export function useListSort<F extends string>(
  initialField: F,
  initialDirection: SortDirection,
) {
  const [sort, setSort] = useState<SortState<F>>({
    field: initialField,
    direction: initialDirection,
  });
  /** A sort select: another field, same direction. */
  const setField = useCallback(
    (field: F) => setSort((prev) => ({ ...prev, field })),
    [],
  );
  /** The direction toggle. */
  const toggleDirection = useCallback(
    () =>
      setSort((prev) => ({
        ...prev,
        direction: flipDirection(prev.direction),
      })),
    [],
  );
  /** A sortable column header (`nextSort`). */
  const sortBy = useCallback(
    (field: F) => setSort((prev) => nextSort(prev, field)),
    [],
  );
  return { ...sort, setField, toggleDirection, sortBy };
}
