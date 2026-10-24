/** Remove connection strings, credentials and bearer tokens from text before logging or returning it. */
export function redact(text: string): string {
  return text
    .replace(/mongodb(\+srv)?:\/\/[^\s'"]+/gi, 'mongodb://<redacted>')
    .replace(/\bgsk_[A-Za-z0-9]+/g, '<redacted-key>')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer <redacted>')
    .replace(/(password|pwd|secret|apikey|api_key)=([^&\s]+)/gi, '$1=<redacted>')
}
