// Where the content of a file lies in the file store. Every key starts with the company, so the files of one company
// never mix with those of another.

/** Where the browser sends a file with its upload link. */
export function uploadKeyOf(tenantId: string, fileId: string): string {
  return `${tenantId}/files/${fileId}`;
}

/** Where a file lies after its check: away from the key of its upload link, so the content cannot change after it. */
export function checkedKeyOf(tenantId: string, fileId: string): string {
  return `${tenantId}/checked/${fileId}`;
}
