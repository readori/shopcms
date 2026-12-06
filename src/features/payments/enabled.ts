import type { StoreSettings } from '../settings/db';
import { methodAvailability } from './availability';
import { ALL_METHODS, withDemoPolicy, type PaymentMethod } from './methods';

/**
 * Pure core of `enabledMethods` (the factory in `./index.ts` supplies the vault
 * state and store currency). Kept binding-free so the rule that decides what a
 * buyer may pay with — configured, not disabled, demo policy applied — is unit
 * tested, and so every entry point (checkout page, /pay, /api/checkout) can ask
 * the SAME question instead of re-deriving it.
 */
export function computeEnabledMethods(
  settings: StoreSettings,
  vault: boolean,
  currency: string,
): PaymentMethod[] {
  const off = new Set(settings.disabledPaymentMethods);
  const def = settings.paymentProvider;
  const orderedReal =
    def === 'demo' ? ALL_METHODS : [def, ...ALL_METHODS.filter((m) => m !== def)];
  const real = orderedReal
    .filter((m): m is Exclude<PaymentMethod, 'demo'> => m !== 'demo')
    .filter((m) => methodAvailability(m, settings, vault, currency).available)
    .filter((m) => !off.has(m));
  return withDemoPolicy(def, real, off);
}

/** True when `method` is one a buyer may pay with right now. */
export function isMethodEnabled(
  method: PaymentMethod,
  settings: StoreSettings | undefined | null,
  vault: boolean,
  currency: string,
): boolean {
  return !!settings && computeEnabledMethods(settings, vault, currency).includes(method);
}
