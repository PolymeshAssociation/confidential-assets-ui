import type { StepperProps } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';

/**
 * Stepper sizing for modals: small, and on a phone extra small with tight separators so three
 * steps stay on one row. `narrow` tells the caller to drop step descriptions and shorten labels.
 */
export function useCompactStepper(): {
  narrow: boolean;
  stepperProps: Pick<StepperProps, 'size' | 'styles'>;
} {
  const narrow = useMediaQuery('(max-width: 36em)') ?? false;
  return {
    narrow,
    stepperProps: narrow
      ? {
          size: 'xs',
          styles: {
            separator: { marginInline: 6, minWidth: 8 },
            stepBody: { marginInlineStart: 6 },
          },
        }
      : { size: 'sm' },
  };
}
