import { StoreFrame } from '../../components/organisms/store/StoreFrame.tsx';
import { StoreReceipts } from '../../components/organisms/store/StoreReceipts.tsx';

/** Comprobantes de pago por decidir: la lectura de la IA es solo una ayuda. */
export function StoreReceiptsPage() {
  return (
    <StoreFrame title="Comprobantes" description="Las fotos de pago que enviaron tus clientes. Revisa la lectura y aprueba o rechaza; también puedes hacerlo con una reacción en WhatsApp.">
      {(store) => <StoreReceipts store={store} />}
    </StoreFrame>
  );
}
