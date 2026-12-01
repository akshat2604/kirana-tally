// Pure rules for the Orders tab's "By customer" view (no React, testable on its own).
import { NO_CUSTOMER_KEY, type DraftCustomerGroup } from '../../store/draftMerge';

export type OrdersView = 'DATE' | 'CUSTOMER';

/** The By date list is the default; the choice is kept in component state only. */
export const DEFAULT_ORDERS_VIEW: OrdersView = 'DATE';

export function ordersViewIsByCustomer(view: OrdersView): boolean {
  return view === 'CUSTOMER';
}

/** Only a group with a chosen customer opens the customer page. "No customer" is never tappable. */
export function customerGroupTappable(group: Pick<DraftCustomerGroup, 'key' | 'partyId'>): boolean {
  return group.key !== NO_CUSTOMER_KEY && Boolean(group.partyId);
}
