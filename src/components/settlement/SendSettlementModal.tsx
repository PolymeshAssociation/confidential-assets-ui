import { SingleLegSettlementModal } from './SingleLegSettlementModal';

/** "Send assets": a one-leg transfer with the selected key as the sender. */
export function SendSettlementModal(props: {
  opened: boolean;
  onClose: () => void;
}) {
  return <SingleLegSettlementModal side="send" {...props} />;
}
