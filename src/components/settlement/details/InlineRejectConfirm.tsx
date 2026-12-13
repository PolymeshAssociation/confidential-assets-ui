import { InlineConfirm } from '@/components/common/InlineConfirm';
import { revertLabel } from '../legActions';

/** The confirmation of a revert that rejects the whole transfer, shown on the leg. */
export function InlineRejectConfirm({
  party,
  disabled,
  onConfirm,
  onKeep,
}: {
  party: 'sender' | 'receiver';
  /** The confirm button only: "Keep it" always closes the confirmation. */
  disabled: boolean;
  onConfirm: () => void;
  onKeep: () => void;
}) {
  return (
    <InlineConfirm
      layout="alert"
      text="Reject the whole transfer? No leg of it will execute."
      confirmLabel={revertLabel(party, 'reject')}
      disabled={disabled}
      onConfirm={onConfirm}
      onCancel={onKeep}
      cancelLabel="Keep it"
    />
  );
}
