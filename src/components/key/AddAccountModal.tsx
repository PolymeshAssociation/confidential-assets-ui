/**
 * "Add account": another account of a key's recovery phrase, stored as a new key file.
 *
 * The phrase and passphrase live only in this dialog's state and in the arguments of worker
 * calls: never stored, logged, or put in a message. The content unmounts when the dialog
 * closes, and the phrase is cleared as soon as the last key file is written. The accounts are
 * listed from the phrase and this browser's storage alone; the chain is asked about them only
 * when the user presses the lookup button, under a sentence that says what that tells the node.
 */

import { WizardStepper } from '@/components/common/WizardStepper';
import { PasswordStrengthInput } from '@/components/PasswordStrengthInput';
import { TruncatedKey } from '@/components/TruncatedKey';
import { isDemoKey } from '@/config/demoKeys';
import type { ConfidentialKey } from '@/context/confidential-key/types';
import { useCompactStepper } from '@/hooks/useCompactStepper';
import { useConfidentialKey } from '@/hooks/useConfidentialKey';
import { usePasswordBreachCheck } from '@/hooks/usePasswordBreachCheck';
import { usePolymesh } from '@/hooks/usePolymesh';
import { dartWorker } from '@/services/confidential/dartWorkerClient';
import { keyFileErrorMessage } from '@/services/confidential/keyManager';
import type {
  PhraseAccountRow,
  PhraseAccounts,
} from '@/services/confidential/phraseAccounts';
import {
  MAX_ACCOUNTS_LISTED,
  PhraseMismatchError,
  findRegisteredAccounts,
  isUnasked,
  listPhraseAccounts,
} from '@/services/confidential/phraseAccounts';
import { getErrorMessage, isDartError } from '@/utils/error';
import { validatePasswordSync } from '@/utils/passwordValidation';
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Code,
  Group,
  Modal,
  PasswordInput,
  SegmentedControl,
  Stack,
  Table,
  Text,
  TextInput,
  Textarea,
} from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import {
  IconAlertTriangle,
  IconCircleCheck,
  IconInfoCircle,
  IconSearch,
} from '@tabler/icons-react';
import { Fragment, useState } from 'react';
import type { AccountStatus } from './addAccountCopy';
import {
  ACCOUNTS_HEADING,
  ADD_ACCOUNT_TITLE,
  CHAIN_VIEW,
  DEMO_PHRASE_REFUSED,
  FIND_BUTTON,
  INVALID_PHRASE,
  MAX_ACCOUNTS_PER_RUN,
  PASSPHRASE_LABEL,
  PASSWORD_NOTE,
  SET_NEW_PASSWORD,
  SHOW_MORE,
  STORED_INDEX_DIFFERS,
  accountAdded,
  accountLabel,
  accountStatusLabel,
  accountsAdded,
  addAccountIntro,
  defaultAccountName,
  encryptingProgress,
  findDisclosure,
  findFailed,
  nextAccountNote,
  noChainNote,
  notListedRange,
  partialFailure,
  phraseMismatch,
  registeredNoState,
  samePasswordLabel,
  selectAccount,
  selectionLimit,
  submitLabel,
} from './addAccountCopy';

interface AddAccountModalProps {
  /** The key the dialog was opened from (a usable key with an account number), or null. */
  source: ConfidentialKey | null;
  onClose: () => void;
  /** Called once, with the keys written, when the run ends (all of them, or some). */
  onAdded: (keys: ConfidentialKey[]) => void;
}

export function AddAccountModal({
  source,
  onClose,
  onAdded,
}: AddAccountModalProps) {
  const [working, setWorking] = useState(false);
  const handleClose = () => {
    if (!working) onClose();
  };
  // The content unmounts when the dialog closes, which drops the phrase and every password.
  return (
    <Modal
      opened={source !== null}
      onClose={handleClose}
      title={ADD_ACCOUNT_TITLE}
      size="xl"
      closeOnClickOutside={false}
      closeOnEscape={!working}
      withCloseButton={!working}
    >
      {source && source.account !== null && (
        <AddAccountFlow
          source={{ ...source, account: source.account }}
          onClose={handleClose}
          onAdded={onAdded}
          setWorking={setWorking}
        />
      )}
    </Modal>
  );
}

type SourceKey = ConfidentialKey & { account: number };

