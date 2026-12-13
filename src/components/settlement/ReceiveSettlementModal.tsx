import { SingleLegSettlementModal } from './SingleLegSettlementModal';

/** "Receive assets": a one-leg transfer request with the selected key as the receiver. */
export function ReceiveSettlementModal(props: {
  opened: boolean;
  onClose: () => void;
}) {
  return <SingleLegSettlementModal side="receive" {...props} />;
}
