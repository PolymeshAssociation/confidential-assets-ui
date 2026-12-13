import type { SingleFlight } from '@/utils/singleFlight';
import { createSingleFlight } from '@/utils/singleFlight';
import { useEffect, useState } from 'react';

/** A `SingleFlight` for the component's life: the running call is aborted on unmount. */
export function useSingleFlight(): SingleFlight {
  const [flight] = useState(createSingleFlight);
  useEffect(() => () => flight.cancel(), [flight]);
  return flight;
}
