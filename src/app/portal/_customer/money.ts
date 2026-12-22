import { formatMoney } from "@/ui/format";

/** Money in the language of the company. */
export const moneyIn = (locale: string) => (value: { amount: string; currency: string }) => formatMoney(value.amount, value.currency, locale);
