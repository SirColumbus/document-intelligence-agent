export type ExtractionJsonValue = string | number | boolean | null | ExtractionJsonObject | ExtractionJsonValue[];
export type ExtractionJsonObject = {
  [key: string]: ExtractionJsonValue;
};

export type ContractFields = {
  parties: string[];
  effectiveDate: string | null;
  expirationDate: string | null;
  governingLaw: string | null;
  paymentTerms: string | null;
  terminationClauses: string[];
  keyObligations: string[];
  penaltyClauses: string[];
  autoRenewal: boolean | null;
};

export type InvoiceLineItem = {
  description: string;
  quantity: number | null;
  unitPrice: number | null;
  total: number | null;
};

export type InvoiceFields = {
  vendorName: string | null;
  vendorAddress: string | null;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  dueDate: string | null;
  lineItems: InvoiceLineItem[];
  subtotal: number | null;
  tax: number | null;
  totalAmount: number | null;
  paymentMethod: string | null;
  currency: string | null;
};

export type ReportFields = {
  title: string | null;
  author: string | null;
  datePublished: string | null;
  executiveSummary: string | null;
  keyFindings: string[];
  recommendations: string[];
  dataSources: string[];
};

export type FinancialStatementFields = {
  entityName: string | null;
  period: string | null;
  statementType: string | null;
  revenue: number | null;
  expenses: number | null;
  netIncome: number | null;
  assets: number | null;
  liabilities: number | null;
  equity: number | null;
  currency: string | null;
};

export type ExtractedFields =
  | ContractFields
  | InvoiceFields
  | ReportFields
  | FinancialStatementFields;

export type ExtractionResult<TFields extends ExtractedFields = ExtractedFields> = {
  fields: TFields;
  confidence: number;
};
