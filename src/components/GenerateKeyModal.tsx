import { WizardStepper } from '@/components/common/WizardStepper';
import { AccountIndexInput } from '@/components/key/AccountIndexInput';
import { MnemonicGrid } from '@/components/key/MnemonicGrid';
import { PasswordStrengthInput } from '@/components/PasswordStrengthInput';
import { useCompactStepper } from '@/hooks/useCompactStepper';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { useNotification } from '@/hooks/useNotification';
import { usePasswordBreachCheck } from '@/hooks/usePasswordBreachCheck';
import { dartWorker } from '@/services/confidential/dartWorkerClient';
import { keyFileErrorMessage } from '@/services/confidential/keyManager';
import { getErrorMessage } from '@/utils/error';
import { validatePasswordSync } from '@/utils/passwordValidation';
import { isValidAccountIndex } from '@/workers/dartProtocol';
import {
  Alert,
  Button,
  Center,
  Checkbox,
  Group,
  Loader,
  Modal,
  PasswordInput,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { IconAlertTriangle, IconShieldLock } from '@tabler/icons-react';
import { useEffect, useState } from 'react';

interface GenerateKeyModalProps {
  opened: boolean;
  onClose: () => void;
}

/** How many words the user re-enters to confirm the backup. */
const WORDS_TO_CONFIRM = 3;

function pickPositions(wordCount: number): number[] {
  const positions = new Set<number>();
  const random = new Uint32Array(1);
  while (positions.size < WORDS_TO_CONFIRM) {
    crypto.getRandomValues(random);
    positions.add(random[0] % wordCount);
  }
  return [...positions].sort((a, b) => a - b);
}

export function GenerateKeyModal({ opened, onClose }: GenerateKeyModalProps) {
  const { isBusy } = useConfidentialKey();
  const handleClose = () => {
    if (!isBusy) onClose();
  };

  // The modal unmounts its content when closed, so each opening starts a new
  // flow with a new mnemonic, and closing drops it.
  return (
    <Modal
      opened={opened}
      onClose={handleClose}
      title="Generate new confidential keys"
      size="lg"
      closeOnClickOutside={false}
      closeOnEscape={!isBusy}
      withCloseButton={!isBusy}
    >
      <GenerateKeyFlow onClose={handleClose} />
    </Modal>
  );
}

/** Asks the worker for a new mnemonic, then runs the flow with it. */
function GenerateKeyFlow({ onClose }: { onClose: () => void }) {
  // The mnemonic lives only in this component's state. It is never stored.
  const [mnemonic, setMnemonic] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    dartWorker.generateMnemonic().then(
      (words) => {
        if (!cancelled) setMnemonic(words);
      },
      (err: unknown) => {
        if (!cancelled) setError(getErrorMessage(err));
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  if (error) {
    return (
      <Stack gap="md" mt="md">
        <Alert
          color="red"
          title="Could not create a recovery phrase"
          icon={<IconAlertTriangle size={16} />}
        >
          {error}
        </Alert>
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Close
          </Button>
        </Group>
      </Stack>
    );
  }
  if (mnemonic === null) {
    return (
      <Center py="xl">
        <Loader size="sm" aria-label="Creating a recovery phrase" />
      </Center>
    );
  }
  return <GenerateKeySteps mnemonic={mnemonic} onClose={onClose} />;
}

function GenerateKeySteps({
  mnemonic,
  onClose,
}: {
  mnemonic: string;
  onClose: () => void;
}) {
  const { addKeyFromMnemonic, isBusy, selectKey } = useConfidentialKey();
  const { showSuccess } = useNotification();

  const words = mnemonic.split(' ');
  const [positions] = useState(() => pickPositions(words.length));
  const [answers, setAnswers] = useState<string[]>(() =>
    Array<string>(WORDS_TO_CONFIRM).fill(''),
  );
  const [step, setStep] = useState(0);
  // On a phone, a compact stepper keeps the three steps on one row
  const { narrow } = useCompactStepper();
  const [hasWrittenDown, setHasWrittenDown] = useState(false);

  const [alias, setAlias] = useState('');
  const [aliasTouched, setAliasTouched] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [account, setAccount] = useState<number | string>(0);
  const [error, setError] = useState<string | null>(null);

  const confirmed = positions.every(
    (pos, i) => answers[i]?.trim().toLowerCase() === words[pos],
  );

  const passwordError = password ? validatePasswordSync(password) : null;
  const breach = usePasswordBreachCheck(password);
  const passwordsMatch = password !== '' && password === confirmPassword;
  const passwordsDontMatch =
    confirmPassword !== '' && password !== confirmPassword;
  const aliasError =
    aliasTouched && alias.trim() === '' ? 'Account name is required' : null;
  const accountValid = isValidAccountIndex(account);
  const isFormValid =
    alias.trim() !== '' && !passwordError && passwordsMatch && accountValid;

  const handleCreate = async () => {
    if (!isValidAccountIndex(account)) return;
    // A found password stops this submit once to show it; a check that could not run does not.
    if (!(await breach.confirm())) return;
    try {
      setError(null);
      const key = await addKeyFromMnemonic({
        alias: alias.trim(),
        mnemonic,
        account,
        password,
      });
      selectKey({ publicKey: key.publicKey });
      showSuccess(`Key "${key.alias}" created`);
      onClose();
    } catch (err) {
      setError(keyFileErrorMessage(err));
    }
  };

  return (
    <WizardStepper active={step} mt="xs" allowNextStepsSelect={false}>
      <WizardStepper.Step label={narrow ? 'Phrase' : 'Recovery phrase'}>
        <Stack gap="md" mt="md">
          <Alert
            color="red"
            title="Write these words down"
            icon={<IconAlertTriangle size={16} />}
          >
            These 24 words recover this account's keys on any device. Write them
            down, in order, and keep them somewhere safe and offline. Never
            share them: anyone with these words controls the account. They are
            shown only once and are not stored by this app.
          </Alert>

          <MnemonicGrid words={words} />

          <Checkbox
            label="I have written down all 24 words in order"
            checked={hasWrittenDown}
            onChange={(e) => setHasWrittenDown(e.currentTarget.checked)}
          />

          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={!hasWrittenDown} onClick={() => setStep(1)}>
              Next
            </Button>
          </Group>
        </Stack>
      </WizardStepper.Step>

      <WizardStepper.Step label="Confirm">
        <Stack gap="md" mt="md">
          <Text size="sm">
            Enter the following words from your recovery phrase to confirm you
            wrote it down.
          </Text>
          {positions.map((pos, i) => {
            const value = answers[i] ?? '';
            const wrong =
              value.trim() !== '' && value.trim().toLowerCase() !== words[pos];
            return (
              <TextInput
                key={pos}
                label={`Word #${pos + 1}`}
                value={value}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                data-autofocus={i === 0 ? true : undefined}
                onChange={(e) => {
                  const next = [...answers];
                  next[i] = e.currentTarget.value;
                  setAnswers(next);
                }}
                error={wrong ? 'This word does not match' : null}
              />
            );
          })}
          <Group justify="space-between">
            <Button variant="default" onClick={() => setStep(0)}>
              Back
            </Button>
            <Button disabled={!confirmed} onClick={() => setStep(2)}>
              Next
            </Button>
          </Group>
        </Stack>
      </WizardStepper.Step>

      <WizardStepper.Step label={narrow ? 'Password' : 'Name and password'}>
        <Stack gap="md" mt="md">
          <Alert
            color="blue"
            title="Security notice"
            icon={<IconShieldLock size={16} />}
          >
            The keys are stored in this browser, encrypted with your password.
            The password unlocks them on this device; the recovery phrase
            restores them anywhere. Neither can be recovered by Polymesh
            Association.
          </Alert>

          {error && (
            <Alert
              color="red"
              title="Error"
              icon={<IconAlertTriangle size={16} />}
            >
              {error}
            </Alert>
          )}

          <TextInput
            label="Confidential account name"
            placeholder="My key name"
            value={alias}
            onChange={(e) => setAlias(e.target.value)}
            onBlur={() => setAliasTouched(true)}
            description="A friendly name to identify these keys"
            maxLength={50}
            required
            data-autofocus
            error={aliasError}
            disabled={isBusy}
          />

          <PasswordStrengthInput
            value={password}
            onChange={setPassword}
            breachCheck={breach}
            label="Password"
            placeholder="Enter password"
            required
            error={passwordError || undefined}
          />
          <PasswordInput
            label="Confirm password"
            placeholder="Confirm password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.currentTarget.value)}
            error={passwordsDontMatch ? 'Passwords do not match' : null}
            required
            disabled={isBusy}
          />

          <AccountIndexInput
            value={account}
            onChange={setAccount}
            disabled={isBusy}
          />

          {isBusy && (
            <Text size="sm" c="dimmed">
              Encrypting your key. This takes a few seconds.
            </Text>
          )}

          <Group justify="space-between" mt="md">
            <Button
              variant="default"
              onClick={() => setStep(1)}
              disabled={isBusy}
            >
              Back
            </Button>
            <Button
              onClick={handleCreate}
              loading={isBusy || breach.checking}
              disabled={!isFormValid}
            >
              Create key
            </Button>
          </Group>
        </Stack>
      </WizardStepper.Step>
    </WizardStepper>
  );
}
