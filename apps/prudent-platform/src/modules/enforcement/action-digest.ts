import { digestOf } from '@ark-prudent/contracts';

/**
 * The exact action being authorised. Everything that would make two actions different must be in
 * here: an approval or permit bound to this digest cannot be replayed for a different amount,
 * counterparty, resource or principal.
 */
export type GovernedAction = {
  tenantId: string;
  actionType: string;
  resource: { type: string; id: string };
  /** Money as integer strings in minor units; canonicalisation refuses unsafe numbers. */
  params: Record<string, unknown>;
  principal: string;
  agent?: string;
};

export function actionDigest(action: GovernedAction): string {
  return digestOf({ v: 1, ...action });
}
