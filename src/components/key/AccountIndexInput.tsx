import { MAX_ACCOUNT_INDEX, isValidAccountIndex } from '@/workers/dartProtocol';
import { Anchor, Collapse, NumberInput, Stack } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import type { ReactNode } from 'react';

interface AccountIndexInputProps {
  value: number | string;
  onChange: (value: number | string) => void;
  disabled?: boolean;
  /** Shown above the account index inside the disclosure. */
  children?: ReactNode;
}

/**
 * The account index (0 to 2^31 - 1), under an "Advanced" disclosure. One
 * recovery phrase holds many accounts: index 0 is the first.
 */
export function AccountIndexInput({
  value,
  onChange,
  disabled,
  children,
}: AccountIndexInputProps) {
  const [opened, { toggle }] = useDisclosure(false);
  // An empty or invalid index disables the form's submit button: say why, and keep the field
  // visible so the reason can be seen.
  const invalid = !isValidAccountIndex(value);
  return (
    <Stack gap="xs">
      <Anchor component="button" type="button" size="sm" onClick={toggle}>
        {opened ? 'Hide advanced options' : 'Advanced options'}
      </Anchor>
      <Collapse in={opened || invalid}>
        <Stack gap="sm">
          {children}
          <NumberInput
            label="Account index"
            description="One recovery phrase holds many accounts. Use 0 for the first. To add the next one later, use Add account on the key's card."
            value={value}
            onChange={onChange}
            min={0}
            max={MAX_ACCOUNT_INDEX}
            allowDecimal={false}
            allowNegative={false}
            clampBehavior="strict"
            disabled={disabled}
            error={
              invalid
                ? `Enter an account index from 0 to ${MAX_ACCOUNT_INDEX} (0 for the first account).`
                : undefined
            }
          />
        </Stack>
      </Collapse>
    </Stack>
  );
}
