import { useState, useEffect } from "react";
import { VStack } from "@astryxdesign/core/Stack";
import { amount, type RecordView, type Terms } from "../shared/model";
import { api, useAction, Primary } from "./ui";
type Bill =
  | { enabled: false }
  | {
      enabled: true;
      total: string;
      live: boolean;
      currency: Terms["currency"];
      state: string;
      refunded: string;
      link?: string;
    };
export function Payment({ doc }: { doc: RecordView }) {
  const path = "documents/" + doc.id + "/checkout";
  const [bill, set] = useState<Bill>();
  const { busy, run, error } = useAction();
  useEffect(() => {
    void run(async () => set(await api<Bill>(path)));
  }, [path, run]);
  if (!bill?.enabled) return error || null;
  const display = (v: string) =>
    bill.currency + " " + amount(BigInt(v), bill.currency);
  const refresh = async () => set(await api<Bill>(path));
  return (
    <details>
      <summary>
        Stripe {bill.live ? "Checkout" : "test checkout"} · {bill.state}
      </summary>
      <VStack gap={3}>
        <p>
          One-time items · {display(bill.total)}. Recurring fees are excluded.
        </p>
        {bill.refunded !== "0" && <p>Refunded · {display(bill.refunded)}</p>}
        {bill.state === "Unpaid" && (
          <Primary
            label={"Create checkout for " + display(bill.total)}
            busy={busy}
            action={() =>
              void run(async () => {
                await api(path, { digest: doc.digest, total: bill.total });
                await refresh();
              })
            }
          />
        )}
        {bill.link && (
          <>
            <label className="input">
              Private payment link
              <input
                readOnly
                value={bill.link}
                onFocus={(e) => e.target.select()}
              />
            </label>
            <p>
              Share this link privately with the payer. Only an authenticated
              payment event changes the payment status.
            </p>
          </>
        )}
        {error}
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => void run(refresh)}
        >
          Check recorded status
        </button>
      </VStack>
    </details>
  );
}
