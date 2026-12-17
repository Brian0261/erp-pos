import { QuantityPolicy } from "../../catalog/data/catalog.models";

export type CashRegisterStatus = "OPEN" | "CLOSED";

export interface CashRegisterResponse {
  id: number;
  openedByUserId: string;
  openedAt: string;
  closedAt: string | null;
  openingAmount: number;
  countedAmount: number | null;
  expectedCashAmount: number | null;
  differenceAmount: number | null;
  status: CashRegisterStatus;
  notes: string | null;
  /** COMM-RECOVERY-2 (V34). Absent/null on a CLOSED cash means closed before attribution existed (authorship unknown). */
  closeMode?: CashCloseMode | null;
  closedByUserId?: string | null;
  /** Only returned to supervision readers (ADMIN/SUPERVISOR without CAJERO). */
  closeReason?: string | null;
}

export type CashCloseMode = "OWNER" | "ADMINISTRATIVE";

/** R0 item of `GET /cash-registers`. `preparedOperations` and `expectedCashEstimate` are informational, never final. */
export interface CashSupervisionSession {
  id: number;
  openedByUserId: string;
  openedByUsername: string | null;
  openedAt: string;
  closedAt: string | null;
  openingAmount: number;
  countedAmount: number | null;
  expectedCashAmount: number | null;
  differenceAmount: number | null;
  status: CashRegisterStatus;
  closeMode: CashCloseMode | null;
  closedByUserId: string | null;
  closedByUsername: string | null;
  preparedOperations: number;
  expectedCashEstimate: number | null;
}

export type CashOperationState = "PREPARED" | "COMPLETED" | "CANCELLED";

/** R1 item of `GET /cash-registers/{id}/operations`: presentation data only, no snapshots or customer data. */
export interface CashSupervisionOperation {
  operationId: string;
  protocolVersion: number;
  origin: string;
  state: CashOperationState;
  saleId: number | null;
  saleNumber: string | null;
  quoteId: number | null;
  receiptType: string | null;
  documentStatus: string | null;
  preparedTotal: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface CashSupervisionPage<T> {
  items: T[];
  page: number;
  size: number;
  totalItems: number;
  totalPages: number;
}

export interface AdministrativeCloseCashRegisterRequest {
  countedAmount: number;
  reason: string;
}

export interface OpenCashRegisterRequest {
  openingAmount: number;
  notes?: string | null;
}

export interface CloseCashRegisterRequest {
  countedAmount: number;
  notes?: string | null;
}

export interface PosProductResponse {
  // Optional only for compatibility with pre-P0 cached responses; backend is authoritative.
  quantityPolicy?: QuantityPolicy;
  productId: number;
  sku: string;
  barcode: string | null;
  name: string;
  salePrice: number;
  stockAvailable: number;
}

export type SaleStatus = "COMPLETED" | "VOIDED";

export type BillingDocumentType = "INVOICE" | "RECEIPT";

export type BillingDocumentStatus =
  | "DRAFT"
  | "GENERATED"
  | "SIGNED"
  | "SENT"
  | "ACCEPTED"
  | "REJECTED"
  | "ERROR"
  | "CANCELLED";

export type BillingEnvironment = "LOCAL" | "BETA" | "PROD";

export type PaymentMethod = "CASH" | "CARD" | "TRANSFER";

export interface SaleItemResponse {
  id: number;
  productId: number;
  productName: string | null;
  sku: string | null;
  barcode: string | null;
  quantity: number;
  unitPrice: number;
  discountAmount: number;
  lineTotal: number;
  // Additive NOTE-1A fields; documents reject an absent quantityText instead of rounding quantity.
  productNameSnapshot?: string | null;
  skuSnapshot?: string | null;
  quantityText?: string;
}

export interface SalePaymentResponse {
  id: number;
  paymentMethod: PaymentMethod;
  amount: number;
  reference: string | null;
  createdAt: string;
}

export interface SaleResponse {
  id: number;
  cashRegisterSessionId: number;
  warehouseId: number;
  saleNumber: string;
  status: SaleStatus;
  subtotalAmount: number;
  discountAmount: number;
  totalAmount: number;
  paidAmount: number;
  changeAmount: number;
  soldAt: string;
  voidedAt: string | null;
  voidedByUserId: string | null;
  voidReason: string | null;
  createdBy: string;
  items: SaleItemResponse[];
  payments: SalePaymentResponse[];
}

export interface BillingSummary {
  hasElectronicDocument: boolean;
  documentId: number | null;
  documentType: BillingDocumentType | null;
  fullNumber: string | null;
  status: BillingDocumentStatus | null;
  environment: BillingEnvironment | null;
}

export interface SalesListItem {
  id: number;
  saleNumber: string;
  soldAt: string;
  status: SaleStatus;
  totalAmount: number;
  createdBy: string;
  cashRegisterSessionId: number;
  billingSummary: BillingSummary;
}

export const SALES_PAGE_SIZES = [20, 50, 100] as const;
export type SalesPageSize = (typeof SALES_PAGE_SIZES)[number];

export interface SalesListContext extends SalesFilters {
  saleNumber?: string;
  saleNumberPrefix?: string;
  hasElectronicDocument?: boolean;
  documentStatus?: BillingDocumentStatus;
  page?: number;
  size?: SalesPageSize;
}

export interface SalesListQuery extends SalesListContext {
  page: number;
  size: SalesPageSize;
}

export interface SalesListPage {
  items: SalesListItem[];
  page: number;
  size: SalesPageSize;
  totalItems: number;
  totalPages: number;
}

export interface CreateSaleItemRequest {
  productId: number;
  quantity: number;
  discountAmount?: number;
  confirmedUnitPrice: number;
}

export interface CreateSalePaymentRequest {
  paymentMethod: PaymentMethod;
  amount: number;
  reference?: string | null;
}

export interface CreateSaleRequest {
  operationId: string;
  confirmedTotal: number;
  warehouseId: number;
  items: CreateSaleItemRequest[];
  payments: CreateSalePaymentRequest[];
}

export interface PriceConfirmationConflict {
  code: "PRICE_CONFIRMATION_REQUIRED";
  confirmedTotal: number;
  proposedTotal: number | null;
  changes: { productId: number; confirmedUnitPrice: number; currentUnitPrice: number }[];
}

export interface VoidSaleRequest {
  reason: string;
}

export interface SalesFilters {
  from?: string;
  to?: string;
  cashRegisterSessionId?: number;
  status?: SaleStatus;
  createdBy?: string;
}

export interface TodaySalesResponse {
  businessDate: string;
  timeZone: string;
  referenceInstant: string;
  nextDayStartsAt: string;
  sales: SaleResponse[];
}
