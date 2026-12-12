export interface AccountTransfer {
  id: string;
  fromId: string;
  fromName: string;
  toId: string;
  toName: string;
  includeTemplates: boolean;
  deletesSource: boolean;
}
