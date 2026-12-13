import { keyFileErrorMessage } from '@/services/confidential/keyManager';
import {
  Button,
  Checkbox,
  Modal,
  PasswordInput,
  Stack,
  Text,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { useEffect, useState } from 'react';

interface PasswordModalProps {
  opened: boolean;
  keyAlias: string | null;
  onSubmit: (password: string, keepUnlocked: boolean) => Promise<void>;
  onCancel: () => void;
  /**
   * Offer "keep unlocked" (default true). False for a key unlocked for one operation (every key
   * of an instant settlement): it is locked again when the operation ends.
   */
  allowKeepUnlocked?: boolean;
}

export function PasswordModal({
  opened,
  keyAlias,
  onSubmit,
  onCancel,
  allowKeepUnlocked = true,
}: PasswordModalProps) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [localKeepUnlocked, setLocalKeepUnlocked] = useState(false);

  const form = useForm({
    initialValues: {
      password: '',
    },
    validate: {
      password: (value) => (!value ? 'Password is required' : null),
    },
  });

  const { reset } = form;

  // Clear the password when the modal opens and when it closes: this component stays
  // mounted, so it would otherwise stay in memory after the modal closes.
  useEffect(() => {
    reset();
    if (opened) setLocalKeepUnlocked(false);
  }, [opened, reset]);

  const handleSubmit = form.onSubmit(async (values) => {
    setIsSubmitting(true);

    try {
      // Pass both password and keepUnlocked preference
      await onSubmit(values.password, allowKeepUnlocked && localKeepUnlocked);
      // Success - modal will be closed by parent
    } catch (e) {
      // "Wrong password" for InvalidPassword; "corrupt or unsupported" for a
      // key file the library can't read.
      form.setFieldError('password', keyFileErrorMessage(e));
    } finally {
      setIsSubmitting(false);
    }
  });

  return (
    <Modal
      opened={opened}
      onClose={onCancel}
      title="Unlock confidential account"
      centered
      closeOnClickOutside={false}
      closeOnEscape={!isSubmitting}
      withCloseButton={!isSubmitting}
      zIndex={300}
    >
      <form onSubmit={handleSubmit}>
        <Stack>
          <Text size="sm" c="dimmed">
            Enter password to unlock:{' '}
            <Text span fw={700}>
              {keyAlias}
            </Text>
          </Text>

          <PasswordInput
            label="Password"
            placeholder="Enter password"
            required
            autoFocus
            disabled={isSubmitting}
            {...form.getInputProps('password')}
          />

          {allowKeepUnlocked ? (
            <Checkbox
              label="Keep unlocked for 10 minutes"
              description="Account will remain unlocked in memory for multiple transactions. Subsequent transactions will extend the unlock period."
              checked={localKeepUnlocked}
              onChange={(e) => setLocalKeepUnlocked(e.currentTarget.checked)}
              disabled={isSubmitting}
            />
          ) : (
            <Text size="xs" c="dimmed">
              This key is unlocked for this operation only, and locked again
              when its proofs are built.
            </Text>
          )}

          <Text size="xs" c="dimmed">
            Your keys are opened in a background worker and never leave it:
            proofs are built there, off the main thread, so the page stays
            responsive.
          </Text>

          {isSubmitting && (
            <Text size="xs" c="dimmed">
              Unlocking. This takes a few seconds.
            </Text>
          )}

          <Stack gap="xs" mt="md">
            <Button type="submit" fullWidth loading={isSubmitting}>
              Unlock
            </Button>
            <Button
              variant="subtle"
              color="gray"
              fullWidth
              onClick={onCancel}
              disabled={isSubmitting}
            >
              Cancel
            </Button>
          </Stack>
        </Stack>
      </form>
    </Modal>
  );
}