interface RunResult {
  added: { key: ConfidentialKey; account: number; registered: boolean }[];
  notAdded: string[];
  reason?: string;
}

function AddAccountFlow({
  source,
  onClose,
  onAdded,
  setWorking,
}: {
  source: SourceKey;
  onClose: () => void;
  onAdded: (keys: ConfidentialKey[]) => void;
  setWorking: (working: boolean) => void;
}) {
  const { keys, legacyKeys, addKeyFromMnemonic, verifyKeyPassword, selectKey } =
    useConfidentialKey();
  const { polkadotApi } = usePolymesh();
  const { narrow } = useCompactStepper();
  const stacked = useMediaQuery('(max-width: 48em)') ?? false;

  const [step, setStep] = useState(0);
  // The phrase and passphrase: this state only, cleared when the last key file is written.
  const [phrase, setPhrase] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [phraseError, setPhraseError] = useState<string | null>(null);
  const [listing, setListing] = useState(false);

  const [accounts, setAccounts] = useState<PhraseAccounts | null>(null);
  const [maxListed, setMaxListed] = useState(MAX_ACCOUNTS_LISTED);
  /** What the chain lookup answered, by account public key (null: not registered). */
  const [chainAnswers, setChainAnswers] = useState<Map<string, string | null>>(
    () => new Map(),
  );
  const [finding, setFinding] = useState(false);
  const [findError, setFindError] = useState<string | null>(null);
  const [selected, setSelected] = useState<number[]>([]);

  const [names, setNames] = useState<Record<number, string>>({});
  const [passwordMode, setPasswordMode] = useState<'same' | 'new'>('same');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ i: number; n: number } | null>(
    null,
  );
  const [result, setResult] = useState<RunResult | null>(null);

  const derive = (list: number[]) =>
    dartWorker.publicKeysFromMnemonic({
      mnemonic: phrase.trim(),
      passphrase: passphrase || undefined,
      accounts: list,
    });

  /** Registration status known without asking the chain now: stored keys, earlier answers. */
  const knownRegistrations = (answers: ReadonlyMap<string, string | null>) => {
    const known = new Map<string, string | null>();
    for (const key of keys) {
      if (key.registeredDid !== undefined && !key.registrationCheckFailed) {
        known.set(key.publicKey, key.registeredDid ?? null);
      }
    }
    for (const [k, v] of answers) known.set(k, v);
    return known;
  };

  const list = (answers: ReadonlyMap<string, string | null>, max: number) =>
    listPhraseAccounts({
      derive,
      source: {
        accountPublicKey: source.publicKey,
        encryptionPublicKey: source.encryptionPublicKey,
        account: source.account,
      },
      storedKeys: keys.map((k) => ({
        name: k.alias,
        accountPublicKey: k.publicKey,
        account: k.account,
      })),
      knownRegistrations: knownRegistrations(answers),
      maxListed: max,
    });

  const handleContinue = async () => {
    setPhraseError(null);
    setListing(true);
    try {
      const listed = await list(chainAnswers, maxListed);
      // A demo phrase: account 0 is one of the demo's keys. No other account is made from it.
      const zero = listed.rows.find((r) => r.account === 0);
      if (zero && isDemoKey(zero.publicKeys.accountPublicKey)) {
        setPhraseError(DEMO_PHRASE_REFUSED);
        return;
      }
      setAccounts(listed);
      setSelected(
        listed.rows.some((r) => r.account === listed.next) ? [listed.next] : [],
      );
      setStep(1);
    } catch (err) {
      if (err instanceof PhraseMismatchError) {
        setPhraseError(phraseMismatch(source.alias, source.account));
      } else if (isDartError(err) && err.code === 'InvalidInput') {
        setPhraseError(INVALID_PHRASE);
      } else {
        setPhraseError(getErrorMessage(err));
      }
    } finally {
      setListing(false);
    }
  };

  const handleFind = async () => {
    if (!polkadotApi || !accounts) return;
    setFindError(null);
    setFinding(true);
    try {
      const found = await findRegisteredAccounts({
        rows: accounts.rows,
        polkadotApi,
      });
      const answers = new Map(chainAnswers);
      for (const row of found) {
        if (row.storedAs === undefined && row.registeredDid !== undefined) {
          answers.set(row.publicKeys.accountPublicKey, row.registeredDid);
        }
      }
      // Listed again with the answers: a registered account near the end extends the list.
      const listed = await list(answers, maxListed);
      setChainAnswers(answers);
      setAccounts(listed);
      const registered = listed.rows
        .filter((r) => r.storedAs === undefined && r.registeredDid)
        .map((r) => r.account);
      setSelected((prev) => {
        const keep = prev.filter((a) =>
          listed.rows.some((r) => r.account === a && r.storedAs === undefined),
        );
        const merged = [...new Set([...registered, ...keep])].sort(
          (a, b) => a - b,
        );
        return (merged.length > 0 ? merged : [listed.next]).slice(
          0,
          MAX_ACCOUNTS_PER_RUN,
        );
      });
    } catch (err) {
      setFindError(findFailed(getErrorMessage(err)));
    } finally {
      setFinding(false);
    }
  };

  const handleShowMore = async () => {
    const max = maxListed + MAX_ACCOUNTS_LISTED;
    setListing(true);
    try {
      const listed = await list(chainAnswers, max);
      setMaxListed(max);
      setAccounts(listed);
    } catch (err) {
      setFindError(getErrorMessage(err));
    } finally {
      setListing(false);
    }
  };

  const toggle = (account: number, on: boolean) => {
    setSelected((prev) =>
      on
        ? [...new Set([...prev, account])].sort((a, b) => a - b)
        : prev.filter((a) => a !== account),
    );
  };

  const goToNames = () => {
    setNames((prev) => {
      const next: Record<number, string> = {};
      for (const a of selected) {
        next[a] = prev[a] ?? defaultAccountName(source.alias, a);
      }
      return next;
    });
    setSubmitError(null);
    setStep(2);
  };

  // Names: required, not stored already, not repeated in this run.
  const takenNames = new Set([...keys, ...legacyKeys].map((k) => k.alias));
  const nameError = (account: number): string | null => {
    const name = (names[account] ?? '').trim();
    if (name === '') return 'Account name is required';
    if (takenNames.has(name)) return `A key named "${name}" already exists`;
    if (selected.some((a) => a !== account && names[a]?.trim() === name)) {
      return 'Each account needs its own name';
    }
    return null;
  };
  const newPasswordError = newPassword
    ? validatePasswordSync(newPassword)
    : null;
  const passwordsDontMatch =
    confirmPassword !== '' && newPassword !== confirmPassword;
  const breach = usePasswordBreachCheck(newPassword);
  const passwordReady =
    passwordMode === 'same'
      ? password !== ''
      : newPassword !== '' &&
        !newPasswordError &&
        newPassword === confirmPassword;
  const formValid =
    selected.length > 0 &&
    selected.every((a) => nameError(a) === null) &&
    passwordReady;

  const handleSubmit = async () => {
    if (!accounts || !formValid) return;
    // A found password stops this submit once to show it; a check that could not run does not.
    if (passwordMode === 'new' && !(await breach.confirm())) return;
    setSubmitError(null);
    setPasswordError(null);
    setWorking(true);
    const keyPassword = passwordMode === 'same' ? password : newPassword;
    try {
      if (passwordMode === 'same') {
        try {
          await verifyKeyPassword({
            publicKey: source.publicKey,
            password,
          });
        } catch (err) {
          if (isDartError(err) && err.code === 'InvalidPassword') {
            setPasswordError(keyFileErrorMessage(err));
          } else {
            setSubmitError(keyFileErrorMessage(err));
          }
          return;
        }
      }
      const order = [...selected].sort((a, b) => a - b);
      const added: RunResult['added'] = [];
      let failure: unknown = null;
      for (let i = 0; i < order.length; i++) {
        const account = order[i];
        setProgress({ i: i + 1, n: order.length });
        try {
          const key = await addKeyFromMnemonic({
            alias: names[account].trim(),
            mnemonic: phrase.trim(),
            passphrase: passphrase || undefined,
            account,
            password: keyPassword,
          });
          const row = accounts.rows.find((r) => r.account === account);
          added.push({ key, account, registered: Boolean(row?.registeredDid) });
        } catch (err) {
          failure = err;
          break;
        }
      }
      setProgress(null);
      if (added.length === 0) {
        // Nothing written: stay here, so the user can correct and try again.
        setSubmitError(keyFileErrorMessage(failure));
        return;
      }
      // The last key file is written: the phrase and passwords are no longer needed.
      setPhrase('');
      setPassphrase('');
      setPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setResult({
        added,
        notAdded: order.slice(added.length).map((a) => names[a].trim()),
        reason: failure === null ? undefined : keyFileErrorMessage(failure),
      });
      setStep(3);
      onAdded(added.map((a) => a.key));
    } finally {
      setProgress(null);
      setWorking(false);
    }
  };

  const rows = accounts?.rows ?? [];
  const unasked = rows.filter(isUnasked).length;
  const statusOf = (row: PhraseAccountRow): AccountStatus =>
    row.storedAs !== undefined
      ? { kind: 'stored', name: row.storedAs }
      : row.registeredDid
        ? { kind: 'registered', did: row.registeredDid }
        : row.account === accounts?.next
          ? { kind: 'next' }
          : { kind: 'not-used' };
  const atLimit = selected.length >= MAX_ACCOUNTS_PER_RUN;

  const statusBadge = (row: PhraseAccountRow) => {
    const status = statusOf(row);
    const color =
      status.kind === 'stored'
        ? 'gray'
        : status.kind === 'next'
          ? 'green'
          : status.kind === 'registered'
            ? 'blue'
            : 'gray';
    return (
      <Stack gap={2}>
        <Badge
          color={color}
          variant={status.kind === 'not-used' ? 'outline' : 'light'}
          tt="none"
          styles={{ label: { overflow: 'visible', whiteSpace: 'normal' } }}
          h="auto"
        >
          {accountStatusLabel(status)}
        </Badge>
        {row.storedIndexDiffers && (
          <Text size="xs" c="dimmed">
            {STORED_INDEX_DIFFERS}
          </Text>
        )}
      </Stack>
    );
  };

  const selectBox = (row: PhraseAccountRow) =>
    row.storedAs === undefined ? (
      <Checkbox
        aria-label={`Add ${accountLabel(row.account)}`}
        checked={selected.includes(row.account)}
        disabled={!selected.includes(row.account) && atLimit}
        onChange={(e) => toggle(row.account, e.currentTarget.checked)}
      />
    ) : null;

  /** A gap line before `row` when the listing jumps (a key at a far account number). */
  const gapBefore = (i: number) =>
    i > 0 && rows[i].account !== rows[i - 1].account + 1
      ? notListedRange(rows[i - 1].account + 1, rows[i].account - 1)
      : null;

  const accountTable = stacked ? (
    <Stack gap="xs" data-testid="add-account-table">
      {rows.map((row, i) => (
        <Fragment key={row.account}>
          {gapBefore(i) && (
            <Text size="xs" c="dimmed" ta="center">
              {gapBefore(i)}
            </Text>
          )}
          <Card withBorder padding="xs" data-testid="add-account-row">
            <Group justify="space-between" wrap="nowrap" align="flex-start">
              <Stack gap={4} style={{ minWidth: 0 }}>
                <Text size="sm" fw={600}>
                  {accountLabel(row.account)}
                </Text>
                <Code>{row.path}</Code>
                <TruncatedKey value={row.publicKeys.accountPublicKey} />
                {statusBadge(row)}
              </Stack>
              {selectBox(row)}
            </Group>
          </Card>
        </Fragment>
      ))}
    </Stack>
  ) : (
    <Table
      withTableBorder
      highlightOnHover
      data-testid="add-account-table"
      verticalSpacing={6}
    >
      <Table.Thead>
        <Table.Tr>
          <Table.Th w={36} />
          <Table.Th>Account</Table.Th>
          <Table.Th>Path</Table.Th>
          <Table.Th>Account key</Table.Th>
          <Table.Th>Status</Table.Th>
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {rows.map((row, i) => (
          <Fragment key={row.account}>
            {gapBefore(i) && (
              <Table.Tr>
                <Table.Td colSpan={5}>
                  <Text size="xs" c="dimmed" ta="center">
                    {gapBefore(i)}
                  </Text>
                </Table.Td>
              </Table.Tr>
            )}
            <Table.Tr data-testid="add-account-row">
              <Table.Td>{selectBox(row)}</Table.Td>
              <Table.Td style={{ whiteSpace: 'nowrap' }}>
                {accountLabel(row.account)}
              </Table.Td>
              <Table.Td>
                <Code style={{ whiteSpace: 'nowrap' }}>{row.path}</Code>
              </Table.Td>
              <Table.Td>
                <TruncatedKey value={row.publicKeys.accountPublicKey} />
              </Table.Td>
              <Table.Td>{statusBadge(row)}</Table.Td>
            </Table.Tr>
          </Fragment>
        ))}
      </Table.Tbody>
    </Table>
  );

  const order = [...selected].sort((a, b) => a - b);

  return (
    <WizardStepper active={step} mt="xs" allowNextStepsSelect={false}>
      <WizardStepper.Step label={narrow ? 'Phrase' : 'Recovery phrase'}>
        <Stack gap="md" mt="md">
          <Text size="sm">{addAccountIntro(source.alias)}</Text>
          {phraseError && (
            <Alert
              color="red"
              icon={<IconAlertTriangle size={16} />}
              data-testid="add-account-phrase-error"
            >
              {phraseError}
            </Alert>
          )}
          <Textarea
            label="Recovery phrase"
            description="The 12 to 24 words, separated by spaces"
            value={phrase}
            onChange={(e) => setPhrase(e.currentTarget.value)}
            autosize
            minRows={3}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            required
            disabled={listing}
            data-autofocus
            data-testid="add-account-phrase"
          />
          <PasswordInput
            label={PASSPHRASE_LABEL}
            value={passphrase}
            onChange={(e) => setPassphrase(e.currentTarget.value)}
            autoComplete="off"
            disabled={listing}
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose} disabled={listing}>
              Cancel
            </Button>
            <Button
              onClick={() => void handleContinue()}
              loading={listing}
              disabled={phrase.trim() === ''}
            >
              Continue
            </Button>
          </Group>
        </Stack>
      </WizardStepper.Step>

      <WizardStepper.Step label={narrow ? 'Accounts' : ACCOUNTS_HEADING}>
        <Stack gap="md" mt="md">
          <Text fw={600}>{ACCOUNTS_HEADING}</Text>
          {accounts && (
            <Alert color="blue" icon={<IconInfoCircle size={16} />}>
              {polkadotApi
                ? nextAccountNote(accounts.next)
                : noChainNote(accounts.next)}
            </Alert>
          )}
          <div style={{ maxHeight: 420, overflowY: 'auto' }}>
            {accountTable}
          </div>
          {accounts?.more && (
            <Group>
              <Button
                variant="subtle"
                size="xs"
                onClick={() => void handleShowMore()}
                loading={listing}
              >
                {SHOW_MORE}
              </Button>
            </Group>
          )}
          <Stack gap={6}>
            <Group>
              <Button
                variant="light"
                leftSection={<IconSearch size={16} />}
                onClick={() => void handleFind()}
                loading={finding}
                disabled={!polkadotApi || unasked === 0 || listing}
                data-testid="add-account-find"
              >
                {FIND_BUTTON}
              </Button>
            </Group>
            {unasked > 0 && (
              <Text size="xs" c="dimmed">
                {findDisclosure(unasked)}
              </Text>
            )}
            {findError && (
              <Alert color="red" icon={<IconAlertTriangle size={16} />}>
                {findError}
              </Alert>
            )}
          </Stack>
          <Text size="xs" c="dimmed">
            {CHAIN_VIEW}
          </Text>
          <Text size="xs" c="dimmed">
            {selectionLimit(MAX_ACCOUNTS_PER_RUN)}
          </Text>
          <Group justify="space-between">
            <Button
              variant="default"
              onClick={() => setStep(0)}
              disabled={finding || listing}
            >
              Back
            </Button>
            <Button
              onClick={goToNames}
              disabled={selected.length === 0 || finding || listing}
            >
              Continue
            </Button>
          </Group>
        </Stack>
      </WizardStepper.Step>

      <WizardStepper.Step label={narrow ? 'Password' : 'Name and password'}>
        <Stack gap="md" mt="md">
          {submitError && (
            <Alert color="red" icon={<IconAlertTriangle size={16} />}>
              {submitError}
            </Alert>
          )}
          {order.map((account) => (
            <TextInput
              key={account}
              label={`Name of ${accountLabel(account).toLowerCase()}`}
              value={names[account] ?? ''}
              onChange={(e) => {
                const value = e.currentTarget.value;
                setNames((prev) => ({ ...prev, [account]: value }));
              }}
              maxLength={50}
              required
              error={nameError(account)}
              disabled={progress !== null}
            />
          ))}
          <SegmentedControl
            value={passwordMode}
            onChange={(v) => {
              setPasswordMode(v as 'same' | 'new');
              setPasswordError(null);
            }}
            data={[
              { value: 'same', label: samePasswordLabel(source.alias) },
              { value: 'new', label: SET_NEW_PASSWORD },
            ]}
            disabled={progress !== null}
            fullWidth
            orientation={narrow ? 'vertical' : 'horizontal'}
          />
          {passwordMode === 'same' ? (
            <PasswordInput
              label={`Password of ${source.alias}`}
              value={password}
              onChange={(e) => {
                setPassword(e.currentTarget.value);
                setPasswordError(null);
              }}
              error={passwordError}
              required
              disabled={progress !== null}
            />
          ) : (
            <>
              <PasswordStrengthInput
                value={newPassword}
                onChange={setNewPassword}
                breachCheck={breach}
                label="New password"
                placeholder="Enter password"
                required
                error={newPasswordError || undefined}
              />
              <PasswordInput
                label="Confirm password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.currentTarget.value)}
                error={passwordsDontMatch ? 'Passwords do not match' : null}
                required
                disabled={progress !== null}
              />
            </>
          )}
          <Text size="xs" c="dimmed">
            {PASSWORD_NOTE}
          </Text>
          {progress && (
            <Text size="sm" c="dimmed" data-testid="add-account-progress">
              {encryptingProgress(progress.i, progress.n)}
            </Text>
          )}
          <Group justify="space-between">
            <Button
              variant="default"
              onClick={() => setStep(1)}
              disabled={progress !== null}
            >
              Back
            </Button>
            <Button
              onClick={() => void handleSubmit()}
              loading={progress !== null || breach.checking}
              disabled={!formValid}
              data-testid="add-account-submit"
            >
              {submitLabel(order.length)}
            </Button>
          </Group>
        </Stack>
      </WizardStepper.Step>

      <WizardStepper.Completed>
        {result && (
          <Stack gap="md" mt="md" data-testid="add-account-done">
            <Alert
              color={result.notAdded.length > 0 ? 'yellow' : 'green'}
              icon={
                result.notAdded.length > 0 ? (
                  <IconAlertTriangle size={16} />
                ) : (
                  <IconCircleCheck size={16} />
                )
              }
            >
              {result.notAdded.length > 0
                ? partialFailure(
                    result.added.map((a) => a.key.alias),
                    result.notAdded,
                    result.reason ?? '',
                  )
                : result.added.length === 1
                  ? accountAdded(
                      result.added[0].account,
                      result.added[0].key.alias,
                    )
                  : accountsAdded(result.added.length)}
            </Alert>
            {result.added.map(({ key, account, registered }) => (
              <Card withBorder padding="sm" key={key.publicKey}>
                <Stack gap={4}>
                  <Group gap="xs">
                    <Text size="sm" fw={600}>
                      {key.alias}
                    </Text>
                    <Text size="sm" c="dimmed">
                      {accountLabel(account)}
                    </Text>
                  </Group>
                  <TruncatedKey value={key.publicKey} />
                  {registered && (
                    <Text size="xs" c="dimmed">
                      {registeredNoState(account)}
                    </Text>
                  )}
                </Stack>
              </Card>
            ))}
            <SelectAndClose
              first={result.added[0]?.key}
              selectKey={selectKey}
              onClose={onClose}
            />
          </Stack>
        )}
      </WizardStepper.Completed>
    </WizardStepper>
  );
}

function SelectAndClose({
  first,
  selectKey,
  onClose,
}: {
  first: ConfidentialKey | undefined;
  selectKey: (params: { publicKey: string }) => void;
  onClose: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  return (
    <Stack gap="xs">
      {error && (
        <Alert color="red" icon={<IconAlertTriangle size={16} />}>
          {error}
        </Alert>
      )}
      <Group justify="flex-end">
        {first && (
          <Button
            variant="light"
            onClick={() => {
              try {
                selectKey({ publicKey: first.publicKey });
                onClose();
              } catch (err) {
                setError(getErrorMessage(err));
              }
            }}
          >
            {selectAccount(first.alias)}
          </Button>
        )}
        <Button onClick={onClose}>Close</Button>
      </Group>
    </Stack>
  );
}
