import {
  ENABLE_BREACH_CHECK,
  MIN_PASSWORD_LENGTH,
} from '@/config/passwordConfig';
import type { PasswordBreachCheck } from '@/hooks/usePasswordBreachCheck';
import { BREACH_CHECK_NOTE } from '@/hooks/usePasswordBreachCheck';
import { formatCount } from '@/utils/formatText';
import { getStrength, getStrengthPercentage } from '@/utils/passwordValidation';
import {
  Alert,
  Box,
  Group,
  Loader,
  PasswordInput,
  Progress,
  Text,
} from '@mantine/core';
import {
  IconAlertTriangle,
  IconBulb,
  IconCheck,
  IconInfoCircle,
} from '@tabler/icons-react';

interface PasswordStrengthInputProps {
  value: string;
  onChange: (value: string) => void;
  /**
   * The breach check of this password (`usePasswordBreachCheck`), run when the form is
   * submitted. Nothing is checked while the password is typed.
   */
  breachCheck: Pick<PasswordBreachCheck, 'result' | 'checking'>;
  label?: string;
  placeholder?: string;
  required?: boolean;
  error?: string;
  description?: string;
}

export function PasswordStrengthInput({
  value,
  onChange,
  breachCheck,
  label = 'Password',
  placeholder = 'Enter password',
  required = false,
  error,
  description,
}: PasswordStrengthInputProps) {
  const strength = getStrength(value);
  const breachInfo = breachCheck.result;
  const isCheckingBreach = breachCheck.checking;

  const strengthPercentage = getStrengthPercentage(strength);
  const meetsMinLength = value.length >= MIN_PASSWORD_LENGTH;

  // Override strength if password is breached
  const displayStrength = breachInfo?.isBreached ? 'weak' : strength;
  const displayPercentage = breachInfo?.isBreached ? 25 : strengthPercentage;

  // Color for progress bar
  const getColor = () => {
    if (breachInfo?.isBreached) return 'red';
    switch (strength) {
      case 'strong':
        return 'teal';
      case 'good':
        return 'blue';
      case 'fair':
        return 'yellow';
      default:
        return 'red';
    }
  };

  return (
    <div>
      <PasswordInput
        label={label}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.currentTarget.value)}
        required={required}
        error={error}
        description={description}
      />

      {ENABLE_BREACH_CHECK && (
        <Group gap="xs" mt="xs" wrap="nowrap" align="flex-start">
          <IconInfoCircle
            size={14}
            color="gray"
            style={{ flexShrink: 0, marginTop: 2 }}
          />
          <Text size="xs" c="dimmed">
            {BREACH_CHECK_NOTE}
          </Text>
        </Group>
      )}

      {value && (
        <Box mt="xs">
          <Progress
            color={getColor()}
            value={displayPercentage}
            size={5}
            mb="xs"
          />

          <Group gap="xs" mb={5}>
            <Text size="xs" c="dimmed">
              Password strength:
            </Text>
            <Text size="xs" fw={600} c={getColor()}>
              {displayStrength.charAt(0).toUpperCase() +
                displayStrength.slice(1)}
            </Text>
          </Group>

          <Group gap="xs" mb={5}>
            {meetsMinLength ? (
              <IconCheck size={14} color="green" />
            ) : (
              <IconInfoCircle size={14} color="gray" />
            )}
            <Text size="xs" c={meetsMinLength ? 'teal' : 'dimmed'}>
              At least {MIN_PASSWORD_LENGTH} characters
              {meetsMinLength
                ? ''
                : ` (${MIN_PASSWORD_LENGTH - value.length} more needed)`}
            </Text>
          </Group>

          <Group gap="xs" mb={5} wrap="nowrap">
            <IconBulb size={14} color="gray" style={{ flexShrink: 0 }} />
            <Text size="xs" c="dimmed">
              Longer passwords are more secure (16+ characters recommended)
            </Text>
          </Group>

          {/* Breach check status */}
          {isCheckingBreach && (
            <Group gap="xs" mt="xs">
              <Loader size="xs" />
              <Text size="xs" c="dimmed">
                Checking password breach database...
              </Text>
            </Group>
          )}

          {!ENABLE_BREACH_CHECK && meetsMinLength && (
            <Group gap="xs" mt="xs" wrap="nowrap">
              <IconInfoCircle
                size={14}
                color="gray"
                style={{ flexShrink: 0 }}
              />
              <Text size="xs" c="dimmed">
                The breach check is turned off: this password was not checked
                against known data breaches.
              </Text>
            </Group>
          )}

          {breachInfo?.error && (
            <Alert
              icon={<IconAlertTriangle size={16} />}
              color="yellow"
              mt="xs"
            >
              <Text size="xs">
                The breach check could not run: this password was not checked
                against known data breaches. {breachInfo.error}
              </Text>
            </Alert>
          )}

          {breachInfo?.isBreached && !breachInfo.error && (
            <Alert icon={<IconAlertTriangle size={16} />} color="red" mt="xs">
              <Text size="xs" fw={600}>
                This password has been found in{' '}
                {formatCount(breachInfo.breachCount)} data breaches
              </Text>
              <Text size="xs" mt={4}>
                Please choose a different password for better security.
              </Text>
            </Alert>
          )}

          {breachInfo &&
            !isCheckingBreach &&
            !breachInfo.isBreached &&
            !breachInfo.error &&
            !breachInfo.disabled &&
            meetsMinLength && (
              <Group gap="xs" mt="xs">
                <IconCheck size={14} color="green" />
                <Text size="xs" c="teal">
                  Not found in known data breaches
                </Text>
              </Group>
            )}
        </Box>
      )}
    </div>
  );
}
