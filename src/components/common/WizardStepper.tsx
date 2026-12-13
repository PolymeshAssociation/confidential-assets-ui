import { useCompactStepper } from '@/hooks/useCompactStepper';
import type { StepperProps } from '@mantine/core';
import { Stepper } from '@mantine/core';
import type { Ref } from 'react';

/**
 * The dialogs' stepper: small, and on a phone extra small with tight separators
 * (`useCompactStepper`). A vertical stepper takes the sizes only. A dialog that shortens its
 * step labels on a phone reads `narrow` from `useCompactStepper` itself.
 */
export function WizardStepper(
  props: StepperProps & { ref?: Ref<HTMLDivElement> },
) {
  const { stepperProps } = useCompactStepper();
  const sizing =
    props.orientation === 'vertical'
      ? { size: stepperProps.size }
      : stepperProps;
  return <Stepper {...sizing} {...props} />;
}

WizardStepper.Step = Stepper.Step;
WizardStepper.Completed = Stepper.Completed;
