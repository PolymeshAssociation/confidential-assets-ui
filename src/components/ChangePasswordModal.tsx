import { MIN_PASSWORD_LENGTH } from '@/config/passwordConfig';
import { useNotification } from '@/hooks/useNotification';
import { usePasswordBreachCheck } from '@/hooks/usePasswordBreachCheck';
import { keyFileErrorMessage } from '@/services/confidential/keyManager';
import { validatePasswordSync } from '@/utils/passwordValidation';
import { Button, Modal, PasswordInput, Stack, Text } from '@mantine/core';
import { useForm } from '@mantine/form';
import { useEffect, useState } from 'react';
import { PasswordStrengthInput } from './PasswordStrengthInput';

interface ChangePasswordModalProps {
  opened: boolean;
  keyAlias: string | null;
  onSubmit: (oldPassword: string, newPassword: string) => Promise<void>;
  onCancel: () => void;
}

export function ChangePasswordModal({
  opened,
  keyAlias,
  onSubmit,
  onCancel,
}: ChangePasswordModalProps) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { showSuccess } = useNotification();

  const form = useForm({
    initialValues: {
      oldPassword: '',
      newPassword: '',
      confirmPassword: '',
    },
    validate: {
      oldPassword: (value) => (!value ? 'Current password is required' : null),
      newPassword: (value, values) => {
        if (!value) return 'New password is required';

        const error = validatePasswordSync(value);
        if (error) return error;

        if (value === values.oldPassword) {
          return 'New password must be different from current password';
        }

        // The breach check runs on submit (`breach.confirm`).
        return null;
      },
      confirmPassword: (value, values) => {
        // Only show error if confirm password has content
        if (!value) return null;
        return value !== values.newPassword ? 'Passwords do not match' : null;
      },
    },
  });

  const { reset } = form;
  const breach = usePasswordBreachCheck(form.values.newPassword);

  // Computed validation state
  const isFormValid =
    form.values.oldPassword !== '' &&
    form.values.newPassword.length >= MIN_PASSWORD_LENGTH &&
    form.values.newPassword !== form.values.oldPassword &&
    form.values.confirmPassword !== '' &&
    form.values.newPassword === form.values.confirmPassword &&
    !form.errors.newPassword;

  // Clear the passwords when the modal opens and when it closes: this component stays
  // mounted, so they would otherwise stay in memory after the modal closes.
  useEffect(() => {
    reset();
  }, [opened, reset]);

  const handleSubmit = form.onSubmit(async (values) => {
    setIsSubmitting(true);

    try {
      // A found password stops this submit once to show it; a check that could not run does not.
      if (!(await breach.confirm())) return;
      await onSubmit(values.oldPassword, values.newPassword);
      // Success - show notification and modal will be closed by parent
      showSuccess(`Password changed for key "${keyAlias}"`);
    } catch (e) {
      // Show error under current password field
      form.setFieldError('oldPassword', keyFileErrorMessage(e));
    } finally {
      setIsSubmitting(false);
    }
  });

  return (
    <Modal
      opened={opened}
      onClose={onCancel}
      title="Change password"
      centered
      closeOnClickOutside={false}
      closeOnEscape={!isSubmitting}
      withCloseButton={!isSubmitting}
      zIndex={300}
    >
      <form onSubmit={handleSubmit}>
        <Stack gap="md">
          <Text size="sm" c="dimmed">
            Change password for key:{' '}
            <Text span fw={700}>
              {keyAlias}
            </Text>
          </Text>

          <PasswordInput
            label="Current password"
            placeholder="Enter current password"
            required
            autoFocus
            disabled={isSubmitting}
            {...form.getInputProps('oldPassword')}
          />

          <PasswordStrengthInput
            value={form.values.newPassword}
            onChange={(value) => form.setFieldValue('newPassword', value)}
            breachCheck={breach}
            label="New password"
            placeholder="Enter new password"
            required
            error={form.errors.newPassword as string}
          />

          <PasswordInput
            label="Confirm new password"
            placeholder="Confirm new password"
            required
            disabled={isSubmitting}
            {...form.getInputProps('confirmPassword')}
          />

          {isSubmitting && (
            <Text size="xs" c="dimmed">
              Re-encrypting your key. This takes a few seconds.
            </Text>
          )}

          <Stack gap="xs" mt="md">
            <Button
              type="submit"
              fullWidth
              loading={isSubmitting}
              disabled={!isFormValid}
            >
              Change password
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
