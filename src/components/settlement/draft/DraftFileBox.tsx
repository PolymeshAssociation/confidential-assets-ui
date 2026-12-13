import type { SettlementFile } from '@/services/confidential/settlement';
import {
  MAX_SETTLEMENT_FILE_BYTES,
  SettlementFileError,
  parseSettlementFile,
  serializeSettlementFile,
  settlementFileName,
} from '@/services/confidential/settlement';
import { getErrorMessage } from '@/utils/error';
import { downloadTextFile } from '@/utils/fileUtils';
import {
  Alert,
  Button,
  CopyButton,
  FileButton,
  Group,
  Stack,
  Text,
  Textarea,
} from '@mantine/core';
import {
  IconAlertCircle,
  IconCheck,
  IconCopy,
  IconDownload,
  IconFileUpload,
} from '@tabler/icons-react';
import { useState } from 'react';

/** Copy and Download for a draft, proofs or bundle file. */
export function DraftFileActions({
  file,
  label,
}: {
  file: SettlementFile;
  label: string;
}) {
  const text = serializeSettlementFile(file);
  return (
    <Group gap="xs" data-testid="draft-file-actions">
      <CopyButton value={text}>
        {({ copied, copy }) => (
          <Button
            size="xs"
            variant="light"
            onClick={copy}
            leftSection={
              copied ? <IconCheck size={14} /> : <IconCopy size={14} />
            }
          >
            {copied ? 'Copied' : `Copy ${label}`}
          </Button>
        )}
      </CopyButton>
      <Button
        size="xs"
        variant="light"
        leftSection={<IconDownload size={14} />}
        onClick={() => downloadTextFile(text, settlementFileName(file))}
      >
        Download {label}
      </Button>
    </Group>
  );
}

/** The text of an uploaded file, its size checked before it is read. */
async function readUpload(file: File): Promise<string> {
  if (file.size > MAX_SETTLEMENT_FILE_BYTES) {
    throw new SettlementFileError('tooLarge');
  }
  return file.text();
}

/**
 * "Open a draft, proofs or bundle": paste the text or choose a file. The text is parsed as
 * untrusted (`parseSettlementFile`) and handed on; nothing in it is shown before that.
 */
export function DraftFileBox({
  label = 'Open a draft, proofs or bundle',
  onFile,
  accept,
}: {
  label?: string;
  onFile: (file: SettlementFile) => void | Promise<void>;
  /** Only these kinds; another is refused with a message. */
  accept?: SettlementFile['type'][];
}) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handle = async (raw: string) => {
    setError(null);
    let parsed: SettlementFile;
    try {
      parsed = parseSettlementFile(raw);
    } catch (err) {
      setError(
        err instanceof SettlementFileError
          ? err.message
          : 'This file could not be read.',
      );
      return;
    }
    if (accept && !accept.includes(parsed.type)) {
      setError('This is not the kind of file expected here.');
      return;
    }
    setBusy(true);
    try {
      await onFile(parsed);
      setText('');
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack gap="xs" data-testid="draft-file-box">
      <Textarea
        label={label}
        placeholder="Paste the file's text here"
        autosize
        minRows={2}
        maxRows={6}
        value={text}
        onChange={(e) => setText(e.currentTarget.value)}
        styles={{ input: { fontFamily: 'monospace', fontSize: 11 } }}
      />
      <Group gap="xs">
        <Button
          size="xs"
          onClick={() => void handle(text)}
          disabled={!text.trim()}
          loading={busy}
        >
          Open pasted text
        </Button>
        <FileButton
          accept="application/json,.json"
          onChange={(file) => {
            if (!file) return;
            readUpload(file).then(
              (t) => void handle(t),
              (err: unknown) =>
                setError(getErrorMessage(err, 'Could not read file.')),
            );
          }}
        >
          {(props) => (
            <Button
              {...props}
              size="xs"
              variant="light"
              leftSection={<IconFileUpload size={14} />}
              disabled={busy}
            >
              Choose a file
            </Button>
          )}
        </FileButton>
      </Group>
      {error && (
        <Alert color="red" icon={<IconAlertCircle size={16} />} py="xs">
          <Text size="sm">{error}</Text>
        </Alert>
      )}
    </Stack>
  );
}
