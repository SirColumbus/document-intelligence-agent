import { Inngest } from "inngest";

export const inngest = new Inngest({ id: "document-intelligence-agent" });

export type ProcessDocumentEvent = {
  name: "document/process.requested";
  data: {
    documentId: string;
    userId: string;
  };
};
